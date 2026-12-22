import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { connect, publishBatch } from '../src/web/github.mjs'
import { fileEntry } from '../src/publishers/github-shared.mjs'

const secret = 'github_pat_' + randomBytes(32).toString('hex')
const sha = 'b'.repeat(40)
const file = { path: 'notes/测试.md', text: '你好，世界！' }
const publish = { type: 'github', repo: 'author/blog', branch: 'posts/new', visibility: 'private' }

function mock(t) {
  const requests = []
  const repo = {
    id: 5,
    full_name: 'author/blog',
    visibility: 'private',
    permissions: { push: true },
  }
  const tree = { tree: [], truncated: false }
  let remote = null
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    const path = new URL(url).pathname
    if (path === '/user') return Response.json({ login: 'author' })
    if (path === '/repos/author/blog') return Response.json(repo)
    if (path.endsWith('/branches/posts%2Fnew'))
      return Response.json({ name: publish.branch, commit: { sha, commit: { tree: { sha } } } })
    if (path.endsWith('/trees/' + sha)) return Response.json(tree)
    if (decodeURIComponent(path).endsWith('/contents/' + file.path)) {
      if (options.method === 'GET') return Response.json(remote)
      const data = JSON.parse(options.body)
      if (data.sha !== remote?.sha) return Response.json({}, { status: 409 })
      const next = remote ? 'c'.repeat(40) : sha
      tree.tree = [{ path: file.path, mode: '100644', sha: next, size: 21 }]
      remote = {
        path: file.path,
        type: 'file',
        encoding: 'base64',
        content: data.content,
        sha: next,
      }
      return Response.json({ commit: { sha }, content: remote })
    }
    return Response.json({}, { status: 404 })
  })
  return { requests, repo, tree, writes: () => requests.filter((r) => r.options.method === 'PUT') }
}

test('browser session restricts credentials, redacts errors and blocks private drafts before network', async (t) => {
  const { requests } = mock(t)
  await assert.rejects(connect('invalid'), /细粒度/)
  assert.equal(requests.length, 0)
  const session = await connect(secret)
  assert.equal(JSON.stringify(session), '{"login":"author"}')
  await assert.rejects(session.inspect('https://example.invalid/x'), /owner/)
  await assert.rejects(
    session.prepare({ file: { ...file, private: true }, publish }, new Map()),
    /私人草稿/,
  )
  assert.equal(requests.length, 1)
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: secret }, { status: 401 }),
  )
  await assert.rejects(
    connect(secret),
    (e) => e.message.includes('过期') && !e.message.includes(secret),
  )
})

test('browser GitHub commits use UTF-8, a pinned endpoint, stored versions and conditional updates', async (t) => {
  const { requests, writes, tree } = mock(t)
  const session = await connect(secret)
  const saved = new Map()
  const prepare = (text = file.text, receipts = saved) =>
    session.prepare({ file: { ...file, text }, publish }, receipts)
  const link = await (await prepare()).commit()
  assert.equal(link.url, 'https://github.com/author/blog/commit/' + sha)
  assert.equal((await prepare()).commit, null)
  const unmanaged = new Map()
  assert.equal((await prepare(file.text, unmanaged)).commit, null)
  assert.equal(unmanaged.size, 0)
  await assert.rejects(prepare('edit', unmanaged), /阻止覆盖/)
  await (await prepare('edit')).commit()
  assert.equal(writes().length, 2)
  const [first, update] = writes().map((r) => JSON.parse(r.options.body))
  assert.equal(Buffer.from(first.content, 'base64').toString(), file.text)
  assert.equal(first.branch, publish.branch)
  assert.equal(first.sha, undefined)
  assert.equal(update.sha, sha)
  for (const { url, options } of requests) {
    assert.equal(new URL(url).origin, 'https://api.github.com')
    assert.ok(!url.includes(secret) && !options.body?.includes(secret))
    assert.ok(options.headers.Authorization === 'Bearer ' + secret)
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
  }
  tree.tree = []
  await assert.rejects(prepare(), /已被删除/)
})

test('browser preflight cancels duplicate targets and refuses repository replacement at commit time', async (t) => {
  const { repo, writes } = mock(t)
  const session = await connect(secret)
  const jobs = [
    { file, publish },
    { file, publish },
  ]
  const states = new Map()
  await publishBatch(session, jobs, new Map(), (job, state) => states.set(job, state))
  assert.deepEqual([...states.values()], ['paused', 'blocked'])
  assert.equal(writes().length, 0)
  const ready = await session.prepare(jobs[0], new Map())
  repo.id++
  await assert.rejects(ready.commit(), /已更换/)
  assert.equal(writes().length, 0)
})

test('incomplete trees, unsafe files, path collisions and symlink parents block writes', () => {
  const entry = { path: file.path, sha, mode: '100644', size: 30 }
  assert.throws(() => fileEntry({ tree: [], truncated: true }, file.path), /完整/)
  for (const x of [
    { mode: '120000' },
    { path: 'notes', mode: '120000' },
    { size: 1200000 },
    { path: 'NOTES/测试.md' },
  ]) {
    assert.throws(() => fileEntry({ tree: [{ ...entry, ...x }], truncated: false }, file.path))
  }
})
