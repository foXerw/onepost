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
test('imgbed capability check and public URL binding', async (t) => {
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
