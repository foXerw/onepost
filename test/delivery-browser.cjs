// Optional Chromium integration test. Intercept every HTTP request and emulate GitHub + the worker.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const { readFileSync } = require('node:fs')
const { randomBytes } = require('node:crypto')
const { unzipSync, strFromU8 } = require('fflate')
const { spawnSync } = require('node:child_process')
const token = 'github_pat_' + randomBytes(30).toString('hex')
async function run() {
  const { fixture } = await import('./delivery-fixture.mjs')
  const f = fixture()
  const errors = []
  const b = await chromium.launch(
    process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
  )
  try {
    const p = await b.newPage({ viewport: { width: 1370, height: 960 } })
    p.setDefaultTimeout(12000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('dialog', (d) => d.accept())
    await p.route('**/*', async (r) => {
      const req = r.request(),
        url = new URL(req.url())
      if (url.href === 'https://offline.test/')
        return r.fulfill({
          path: path.join(__dirname, '../OnePost.html'),
          contentType: 'text/html',
        })
      if (
        url.origin !== 'https://api.github.com' ||
        req.headers().authorization !== 'Bearer ' + token ||
        url.href.includes(token) ||
        req.postData()?.includes(token)
      ) {
        errors.push('unexpected request')
        return r.abort()
      }
      try {
        const result = await f.route(
          url.pathname.slice(1) + url.search,
          req.postDataJSON(),
          req.method(),
        )
        const headers = { 'access-control-allow-origin': '*' }
        if (result === 'accepted') {
          const d = f.dispatches.at(-1)
          f.set(
            'onepost/receipts/' + d.slug + '.json',
            JSON.stringify({
              source: d.sha,
              mode: 'publish',
              status: 'submitted',
              postId: 321,
              ...(d.action === 'review' ? { review: 1, checked: '222' } : {}),
            }),
          )
          return r.fulfill({ status: 204, headers })
        }
        return r.fulfill({ status: result === null ? 404 : 200, json: result || {}, headers })
      } catch (e) {
        errors.push(e.message)
        return r.abort()
      }
    })
    const shot = async (name) => {
      if (process.env.SHOTS)
        await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png') })
      assert(
        await p.evaluate(() =>
          [...document.querySelectorAll('dialog[open],html')].every(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
        ),
        name,
      )
      assert.deepEqual(errors, [])
    }
    async function configure(btn, repo) {
      await p.click('#add')
      await p.click(btn)
      await p.fill('#repo', 'river/' + repo)
      if (repo === 'delivery') {
        await p.selectOption('#cnMode', 'publish')
        await p.selectOption('#cnAI', 'yes')
      }
      await p.click('#detect')
      await p.waitForFunction(() => document.querySelector('#repo').dataset.checked)
      if (repo === 'delivery') {
        await p.evaluate(() => (document.querySelector('#settings').scrollTop = 0))
        await shot('cn-setup')
        assert.match(await p.getAttribute('#installLink', 'href'), /river\/delivery\/new\/main/)
      }
      await p.click('#setup [type=submit]')
      await p.waitForSelector('#settings', { state: 'hidden' })
    }
    try {
      await p.goto('https://offline.test/')
      await p.click('#account')
      await p.fill('#token', token)
      await p.click('#authorize')
      await p.waitForSelector('#connection', { state: 'hidden' })
      await configure('#hostStart', 'library')
      await configure('#cnStart', 'delivery')
      await p.setViewportSize({ width: 320, height: 740 })
      await p.click('#manage')
      await p.selectOption('#choose', 'cnblogs')
      await p.click('#detect')
      await p.waitForFunction(() => document.querySelector('#repo').dataset.checked)
      await shot('setup-mobile')
      await p.click('#settings .close')
      await p.setViewportSize({ width: 1370, height: 960 })
      await p.reload()
      await p.click('#account')
      await p.fill('#token', token)
      await p.click('#authorize')
      await p.waitForSelector('#connection', { state: 'hidden' })
      const source =
        '---\nslug: serial-log\ntitle: 让串口日志留住第一条错误\nsummary: 在启动时记录复位原因。\ndate: 2025-10-01\ntags: [嵌入式, 精选]\ntargets: []\nmeta: {notes: HIDDEN}\ndraft: false\n---\n\n## 先记录，再打印\n\n我在启动时先读取复位原因，再初始化串口。下一次复位时，第一条线索终于没有消失。'
      await p.fill('#source', source)
      await p.check('[value=hosted]')
      await p.check('[value=cnblogs]')
      await p.evaluate(() => window.scrollTo(0, 0))
      await shot('services')
      await p.click('#publish')
      await shot('combined')
      await p.click('#send')
      await p.waitForFunction(() =>
        document.querySelector('#destinations').innerText.includes('#321'),
      )
      assert.deepEqual(
        f.dispatches.map((d) => d.action),
        ['publish'],
      )
      assert(!JSON.stringify([...f.records.keys()].map((k) => f.text(k))).includes('HIDDEN'))
      await p.click('#send')
      await p.click('#publish')
      await p.click('#send')
      await p.waitForSelector('#releaseTitle:text("已发起交付")')
      assert.equal(f.dispatches.length, 1)
      await p.click('#send')
      await p.setViewportSize({ width: 390, height: 844 })
      await p.click('#openTasks')
      await p.click('#outboxHistory summary')
      await p.click('#sentSlugs button')
      await p.click('#checkReview')
      await p.waitForFunction(() =>
        document.querySelector('#taskDetail').innerText.includes('审核通过'),
      )
      await shot('cn-receipt')
      await p.click('#tasks .close')
      await p.uncheck('[value=cnblogs]')
      const raw = await p.inputValue('#source')
      await p.fill(
        '#source',
        raw
          .replace('serial-log', 'sketch')
          .replace('让串口日志留住第一条错误', '画下江边的一棵树')
          .replace('嵌入式', '生活'),
      )
      await p.click('#publish')
      await p.click('#send')
      await p.waitForSelector('#releaseTitle:text("发布完成")')
      await p.click('#send')
      await p.click('#openHub')
      await p.waitForFunction(() =>
        document.querySelector('#feedCount').innerText.includes('2 / 2'),
      )
      await p.selectOption('#filterKind', 'tags')
      await p.fill('#filterTags', '嵌入式')
      await shot('subscribe-mobile')
      assert.match(await p.innerText('#feedCount'), /1 \/ 2/)
      await p.setViewportSize({ width: 1300, height: 920 })
      await shot('subscribe')
      const dl = async (id) => {
        const [d] = await Promise.all([p.waitForEvent('download'), p.click(id)])
        return readFileSync(await d.path())
      }
      const script = await dl('#saveScript')
      assert(!script.includes(token))
      assert(script.includes('嵌入式'))
      assert.equal(
        spawnSync(process.execPath, ['--input-type=module', '--check'], { input: script }).status,
        0,
      )
      const zip = unzipSync(await dl('#feedZip'))
      assert.deepEqual(Object.keys(zip), ['serial-log.md'])
      assert.match(strFromU8(zip['serial-log.md']), /description: /)
      await p.locator('#hostList button').first().click()
      await p.waitForFunction(() =>
        document.querySelector('#feedCount').innerText.includes('1 / 1'),
      )
      assert(!f.records.has('onepost/articles/sketch.json'))
      assert.deepEqual(errors, [])
      console.log(
        'PASS one-time binding, account reconnect, combined release, receipts, review, repeat protection, tag selection, ZIP, script and withdrawal',
      )
    } catch (e) {
      console.error(errors, await p.locator('dialog[open]').allInnerTexts())
      if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'error.png') })
      throw e
    }
  } finally {
    await b.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
