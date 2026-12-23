// Separate browser contexts simulate two devices. No live network or credentials.
// Set SYNC_IMAGES=1 for the photo handoff and one-click publication scenario.
const { chromium } = require('playwright')
const { randomBytes } = require('node:crypto')
const assert = require('node:assert/strict')
const path = require('node:path')
const html = path.resolve(__dirname, '../OnePost.html')
const pass = randomBytes(18).toString('hex')
const sha = (i) => (i * 6789135).toString(16).padStart(8, '0').repeat(5)
const files = new Map(),
  requests = [],
  errors = []
let writes = 0
const referenceBatches = []
const assets = new Map()
let uploads = 0,
  blockSite = false,
  brokenPhoto = false
async function device(browser, width) {
  const p = await browser.newPage({ viewport: { width, height: width > 700 ? 960 : 844 } })
  const token = 'github_pat_' + randomBytes(28).toString('hex')
  p.setDefaultTimeout(16000)
  p.on('pageerror', (e) => errors.push(e.name))
  p.on('dialog', (d) => d.accept())
  p.on('console', (m) => {
    if (m.text().includes(pass) || m.text().includes(token)) errors.push('secret in console')
  })
  await p.route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url())
    const bad = () => {
      errors.push(req.method() + ' unexpected route')
      return route.abort()
    }
    const reply = (json, status = 200) =>
      route.fulfill({ json, status, headers: { 'access-control-allow-origin': '*' } })
    if (url.href === 'https://onepost.test/onepost/')
      return route.fulfill({ path: html, contentType: 'text/html' })
    if (url.origin === 'https://img.test') {
      if (req.headers()['x-auth-token'] !== 'upload-fixture' || req.headers().authorization)
        return bad()
      if (url.pathname === '/api/upload/info')
        return reply({ baseURL: url.origin, maxSizeMB: 5, allowedTypes: ['png'], references: true })
      if (url.pathname === '/api/references' && req.method() === 'POST') {
        referenceBatches.push(req.postDataJSON())
        return reply({ ok: true })
      }
      if (url.pathname === '/api/upload' && req.method() === 'POST') {
        uploads++
        return uploads === 2
          ? reply({}, 503)
          : reply({ url: 'https://img.test/objects/' + uploads + '.png' })
      }
      return bad()
    }
    if (
      url.origin !== 'https://api.github.com' ||
      req.headers().authorization !== 'Bearer ' + token ||
      [token, pass].some((k) => req.url().includes(k) || req.postData()?.includes(k))
    )
      return bad()
    requests.push(url.pathname)
    const owner = { id: 7, login: 'river', type: 'User' }
    if (url.pathname === '/user') return reply(owner)
    const [, root, user, name, ...rest] = url.pathname.split('/')
    if (root !== 'repos' || user !== 'river' || !['writing', 'data'].includes(name)) return bad()
    const sub = rest.join('/'),
      data = files.get(name),
      priv = name === 'data'
    if (!sub)
      return reply({
        id: priv ? 23 : 25,
        owner,
        private: priv,
        fork: false,
        full_name: user + '/' + name,
        visibility: priv ? 'private' : 'public',
        default_branch: 'main',
        permissions: { push: priv || !blockSite },
      })
    if (sub === 'branches/main')
      return reply({ name: 'main', commit: { sha: sha(1), commit: { tree: { sha: sha(2) } } } })
    if (sub === 'git/trees/' + sha(2))
      return reply({
        truncated: false,
        tree: data
          ? [
              {
                path: data.path,
                sha: data.sha,
                size: Buffer.from(data.content, 'base64').length,
                mode: '100644',
              },
            ]
          : [],
      })
    if (priv && sub.startsWith('git/blobs/') && assets.has(sub.slice(10))) {
      const asset = assets.get(sub.slice(10))
      const bytes = Buffer.from(asset.content, 'base64')
      if (brokenPhoto) bytes[17] ^= 1
      return reply({ ...asset, content: bytes.toString('base64'), encoding: 'base64' })
    }
    if (priv && data && sub === 'git/blobs/' + data.sha)
      return reply({ ...data, encoding: 'base64' })
    if (sub.startsWith('contents/')) {
      const target = sub.slice(9)
      if (req.method() === 'GET' && data?.path === target && !priv)
        return reply({ ...data, type: 'file', encoding: 'base64' })
      if (req.method() !== 'PUT') return bad()
      const body = req.postDataJSON()
      if (priv && /^onepost-assets\/[a-f0-9-]{36}\.bin$/.test(target)) {
        const bytes = Buffer.from(body.content, 'base64')
        if (
          body.sha ||
          bytes.includes('PNG') ||
          bytes.includes('onepost.invalid') ||
          bytes.includes('fixture') ||
          bytes.includes('手记') ||
          body.branch !== 'main'
        )
          return bad()
        const id = sha(400 + assets.size)
        assets.set(id, { sha: id, content: body.content, path: target })
        return reply({ commit: { sha: sha(300) }, content: { sha: id, path: target } })
      }
      if (body.sha !== data?.sha || body.branch !== 'main') return bad()
      const text = Buffer.from(body.content, 'base64').toString()
      if ([token, pass].some((k) => text.includes(k))) return bad()
      if (priv) {
        if (
          target !== 'onepost.v1.json' ||
          text.includes('river') ||
          text.includes('onepost.invalid') ||
          text.includes('upload-fixture') ||
          text.includes('手记') ||
          !JSON.parse(text).ciphertext
        )
          return bad()
      } else if (!text.includes('手记') || target !== 'posts/hello.md') return bad()
      const record = { path: target, sha: sha(++writes + 10), content: body.content }
      files.set(name, record)
      return reply({
        commit: { sha: sha(200 + writes) },
        content: { path: target, sha: record.sha },
      })
    }
    return bad()
  })
  await p.goto('https://onepost.test/onepost/')
  const shot = async (name) => {
    assert.ok(
      await p.evaluate(() =>
        [...document.querySelectorAll('html,dialog[open]')].every(
          (n) => n.scrollWidth <= n.clientWidth + 1,
        ),
      ),
    )
    if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png') })
  }
  const authorize = async () => {
    await p.click('#authorize')
    await p.waitForFunction(
      () =>
        !document.querySelector('#connection').open ||
        document.querySelector('#authError').textContent,
    )
    assert.equal(await p.textContent('#authError'), '')
    await p.waitForSelector('#workspace')
  }
  const pair = async () => {
    await p.click('#account')
    await p.check('#enableSync')
    await p.check('#remember')
    await p.fill('#syncRepo', 'river/data')
    await shot('profile' + width)
    await p.uncheck('#autoSync')
    await p.fill('#token', token)
    await p.fill('#passphrase', pass)
    await p.fill('#repeatPass', pass)
    await authorize()
  }
  const inspect = async () => {
    assert.ok(
      await p.evaluate(
        async (secrets) => {
          const open = indexedDB.open('onepost-device-v1')
          const db = await new Promise((r) => {
            open.onsuccess = () => r(open.result)
          })
          const req = db.transaction('profile').objectStore('profile').get('active')
          const record = await new Promise((r) => {
            req.onsuccess = () => r(req.result)
          })
          db.close()
          return (
            record.remembered &&
            record.paired &&
            record.box.ciphertext &&
            !secrets.some((k) => JSON.stringify([record, localStorage, sessionStorage]).includes(k))
          )
        },
        [token, pass, '手记', 'river/data'],
      ),
    )
  }
  const sync = async () => {
    await p.click('#syncNow')
    await p.waitForFunction(() => !document.querySelector('#syncNow').disabled)
    const status = await p.innerText('#syncStatus')
    assert.match(status, /已同步|已保留冲突副本/)
  }
  const publish = async () => {
    await p.click('#publish')
    await p.click('#send')
    await p.waitForSelector('#release[aria-busy=false]')
    assert.match(await p.innerText('#outcome'), /已同步到私有仓库/)
    await p.click('#send')
  }
  const rememberOnly = async () => {
    await p.click('#account')
    await p.check('#remember')
    await p.fill('#token', token)
    await p.fill('#passphrase', pass)
    await p.fill('#repeatPass', pass)
    await p.click('#authorize')
    await p.waitForSelector('#connection', { state: 'hidden' })
    await p.reload()
    await p.waitForFunction(() =>
      document.querySelector('#accountLabel').textContent.includes('解锁'),
    )
    await p.click('#account')
    assert.ok(await p.isHidden('#token'))
    await p.fill('#passphrase', pass)
    await p.click('#authorize')
    await p.waitForSelector('#connection', { state: 'hidden' })
    assert.equal(await p.innerText('#accountLabel'), '@river')
    assert.ok(await p.isHidden('#workspace'))
    await p.click('#account')
    await p.click('#disconnect')
    await p.waitForSelector('#connection', { state: 'hidden' })
  }
  return { p, pair, sync, publish, shot, inspect, authorize, rememberOnly }
}
async function imageHandoff(browser, desk, source) {
  const d = desk.p
  async function add(p, color) {
    const png = await p.evaluate((color) => {
      const c = document.createElement('canvas')
      c.width = 120
      c.height = 74
      const context = c.getContext('2d')
      context.fillStyle = color
      context.fillRect(0, 0, 120, 74)
      return c.toDataURL().split(',')[1]
    }, color)
    const n = await p.locator('#preview img').count()
    await p.setInputFiles('#mediaFiles', {
      name: 'private-photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    })
    await p.waitForFunction((n) => document.querySelectorAll('#preview img').length === n + 1, n)
  }
  await d.fill('#source', source.replace('draft: false', 'draft: true'))
  await add(d, '#c3ddb6')
  await desk.pair()
  assert.equal(assets.size, 1)
  await d.click('#manage')
  await d.selectOption('#choose', 'journal')
  await d.selectOption('#format', 'markdown')
  await d.selectOption('#delivery', 'github')
  await d.fill('#repo', 'river/writing')
  await d.click('#detect')
  await d.waitForFunction(() => document.querySelector('#branch').value === 'main')
  await d.click('#setup button[type=submit]')
  await add(d, '#f5c595')
  await desk.sync()
  assert.equal(assets.size, 2)
  assert.equal(uploads, 0)
  const draft = await d.inputValue('#source')
  await d.fill('#source', draft + '继续修改。')
  await desk.sync()
  assert.equal(assets.size, 2)
  const phone = await device(browser, 390)
  const m = phone.p
  try {
    brokenPhoto = true
    await phone.pair()
    await m.waitForFunction(() =>
      document.querySelector('#photoStatus').textContent.includes('校验失败'),
    )
    assert.equal(uploads, 0)
    brokenPhoto = false
    await phone.sync()
    await m.waitForFunction(() => document.querySelectorAll('#preview img').length === 2)
    assert.equal(await m.inputValue('#source'), draft + '继续修改。')
    await m.click('#publish')
    assert.ok(await m.isHidden('#send'))
    await m.click('#back')
    await m.click('#openMedia')
    await m.selectOption('#hostKind', 'imgbed')
    await m.fill('#mediaEndpoint', 'https://img.test')
    await m.fill('#mediaSecret', 'upload-fixture')
    await m.click('#hostSave')
    await m.waitForFunction(() =>
      document.querySelector('#mediaStatus').textContent.includes('已连接'),
    )
    await m.click('#mediaBack')
    await m.uncheck('#draft')
    await m.fill('#source', (await m.inputValue('#source')) + '手机补记。')
    const before = await m.inputValue('#source')
    await m.click('#publish')
    await m.waitForSelector('#releaseImages img')
    assert.equal(await m.locator('#releaseImages img').count(), 2)
    assert.match(await m.innerText('#releaseImages'), /公开 2 张配图/)
    await phone.shot('photo-release')
    assert.equal(uploads, 0)
    const send = async () => {
      await m.click('#send')
      await m.waitForSelector('#release[aria-busy=false]')
    }
    blockSite = true
    await send()
    assert.equal(uploads, 0)
    assert.match(await m.innerText('#releaseTitle'), /预检未通过/)
    blockSite = false
    await send()
    assert.equal(uploads, 2)
    assert.match(await m.innerText('#outcome'), /原稿未改动/)
    assert.equal(await m.inputValue('#source'), before)
    assert.equal(referenceBatches.length, 0)
    assert.ok(!files.has('writing'))
    await send()
    assert.equal(uploads, 3)
    assert.equal(referenceBatches.length, 1)
    assert.equal(referenceBatches[0].version, 1)
    const refs = referenceBatches[0].updates
    assert.equal(refs.length, 1)
    assert.deepEqual(refs[0].images, ['objects/1.png', 'objects/3.png'])
    assert.ok(refs[0].link.startsWith('https://github.com/river/writing/blob/main/'))
    assert.match(await m.innerText('#outcome'), /已同步图床引用/)
    assert.equal(assets.size, 2)
    const published = await m.inputValue('#source')
    assert.ok(!published.includes('onepost.invalid'))
    assert.ok(published.includes('/objects/1.png') && published.includes('/objects/3.png'))
    assert.match(await m.innerText('#outcome'), /已同步到私有仓库/)
    const article = Buffer.from(files.get('writing').content, 'base64').toString()
    assert.ok(
      article.includes('/objects/1.png') &&
        article.includes('/objects/3.png') &&
        !article.includes('onepost.invalid'),
    )
    await desk.sync()
    assert.equal(await d.inputValue('#source'), published)
    assert.deepEqual(errors, [])
    console.log(
      'PASS encrypted photo handoff, tamper rejection, release preflight, automatic uploads, partial retry and rewritten draft sync',
    )
  } catch (e) {
    console.error(
      errors,
      await m.locator('#syncStatus').textContent(),
      await m.locator('#photoStatus').textContent(),
      await m.locator('#outcome').textContent(),
      await m.locator('#notice').textContent(),
    )
    throw e
  }
}
async function run() {
  const browser = await chromium.launch(
    process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
  )
  try {
    const desk = await device(browser, 1320)
    const source =
      '---\nslug: hello\ntitle: 滨江骑行手记\ndate: 2025-09-04\nsummary: 下班后沿着江边骑行。\ntags: [骑行]\ntargets: [journal]\ndraft: false\n---\n\n## 江边小路\n\n今天骑了五公里。\n'
    if (process.env.SYNC_IMAGES) return await imageHandoff(browser, desk, source)
    const d = desk.p
    await d.fill('#source', source)
    await desk.pair()
    assert.equal(writes, 1)
    await d.click('#manage')
    await d.selectOption('#choose', 'journal')
    await d.selectOption('#format', 'markdown')
    await d.selectOption('#delivery', 'github')
    await d.fill('#repo', 'river/writing')
    await d.click('#detect')
    await d.waitForFunction(() => document.querySelector('#branch').value === 'main')
    await d.click('#setup button[type=submit]')
    await desk.publish()
    assert.equal(writes, 3)
    await desk.inspect()
    await desk.shot('workspace')
    console.log('PASS encrypted workspace, configuration and publication history')
    const phone = await device(browser, 390)
    const m = phone.p
    await phone.pair()
    assert.equal(await m.inputValue('#source'), source)
    assert.equal(writes, 3)
    await m.fill('#source', source + '手机补记。')
    await phone.publish()
    assert.equal(writes, 5)
    await phone.inspect()
    await m.click('#historyButton')
    assert.equal(await m.locator('#entries a').count(), 2)
    await phone.shot('history')
    await m.click('#library .close')
    await desk.sync()
    assert.match(await d.inputValue('#source'), /手机补记/)
    console.log('PASS device handoff, tracked SHA update from phone and desktop pull')
    await d.fill('#source', source + '电脑编辑')
    await m.fill('#source', source + '手机编辑')
    await desk.sync()
    await phone.sync()
    await m.waitForSelector('#conflictNote')
    await m.click('#libraryButton')
    assert.equal(await m.locator('#entries .entry').count(), 2)
    await phone.shot('copies')
    await m.fill('#findEntry', '手机编辑')
    assert.equal(await m.locator('#entries button:visible').count(), 1)
    await m.fill('#findEntry', '')
    await m.click('#entries button:not([aria-current=true])')
    assert.match(await m.inputValue('#source'), /电脑编辑/)
    await m.click('#libraryButton')
    await m.click('#newDraft')
    await m.fill('#source', '还未写完的手记')
    await phone.sync()
    await m.click('#account')
    await Promise.all([m.waitForEvent('load'), m.click('#lockVault')])
    await m.waitForFunction(() =>
      document.querySelector('#accountLabel').textContent.includes('解锁'),
    )
    assert.ok(!(await m.inputValue('#source')).includes('还未写完'))
    await m.click('#account')
    assert.ok(await m.isHidden('#token'))
    const count = requests.length
    await m.fill('#passphrase', 'incorrect-and-long')
    await m.click('#authorize')
    await m.waitForSelector('#authError:not(:empty)')
    assert.equal(requests.length, count)
    await m.fill('#passphrase', pass)
    await phone.authorize()
    assert.equal(await m.inputValue('#source'), '还未写完的手记')
    await phone.shot('resume')
    await m.click('#account')
    await m.check('#toggleAuto')
    await m.click('#connection .close')
    const before = writes
    await m.fill('#source', '随手记录 · 自动保存')
    await m.waitForFunction(
      () => document.querySelector('#syncStatus').textContent.startsWith('已同步'),
      null,
      { timeout: 35000 },
    )
    assert.equal(writes, before + 1)
    await m.click('#account')
    await m.click('#forgetToken')
    await m.waitForSelector('#forgetToken', { state: 'hidden' })
    await Promise.all([m.waitForEvent('load'), m.click('#lockVault')])
    await m.waitForFunction(() =>
      document.querySelector('#accountLabel').textContent.includes('解锁'),
    )
    await m.click('#account')
    assert.ok(await m.isVisible('#token'))
    const previous = requests.length
    await m.fill('#passphrase', pass)
    await m.click('#offline')
    await m.waitForSelector('#workspace')
    assert.equal(requests.length, previous)
    assert.equal(await m.inputValue('#source'), '随手记录 · 自动保存')
    console.log('PASS idle auto-sync, forget token, offline unlock and encrypted recovery')
    await m.click('#account')
    await m.click('#disconnect')
    await m.waitForFunction(
      () => document.querySelector('#accountLabel').textContent === '连接 GitHub',
    )
    await m.waitForSelector('#workspace', { state: 'hidden' })
    const n = requests.length
    await phone.rememberOnly()
    assert.deepEqual(requests.slice(n), ['/user', '/user'])
    console.log('PASS optional token-only mode, no private repository needed')
    assert.deepEqual(errors, [])
    console.log('PASS conflict copies, draft library, lock, wrong password, unlock and forget')
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e.stack?.slice(-700))
  process.exitCode = 1
})
