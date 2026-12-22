// Optional end-to-end test. All HTTP(S) requests are intercepted locally.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { randomBytes } = require('node:crypto')
const path = require('node:path')
const html = path.resolve(__dirname, '../OnePost.html')
const token = 'github_pat_' + randomBytes(32).toString('hex')
const sha = (i) => i.toString(16).padStart(40, '0')

async function run() {
  const browser = await chromium.launch(
    process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
  )
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 930 } })
    p.setDefaultTimeout(10000)
    const errors = [],
      files = new Map(),
      puts = [],
      calls = []
    let fail = true
    const repos = {
      journal: { id: 1, visibility: 'public', default_branch: 'main' },
      garden: { id: 2, visibility: 'private', default_branch: 'posts/dev' },
    }
    p.on('dialog', (d) => d.accept())
    p.on('pageerror', (e) => errors.push(e.name))
    p.on('console', (m) => {
      if (m.text().includes(token)) errors.push('leaked token')
    })
    await p.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.href === 'https://offline.test/')
        return route.fulfill({ path: html, contentType: 'text/html' })
      const respond = (json, status = 200) =>
        route.fulfill({ status, json, headers: { 'access-control-allow-origin': '*' } })
      const bad = () => {
        errors.push(request.method() + ' unexpected request')
        return route.abort()
      }
      if (
        url.origin !== 'https://api.github.com' ||
        request.headers().authorization !== 'Bearer ' + token ||
        request.url().includes(token) ||
        request.postData()?.includes(token)
      )
        return bad()
      calls.push(url.pathname)
      if (url.pathname === '/user') return respond({ login: 'river' })
      const [, root, user, name, ...suffix] = url.pathname.split('/')
      const repo = repos[name]
      if (root !== 'repos' || user !== 'river' || !repo) return bad()
      const sub = decodeURIComponent(suffix.join('/'))
      const data = files.get(name)
      if (!sub) return respond({ ...repo, full_name: 'river/' + name, permissions: { push: true } })
      if (sub === 'branches/' + repo.default_branch)
        return respond({
          name: repo.default_branch,
          commit: { sha: sha(8), commit: { tree: { sha: sha(9) } } },
        })
      if (sub === 'git/trees/' + sha(9) && url.search === '?recursive=1')
        return respond({
          truncated: false,
          tree: data ? [{ path: data.path, sha: data.sha, size: 234, mode: '100644' }] : [],
        })
      if (sub.startsWith('contents/')) {
        const file = sub.slice(9)
        if (
          request.method() === 'GET' &&
          url.searchParams.get('ref') === repo.default_branch &&
          data?.path === file
        )
          return respond({
            ...data,
            type: 'file',
            encoding: 'base64',
            content: data.content.replace(/.{60}/g, '$&\n'),
          })
        if (request.method() !== 'PUT') return bad()
        const body = request.postDataJSON()
        if (body.branch !== repo.default_branch || body.sha !== data?.sha) return bad()
        puts.push(name)
        if (name === 'garden' && fail) {
          fail = false
          return respond({ message: token }, 409)
        }
        const record = { path: file, sha: sha(puts.length + 20), content: body.content }
        files.set(name, record)
        return respond(
          { commit: { sha: sha(puts.length + 40) }, content: { path: file, sha: record.sha } },
          data ? 200 : 201,
        )
      }
      return bad()
    })
    const shot = async (name) => {
      assert.ok(
        await p.evaluate(() =>
          [...document.querySelectorAll('dialog[open], html')].every(
            (n) => n.scrollWidth <= n.clientWidth + 1,
          ),
        ),
      )
      if (process.env.SHOTS)
        await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png') })
    }
    const authorize = async () => {
      await p.fill('#token', token)
      await p.click('#authorize')
      await p.waitForSelector('#connection', { state: 'hidden' })
      assert.equal(await p.innerText('#accountLabel'), '@river')
      assert.equal(await p.inputValue('#token'), '')
    }
    const submit = async () => {
      await p.click('#send')
      await p.waitForSelector('#release[aria-busy=false]')
      assert.ok(!(await p.innerText('body')).includes(token))
    }
    await p.goto('https://offline.test/')
    await p.uncheck('[value=notes]')
    await p.uncheck('[value=feed]')
    await p.click('#publish')
    assert.ok(await p.isHidden('#send'))
    await p.click('#back')
    assert.deepEqual(calls, [])
    await p.click('#account')
    await shot('connect')
    await authorize()
    for (const name of ['journal', 'garden']) {
      await p.click('#manage')
      await p.selectOption('#choose', name)
      await p.selectOption('#delivery', 'github')
      await p.fill('#repo', 'https://github.com/river/' + name)
      await p.click('#detect')
      await p.waitForFunction(() => document.querySelector('#branch').value !== '')
      assert.equal(await p.inputValue('#visibility'), repos[name].visibility)
      if (name === 'garden') await shot('site')
      await p.click('#setup button[type=submit]')
      await p.waitForSelector('#settings', { state: 'hidden' })
    }
    assert.equal(calls.length, 3)
    await p.click('#manage')
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#saveConfig')])
    const json = readFileSync(await download.path(), 'utf8')
    assert.ok(!json.includes(token))
    assert.equal(JSON.parse(json).sites.garden.publish.branch, 'posts/dev')
    await p.click('#settings .close')
    await p.check('#draft')
    await p.click('#publish')
    assert.ok(await p.isHidden('#send'))
    await p.click('#back')
    await p.uncheck('#draft')
    const source = (await p.inputValue('#source')).replace('三公里', '五公里 🥾')
    await p.fill('#source', source)
    await p.click('#publish')
    await shot('review')
    assert.equal(puts.length, 0)
    repos.garden.visibility = 'public'
    await submit()
    assert.equal(puts.length, 0)
    assert.match(await p.innerText('#destinations'), /公开范围不符/)
    repos.garden.visibility = 'private'
    await submit()
    assert.deepEqual(puts, ['journal', 'garden'])
    assert.match(await p.innerText('#send'), /仅重试/)
    await submit()
    assert.deepEqual(puts, ['journal', 'garden', 'garden'])
    assert.equal(await p.locator('#destinations a').count(), 2)
    assert.match(Buffer.from(files.get('journal').content, 'base64').toString(), /五公里 🥾/)
    assert.match(files.get('garden').path, /^content\/posts\//)
    await shot('published')
    await p.click('#send')
    console.log('PASS two-repo publish, visibility check, SHA, unicode, partial failure and retry')
    assert.ok(
      await p.evaluate(
        (key) => ![localStorage, sessionStorage].some((s) => JSON.stringify(s).includes(key)),
        token,
      ),
    )
    await p.reload()
    assert.equal(await p.innerText('#accountLabel'), '连接 GitHub')
    await p.setViewportSize({ width: 390, height: 844 })
    await p.fill('#source', source)
    await p.click('#publish')
    await p.click('#send')
    await authorize()
    await shot('publish-mobile')
    await submit()
    assert.equal(puts.length, 3)
    assert.equal(await p.locator('[data-state=unchanged]').count(), 2)
    await p.click('#send')
    await p.fill('#source', source + '\n编辑后的正文。')
    await p.click('#publish')
    await submit()
    assert.equal(puts.length, 5)
    await p.click('#send')
    files.get('garden').sha = sha(99)
    await p.fill('#source', source)
    await p.click('#publish')
    await submit()
    assert.match(await p.innerText('#destinations'), /已阻止覆盖/)
    assert.equal(puts.length, 5)
    await p.click('#back')
    await p.click('#account')
    await p.click('#disconnect')
    assert.equal(await p.innerText('#accountLabel'), '连接 GitHub')
    assert.deepEqual(errors, [])
    console.log(
      'PASS bundled HTML, reload, mobile, token lifetime, skip, update, manual-edit protection',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e.stack?.slice(-800))
  process.exitCode = 1
})
