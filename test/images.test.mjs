import test from 'node:test'
import assert from 'node:assert/strict'
import { checkRelease } from '../src/article.mjs'
import {
  settings,
  publicURL,
  postImage,
  githubImages,
  placeholder,
  fingerprint,
  refs,
} from '../src/web/image-hosts.mjs'

const bytes = new Uint8Array([1, 2, 3])
const file = (await fingerprint(bytes)) + '.png'
const item = { blob: new Blob([bytes], { type: 'image/png' }), ref: placeholder + file }
const sha = 'a'.repeat(40),
  revision = 'b'.repeat(40)
const config = { kind: 'github', repo: 'river/photos', dir: 'images' }
const path = 'images/' + file
const custom = {
  kind: 'custom',
  base: 'https://upload.test/add',
  field: 'photo',
  auth: 'Bearer',
  property: 'data.url',
}
test('pending images cannot escape through release or metadata', () => {
  assert.deepEqual(refs(item.ref + ' ' + item.ref), [item.ref])
  for (const key of ['body', 'cover', 'meta']) {
    assert.throws(
      () => checkRelease({ [key]: item.ref, draft: false, targets: ['site'], date: '2020-01-01' }),
      /尚未上传/,
    )
  }
  for (const bad of [
    'http://bad.test',
    'https://user:pass@bad.test',
    'javascript:bad',
    'https://bad.test/a)\nX',
    'https://onepost.invalid/a',
  ]) {
    assert.throws(() => publicURL(bad))
  }
  for (const bad of [{ dir: '../foo' }, { dir: '.github' }, { dir: 'xx//foo' }])
    assert.throws(() => settings({ ...config, ...bad }))
  for (const bad of [
    { base: 'https://upload.test/?key=secret' },
    { auth: 'cookie' },
    { property: 'data[0].url' },
    { field: 'a\nb' },
  ])
    assert.throws(() => settings({ ...custom, ...bad }))
})
test('custom uploads are bound to one endpoint with no cookies, redirects or echoed secrets', async (t) => {
  let response = { data: { url: 'https://cdn.test/image.png' } }
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++
    assert.equal(url, custom.base)
    assert.equal(options.headers.Authorization, 'Bearer fixture-secret')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.equal(options.body.get('photo').name, file)
    return Response.json(response)
  })
  await assert.rejects(postImage(custom, 'github_pat_never_forward_this', item))
  assert.equal(calls, 0)
  assert.equal(await postImage(custom, 'fixture-secret', item), response.data.url)
  for (const bad of [
    'javascript:bad',
    'https://cdn.test/x?auth=fixture-secret',
    'http://bad.test',
    undefined,
  ]) {
    response = { data: { url: bad } }
    await assert.rejects(postImage(custom, 'fixture-secret', item))
  }
})
test('PicMoor capability check and public URL binding', async (t) => {
  const host = { kind: 'imgbed', base: 'https://img.test/' }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['X-Auth-Token'], 'test-upload')
    return url.endsWith('/info')
      ? Response.json({ baseURL: 'https://cdn.test/blog/', maxSizeMB: 5, allowedTypes: ['png'] })
      : Response.json({ url: 'https://other.test/wrong' })
  })
  const info = await postImage(host, 'test-upload')
  assert.equal(info.publicBase, 'https://cdn.test/blog')
  await assert.rejects(postImage({ ...host, ...info }, 'test-upload', item), /域名/)
})
test('GitHub creates only, pins repo and branch and verifies identical remote bytes', async () => {
  let entry,
    content,
    puts = 0,
    truncated = false
  const repo = { id: 31, repo: config.repo, branch: 'main', visibility: 'public' }
  const images = githubImages(
    async (url, body) => {
      if (url.endsWith('/branches/main'))
        return { name: 'main', commit: { sha: revision, commit: { tree: { sha } } } }
      if (url.includes('/git/trees/')) return { truncated, tree: entry ? [entry] : [] }
      if (url.includes('/git/blobs/')) return { sha, content, encoding: 'base64' }
      assert.equal(url, 'repos/river/photos/contents/' + path)
      assert.equal(body.sha, undefined)
      assert.equal(body.branch, 'main')
      puts++
      content = body.content
      entry = { sha, path, mode: '100644', size: 3 }
      return { content: entry, commit: { sha: revision } }
    },
    async (name, visibility) => {
      assert.equal(visibility, 'public')
      return { ...repo, repo: name }
    },
    'river',
  )
  await assert.rejects(images.check({ ...config, repo: 'other/photos' }), /自己/)
  const target = await images.check(config)
  const url = 'https://raw.githubusercontent.com/river/photos/' + revision + '/' + path
  assert.equal(await images.upload(target, item), url)
  assert.equal(await images.upload(target, item), url)
  assert.equal(
    await images.upload({ ...target, base: 'https://cdn.test/v1' }, item),
    'https://cdn.test/v1/' + path,
  )
  content = 'other'
  await assert.rejects(images.upload(target, item), /覆盖/)
  truncated = true
  await assert.rejects(images.upload(target, item), /完整仓库/)
  repo.id++
  await assert.rejects(images.upload(target, item), /已变化/)
  assert.equal(puts, 1)
})

