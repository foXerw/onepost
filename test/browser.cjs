// Optional smoke tests: install Playwright and Chromium. No external requests.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { unzipSync, strFromU8 } = require('fflate')
const root = path.resolve(__dirname, '..')
const local = (name) => path.join(root, name)

async function run() {
  const browser = await chromium.launch(
    process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
  )
  try {
    const { parseArticle, plan } = await import('../src/index.mjs')
    for (const width of [1440, 390, 320, 820]) {
      const p = await browser.newPage({ viewport: { width, height: width > 1000 ? 930 : 844 } })
      p.setDefaultTimeout(20000)
      const errors = []
      p.on('pageerror', (e) => errors.push(e.message.slice(0, 120)))
      p.on('dialog', (d) => d.accept())
      await p.route('**/*', (r) => {
        if (r.request().url() === 'https://offline.test/')
          return r.fulfill({ path: local('OnePost.html'), contentType: 'text/html' })
        errors.push('external request')
        return r.abort()
      })
      await p.goto('https://offline.test/')
      const shot = async (name) => {
        const sizes = await p.evaluate(() => [innerWidth, document.documentElement.scrollWidth])
        assert.equal(sizes[0], sizes[1])
        if (process.env.SHOTS)
          await p.screenshot({
            path: path.join(process.env.SHOTS, name + width + '.png'),
            fullPage: name === 'editor',
          })
      }
      const download = async (id) => {
        const [d] = await Promise.all([p.waitForEvent('download'), p.click(id)])
        return readFileSync(await d.path())
      }
      await shot('editor')
      assert.equal(await p.locator('#sites input:checked').count(), 4, errors.join(', '))
      const zip = unzipSync(await download('#export'))
      const article = parseArticle(readFileSync(local('article.md'), 'utf8'))
      const files = plan(article, JSON.parse(readFileSync(local('onepost.json'))))
      for (const f of files) assert.equal(strFromU8(zip[f.siteId + '/' + f.path]), f.text)
      await p.click('#add')
      await p.fill('#key', 'personal')
      await p.fill('#label', '我的散步手记')
      await p.fill('#template', 'articles/{year}/{slug}.md')
      await p.click('#advanced summary')
      await p.fill(
        '#fields',
        '{\n  "headline": "title",\n  "posted": "date",\n  "topics": "tags"\n}',
      )
      await shot('add')
      await p.click('#setup button[type=submit]')
      await p.waitForSelector('#settings', { state: 'hidden' })
      await p.check('input[value=personal]')
      await p.click('#mode')
      assert.match(await p.innerText('#preview'), /headline:/)
      assert.match(await p.innerText('#path'), /articles\/2026/)
      await p.click('#manage')
      const config = JSON.parse(await download('#saveConfig'))
      assert.equal(config.sites.personal.format.fields.posted, 'date')
      await p.click('#remove')
      assert.equal(await p.locator('#sites input').count(), 4)
      await p.click('#manage')
      await p.setInputFiles('#cfgFile', local('examples/plugin/onepost.json'))
      await p.waitForSelector('#issue:not(:empty)')
      assert.match(await p.innerText('#issue'), /命令行/)
      await p.setInputFiles('#cfgFile', local('examples/sites/onepost.json'))
      await p.waitForSelector('#sites [value="writing"]', { state: 'attached' })
      await p.click('#settings .close')
      await p.setInputFiles('#file', local('examples/sites/article.md'))
      await p.waitForSelector('#sites [value=writing]:checked')
      const custom = unzipSync(await download('#export'))
      assert.match(strFromU8(custom['writing/articles/2026/morning-walk.md']), /author: River/)
      await p.fill('#source', '---\nslug: bad\n---\nx')
      assert.ok(await p.isDisabled('#export'))
      assert.deepEqual(errors, [])
      await p.close()
      console.log('PASS', width, 'offline preview, exact ZIP, custom format, config round trip')
    }
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e.stack?.slice(-900))
  process.exitCode = 1
})
