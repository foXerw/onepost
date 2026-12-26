// Optional Playwright integration test. Only the explicitly selected local Go fixture can receive bytes.
const { chromium } = require('playwright')
const { randomBytes } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { unzipSync } = require('fflate')
const path = require('node:path')
const assert = require('node:assert/strict')
const html = path.resolve(__dirname, '../OnePost.html')
const token = 'github_pat_' + randomBytes(32).toString('hex')
const pass = 'local-vault-test-only'
const sha = 'a'.repeat(40)
async function run() {
  const browser = await chromium.launch(
    process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
  )
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = [],
    written = []
  let posts = 0,
    custom = 0
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  await p.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const headers = { 'access-control-allow-origin': 'https://offline.test' }
    const reply = (json, status = 200) => route.fulfill({ headers, status, json })
    if (url.href === 'https://offline.test/')
      return route.fulfill({ path: html, contentType: 'text/html' })
    if (url.origin === 'https://api.github.com') {
      assert.equal(req.headers().authorization, 'Bearer ' + token)
      if (url.pathname === '/user') return reply({ login: 'river' })
      if (url.pathname === '/repos/river/photos')
        return reply({
          full_name: 'river/photos',
          visibility: 'public',
          permissions: { push: true },
          id: 88,
          default_branch: 'main',
        })
      if (url.pathname.endsWith('/branches/main'))
        return reply({ name: 'main', commit: { sha, commit: { tree: { sha } } } })
      if (url.pathname.includes('/git/trees/')) return reply({ tree: [], truncated: false })
      if (url.pathname.includes('/contents/images/') && req.method() === 'PUT') {
        const filename = url.pathname.split('/contents/')[1]
        written.push(filename)
        return reply({ commit: { sha }, content: { sha, path: filename } })
      }
    }
    if (url.origin === 'https://img.test') {
      assert.equal(req.headers()['x-auth-token'], 'writer-fixture')
      assert.equal(req.headers().authorization, undefined)
      if (req.method() === 'POST') posts++
      if (process.env.IMGBED_FIXTURE) {
        const result = await fetch('http://127.0.0.1:18537' + url.pathname, {
          method: req.method(),
          headers: {
            origin: 'https://offline.test',
            'X-Auth-Token': 'writer-fixture',
            ...(req.method() === 'POST' ? { 'Content-Type': req.headers()['content-type'] } : {}),
          },
          body: req.postDataBuffer() || undefined,
        })
        assert.equal(result.headers.get('Access-Control-Allow-Origin'), 'https://offline.test')
        return reply(await result.json(), result.status)
      }
      if (url.pathname === '/api/upload/info')
        return reply({ baseURL: url.origin, maxSizeMB: 5, allowedTypes: ['png'] })
      if (url.pathname === '/api/upload')
        return reply({ url: 'https://img.test/objects/xx/image.png' })
    }
    if (url.origin === 'https://custom.test') {
      assert.equal(req.headers().authorization, 'Bearer custom-fixture')
      custom++
      return custom === 2
        ? reply({}, 503)
        : reply({ data: { url: 'https://cdn.test/' + custom + '.png' } })
    }
    errors.push('Unexpected network ' + url.origin)
    return route.abort()
  })
  const waitText = (id, text) =>
    p.waitForFunction(
      ([id, text]) => document.getElementById(id).textContent.includes(text),
      [id, text],
    )
  const picture = async (method, color) => {
    await p.evaluate(
      async ({ method, color }) => {
        const canvas = document.createElement('canvas')
        canvas.width = 180
        canvas.height = 120
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 180, 120)
        const blob = await new Promise((resolve) => canvas.toBlob(resolve))
        const transfer = new DataTransfer()
        transfer.items.add(new File([blob], 'private.png', { type: 'image/png' }))
        const el = document.getElementById('source')
        el.selectionStart = el.selectionEnd = el.value.length
        if (method === 'file') {
          const input = document.querySelector('#mediaFiles')
          input.files = transfer.files
          input.dispatchEvent(new Event('change'))
        } else if (method === 'paste')
          el.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: transfer, cancelable: true }),
          )
        else el.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, cancelable: true }))
      },
      { method, color },
    )
  }
  const count = async (n) =>
    p.waitForFunction((n) => document.querySelector('#mediaCount').textContent === String(n), n)
  const shot = async (name) => {
    assert.ok(
      await p.evaluate(() =>
        [document.documentElement, document.getElementById('media')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    )
    if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png') })
  }
  try {
    await p.goto('https://offline.test/')
    await picture('paste', '#e8c7a8')
    await count(1)
    await p.waitForSelector('#preview img')
    assert.ok(await p.isDisabled('#export'))
    assert.equal(posts, 0)
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#save')])
    const zip = unzipSync(readFileSync(await download.path()))
    assert.equal(Object.keys(zip).length, 2)
    await p.click('#publish')
    await p.click('#send')
    await shot('photo-settings')
    await p.selectOption('#hostKind', 'imgbed')
    await p.fill('#mediaEndpoint', 'https://img.test')
    await p.fill('#mediaSecret', 'writer-fixture')
    await p.click('#hostSave')
    await waitText('mediaStatus', '已连接')
    assert.equal(await p.innerText('#mediaActive'), 'PicMoor')
    assert.equal(await p.getAttribute('#mediaAdmin', 'href'), 'https://img.test/admin/')
    assert.equal(posts, 0)
    await shot('photo-ready')
    await p.click('#uploadMedia')
    await count(0)
    assert.equal(posts, 1)
    assert.match(await p.inputValue('#source'), /https:\/\/img\.test\/objects\//)
    assert.ok(await p.isEnabled('#export'))
    assert.equal(await p.innerText('#mediaBack'), '返回发布')
    await p.click('#mediaBack')
    await p.waitForSelector('#release')
    await p.click('#back')
    await picture('file', '#a8e6cc')
    await count(1)
    await picture('drop', '#a2bafa')
    await count(2)
    await p.click('#openMedia')
    await p.click('#mediaSettings summary')
    await p.selectOption('#hostKind', 'custom')
    await p.fill('#mediaEndpoint', 'https://custom.test/upload')
    await p.fill('#mediaSecret', 'custom-fixture')
    await p.click('#hostSave')
    await p.click('#uploadMedia')
    await waitText('mediaStatus', '原稿未改动')
    await count(2)
    await p.click('#uploadMedia')
    await count(0)
    assert.equal(custom, 3)
    assert.ok(!(await p.evaluate(() => JSON.stringify(localStorage))).includes('fixture'))
    await p.click('#mediaBack')
    await p.click('#account')
    await p.check('#remember')
    await p.fill('#token', token)
    await p.fill('#passphrase', pass)
    await p.fill('#repeatPass', pass)
    await p.click('#authorize')
    await p.waitForSelector('#connection', { state: 'hidden' })
    await p.setViewportSize({ width: 1300, height: 900 })
    await picture('file', '#ecabaf')
    await count(1)
    await p.click('#openMedia')
    await p.fill('#mediaRepo', 'river/photos')
    await shot('photo-github')
    await p.click('#hostSave')
    await waitText('mediaStatus', '已保存')
    assert.equal(
      await p.getAttribute('#mediaAdmin', 'href'),
      'https://foxerw.github.io/picmoor/#repo=river%2Fphotos&dir=images',
    )
    await p.click('#uploadMedia')
    await count(0)
    assert.equal(written.length, 1)
    assert.ok(
      (await p.inputValue('#source')).includes(
        'https://raw.githubusercontent.com/river/photos/' + sha + '/images/',
      ),
    )
    await p.click('#mediaBack')
    await picture('file', '#dbadef')
    await count(1)
    const before = await p.inputValue('#source')
    await p.click('#openMedia')
    await p.click('#mediaSettings summary')
    await p.selectOption('#hostKind', 'imgbed')
    await p.fill('#mediaEndpoint', 'https://img.test')
    await p.fill('#mediaSecret', 'writer-fixture')
    await p.check('#mediaRemember')
    await p.click('#hostSave')
    await waitText('mediaStatus', '已连接')
    await p.click('#mediaBack')
    await p.reload()
    await waitText('accountLabel', '解锁')
    await p.click('#account')
    await p.fill('#passphrase', pass)
    await p.click('#authorize')
    await p.waitForSelector('#connection', { state: 'hidden' })
    await p.fill('#source', before)
    await p.waitForSelector('#preview img')
    await p.click('#openMedia')
    await p.click('#uploadMedia')
    await count(0)
    assert.equal(posts, 2)
    assert.deepEqual(errors, [])
    console.log(
      'PASS paste/drop/picker, draft ZIP, PicMoor, partial retries, GitHub, encrypted profile and local image restore',
    )
  } catch (e) {
    console.error(
      errors,
      await p.locator('#mediaStatus').textContent(),
      await p.locator('#notice').textContent(),
    )
    throw e
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