test('release selects only real images in outgoing content, once per file across all targets', async () => {
  const { outputImages, assertResolved } = await import('../src/web/release-images.mjs')
  const { checkReady } = await import('../src/article.mjs')
  const { publishBatch } = await import('../src/web/github.mjs')
  const cover = placeholder + 'a'.repeat(64) + '.jpg'
  const article = {
    body: '![图](' + item.ref + ')',
    summary: '简短摘要',
    cover,
    draft: false,
    targets: ['journal'],
    date: '2025-01-01',
  }
  const source = cover + '\n' + article.body
  checkReady(article)
  assert.throws(() => checkReady({ ...article, draft: true }), /草稿/)
  assert.throws(() => checkReady({ ...article, date: '2199-01-01' }), /日期/)
  assert.deepEqual(outputImages(article, [{ text: article.summary }], source), [])
  assert.deepEqual(
    outputImages(article, [{ text: article.body }, { text: JSON.stringify(article) }], source),
    [item.ref, cover],
  )
  assert.deepEqual(outputImages(article, [{ text: cover }], source), [cover])
  assert.throws(
    () => outputImages({ ...article, body: '`' + item.ref + '`' }, [{ text: item.ref }], source),
    /无法识别/,
  )
  assert.throws(() => outputImages(article, [{ text: placeholder + 'abc' }], source), /无法识别/)
  assert.throws(() => assertResolved([{ text: article.body }]), /未替换/)
  await assert.rejects(publishBatch({}, [{ file: { text: article.body } }]), /尚未替换/)
})

import {
  referenceUpdates,
  referencedImages,
  writeReferences,
  githubReferences,
} from '../src/web/references.mjs'

