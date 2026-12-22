import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse as yaml } from 'yaml'
import {
  parseArticle,
  retarget,
  checkRelease,
  plan,
  validateConfig,
  createRegistry,
} from '../src/index.mjs'

const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const text = read('article.md')
const config = JSON.parse(read('onepost.json'))
const post = parseArticle(text)
const changed = (name) => parseArticle(retarget(text, [name]))
const one = (format) => ({ version: 1, sites: { x: { format } } })

test('starter targets share the body and project only their public fields', () => {
  const input = text.replace('tags:', 'privateNote: Secret.value\ntags:')
  const [a, h, j, json] = plan(parseArticle(input), config)
  assert.match(a.path, /src\/content\/blog/)
  assert.equal(yaml(h.text.split('---')[1]).summary, post.summary)
  assert.equal(yaml(j.text.split('---')[1]).layout, 'post')
  assert.equal(j.path, '_posts/' + post.date + '-' + post.slug + '.md')
  assert.equal(JSON.parse(json.text).text, post.summary)
  for (const file of [a, h, j, json]) assert.doesNotMatch(file.text, /Secret\.value|targets:/)
  assert.match(plan(changed('x'), one({ type: 'hexo' }))[0].path, /source\/_posts/)
})

test('field mapping, custom data and templates work independently per site', () => {
  const a = parseArticle(read('examples/sites/article.md'))
  const sites = JSON.parse(read('examples/sites/onepost.json'))
  const [f, s] = plan(a, sites)
  assert.equal(f.path, 'articles/2026/' + a.slug + '.md')
  assert.equal(yaml(f.text.split('---')[1]).author, 'River')
  assert.deepEqual(JSON.parse(s.text), { id: a.slug, text: a.summary })
  const m = plan(
    changed('x'),
    one({ type: 'markdown', body: 'summary', path: '{year}/{month}/{day}/{slug}.md' }),
  )[0]
  assert.equal(m.path, '2026/05/16/morning-walk.md')
  assert.equal(m.text.split('\n---\n')[1].trim(), post.summary)
})

test('four original targets use a separate configuration', () => {
  const old = parseArticle(read('examples/legacy/article.md'))
  const [a, b, m, d] = plan(old, JSON.parse(read('examples/legacy/onepost.json')))
  assert.equal(yaml(a.text.split('---')[1]).excerpt, old.summary)
  assert.equal(yaml(b.text.split('---')[1]).description, old.summary)
  assert.equal(yaml(m.text).description.zh, old.summary)
  assert.equal(JSON.parse(d.text).draft, true)
  assert.equal(d.private, true)
  for (const file of [a, b, m]) assert.ok(!file.text.includes(old.project))
})

test('reject drafts, invalid metadata, duplicate targets and unsafe Markdown', () => {
  for (const [a, b] of [
    ['draft: false', 'draft: true'],
    ['draft: false', ''],
    ['slug: morning-walk', 'slug: ../oops'],
    ['2026-05-16', '2026-02-31'],
    ['2026-05-16', '2199-01-01'],
    ['journal, garden', 'journal, journal'],
    ['journal, garden', 'unknown, garden'],
    ['## 第一束光', '<script>example()</script>'],
    ['## 第一束光', '![photo](./photo.png)'],
    ['## 第一束光', '[a](javascript:example())'],
  ]) {
    assert.throws(() => {
      const article = parseArticle(text.replace(a, b))
      checkRelease(article)
      plan(article, config)
    })
  }
  assert.throws(() => validateConfig({ version: 2, sites: {} }))
  assert.throws(() => plan(changed('x'), one({ type: 'json', fields: { oops: 'targets' } })))
})

test('plugin API is versioned, rejects collisions and validates output paths', () => {
  const registry = createRegistry()
  assert.throws(() => registry.use({ apiVersion: 2, formats: {} }))
  assert.throws(() => registry.use({ apiVersion: 1, formats: { astro() {}, newformat() {} } }))
  assert.equal(registry.format('newformat'), undefined)
  for (const path of [
    '../bad.md',
    '/tmp/demo',
    'x\\abc',
    'con.txt',
    '.git/config',
    'a/../x',
    'C:/x',
    'safe/.github/workflows/x.yml',
  ]) {
    const r = createRegistry()
    r.use({ apiVersion: 1, formats: { custom: () => ({ path, text: 'abc' }) } })
    assert.throws(() => plan(changed('x'), one({ type: 'custom' }), r))
  }
  assert.throws(() => {
    post.tags.push('update')
  })
})