const host = {
  kind: 'imgbed',
  base: 'https://img.test',
  publicBase: 'https://cdn.test/files',
  references: true,
}
const articleJob = {
  state: 'written',
  publish: { type: 'hosted', repo: 'river/articles', branch: 'main', visibility: 'public' },
  file: {
    path: 'onepost/articles/post.json',
    text: JSON.stringify({
      cover: 'https://cdn.test/files/1.png?size=1',
      body: '![a](https://cdn.test/files/1.png) ![b](https://cdn.test/files/2.webp#v)',
    }),
  },
}
test('only successful final outputs contribute, including covers, edited articles and withdrawals', async () => {
  const jobs = ['written', 'blocked', 'failed', 'ready', 'paused'].map((state) => ({
    ...articleJob,
    state,
  }))
  const [first, ...other] = await referenceUpdates(host, jobs, '旅行记')
  assert.equal(other.length, 0)
  assert.deepEqual(first.images, ['1.png', '2.webp'])
  assert.equal(first.link, 'https://github.com/river/articles/blob/main/onepost/articles/post.json')
  assert.equal(first.title, '旅行记')
  for (const state of ['unchanged', 'withdrawn']) {
    const [u] = await referenceUpdates(
      host,
      [
        {
          ...articleJob,
          state,
          file: {
            ...articleJob.file,
            text: state === 'withdrawn' ? articleJob.file.text : 'no photos',
          },
        },
      ],
      '新版',
    )
    assert.equal(u.key, first.key)
    assert.deepEqual(u.images, [])
  }
})
test('redact private and delivery labels, exclude lookalike hosts and foreign directories', async () => {
  for (const d of [{ type: 'cnblogs' }, { type: 'github', visibility: 'private' }]) {
    const [r] = await referenceUpdates(
      host,
      [{ ...articleJob, publish: { ...articleJob.publish, ...d } }],
      'SECRET',
    )
    assert.doesNotMatch(JSON.stringify(r), /SECRET|river|articles|post\.json|main/)
    assert.equal(r.link, '')
  }
  const cfg = { ...config, branch: 'main', base: 'https://cdn.test/blog' }
  const raw = 'https://raw.githubusercontent.com/RIVER/photos/'
  const text = [
    raw + sha + '/images/1.png',
    raw + 'main/images/2.png',
    raw + 'other/images/3.png',
    raw + 'main/private/4.png',
    'https://cdn.test/blog/images/a%20b.jpg?x=2',
    'https://cdn.test/blog/images/%2E%2E/images/no.png',
    'https://cdn.test/blog/images2/x.png',
    'https://cdn.test/blog2/images/no.png',
    'https://cdn.test.example/blog/images/3.png',
  ].join(' ')
  assert.deepEqual(referencedImages(cfg, text), ['images/1.png', 'images/2.png', 'images/a b.jpg'])
})
test('PicMoor writes only IDs and public metadata using a dedicated token', async (t) => {
  const updates = await referenceUpdates(host, [articleJob], 'Post')
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++
    assert.equal(url, 'https://img.test/api/references')
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.headers['X-Auth-Token'], 'upload-only')
    assert.deepEqual(JSON.parse(options.body), { version: 1, updates })
    return Response.json({ ok: true })
  })
  await assert.rejects(writeReferences(host, 'github_pat_secret', updates))
  await assert.rejects(writeReferences({ ...host, references: false }, 'upload-only', updates))
  await writeReferences(host, 'upload-only', updates)
  assert.equal(calls, 1)
})
test('GitHub index uses checked fast-forwards, preserves other articles, skips no-ops and refuses corrupt data', async () => {
  const cfg = { ...config, id: 10, branch: 'main', base: 'https://cdn.test' }
  const checked = { target: cfg, root: 'repos/river/photos', tree: sha, commit: revision }
  const path = '.imgbed/references.v1.json'
  const key = 'a'.repeat(64),
    other = 'c'.repeat(64)
  const update = { key, title: '一', link: '', images: ['images/1.jpg'] }
  const original = { ...update, key: other }
  let index = { version: 1, sources: { [other]: original } },
    patches = 0,
    candidate
  async function api(url, body, method) {
    if (url.includes('/git/trees/'))
      return { truncated: false, tree: [{ path, mode: '100644', sha, size: 100 }] }
    if (url.includes('/git/blobs/'))
      return {
        encoding: 'base64',
        sha,
        content: Buffer.from(JSON.stringify(index)).toString('base64'),
      }
    if (url.endsWith('/git/trees')) {
      assert.equal(body.tree[0].path, path)
      assert.equal(body.base_tree, sha)
      assert.equal(method, 'POST')
      candidate = JSON.parse(body.tree[0].content)
      return { sha }
    }
    if (url.endsWith('/git/commits')) {
      assert.deepEqual(body.parents, [revision])
      return { sha }
    }
    assert.equal(method, 'PATCH')
    assert.equal(url, 'repos/river/photos/git/refs/heads/main')
    assert.equal(body.force, false)
    index = candidate
    patches++
    return { object: { sha } }
  }
  const write = (updates) => githubReferences(api, checked, cfg, updates)
  await write([update])
  assert.deepEqual(index.sources[key].images, update.images)
  await write([update])
  assert.equal(patches, 1)
  await write([{ ...update, images: [] }])
  assert.deepEqual(index.sources, { [other]: original })
  index.version = 2
  await assert.rejects(write([update]))
  await assert.rejects(githubReferences(api, checked, { ...cfg, id: 11 }, [update]))
  assert.equal(patches, 2)
})
