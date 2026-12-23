import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  derive,
  seal,
  unseal,
  mergeData,
  validateData,
  draftID,
  decode64,
  encode64,
} from '../src/web/vault.mjs'
import { connect } from '../src/web/github.mjs'
import { pair, reconcile, checkWorkspace } from '../src/web/sync.mjs'
import { validateConfig } from '../src/index.mjs'
const pass = randomBytes(22).toString('hex')
const token = 'github_pat_' + randomBytes(32).toString('hex')
const sha = 'f'.repeat(40)
const id = draftID()
const data = () => ({
  version: 1,
  sites: { journal: { format: { type: 'hugo' } } },
  drafts: { [id]: { source: '未完成的手记 🌿', modified: 1200 } },
  receipts: {},
  history: {},
})
const login = { id: 8, login: 'river', type: 'User' }
const name = 'river/archive'
const repo = () => ({
  id: 17,
  visibility: 'private',
  private: true,
  fork: false,
  full_name: name,
  owner: { ...login },
  default_branch: 'main',
  permissions: { push: true },
})
const editor = { initial: data, checkConfig: validateConfig, hasOriginal: () => false }

function mock(t) {
  const state = { repo: repo(), puts: [], file: null, change: false }
  t.mock.method(globalThis, 'fetch', async (url, { headers, body, method }) => {
    const path = new URL(url).pathname
    if (headers.Authorization !== 'Bearer ' + token) throw Error()
    if (path === '/user') return Response.json(login)
    if (path === '/repos/' + name) return Response.json(state.repo)
    if (path.endsWith('/branches/main'))
      return Response.json({ name: 'main', commit: { sha, commit: { tree: { sha } } } })
    const f = state.file
    if (path.endsWith('/git/trees/' + sha))
      return Response.json({
        truncated: false,
        tree: f
          ? [
              {
                path: 'onepost.v1.json',
                mode: '100644',
                sha: f.sha,
                size: decode64(f.content).length,
              },
            ]
          : [],
      })
    if (f && path.endsWith('/git/blobs/' + f.sha))
      return Response.json({ ...f, encoding: 'base64' })
    if (path.endsWith('/contents/onepost.v1.json') && method === 'PUT') {
      const payload = JSON.parse(body)
      if (state.change || payload.sha !== f?.sha) return Response.json({}, { status: 409 })
      state.puts.push(payload)
      state.file = {
        path: 'onepost.v1.json',
        sha: state.puts.length.toString(16).padStart(40, '0'),
        content: payload.content,
      }
      return Response.json({ content: state.file, commit: { sha } })
    }
    return Response.json({}, { status: 404 })
  })
  return state
}

test('device and workspace encryption use fresh IVs and bind file purpose to the repository', async () => {
  const k = await derive(pass)
  const box = await seal(k, 'device', { token })
  assert.ok(!JSON.stringify(box).includes(token))
  assert.notEqual((await seal(k, 'device', { token })).iv, box.iv)
  assert.ok((await unseal(await derive(pass, box.salt), 'device', box)).token === token)
  await assert.rejects(unseal(k, 'workspace/8/17', box), /口令/)
  const bytes = decode64(box.ciphertext)
  bytes[0] ^= 1
  await assert.rejects(unseal(k, 'device', { ...box, ciphertext: encode64(bytes) }), /口令/)
  await assert.rejects(derive('short'), /12/)
  await assert.rejects(derive(token), /独立口令/)
})

test('only an initialized, writable, personally owned, non-fork private repository is eligible', async (t) => {
  const state = mock(t),
    session = await connect(token)
  for (const patch of [
    { visibility: 'public', private: false },
    { private: false },
    { fork: true },
    { owner: { ...login, id: 99 } },
    { owner: { ...login, type: 'Organization' } },
    { archived: true },
    { permissions: { push: false } },
    { full_name: 'river/other' },
  ]) {
    state.repo = { ...repo(), ...patch }
    await assert.rejects(session.workspace(name))
  }
  state.repo = repo()
  assert.equal(await pair(session, name, pass, editor, () => false), undefined)
  assert.equal(state.puts.length, 0)
  const remote = await session.workspace(name)
  state.repo.private = false
  await assert.rejects(
    remote.write(await seal(await derive(pass), 'workspace/8/17', data())),
    /私有仓库/,
  )
  assert.equal(state.puts.length, 0)
})

test('pair, no-op, SHA update, wrong passphrase, interrupted write and moved or deleted workspace', async (t) => {
  const state = mock(t),
    session = await connect(token)
  const { workspace: w, key } = await pair(session, name, pass, editor, () => true)
  assert.equal(state.puts.length, 1)
  assert.equal(state.puts[0].sha, undefined)
  const raw = Buffer.from(state.file.content, 'base64').toString()
  for (const secret of [token, pass, '手记', 'journal']) assert.ok(!raw.includes(secret))
  const next = await pair(session, name, pass, editor, () => true)
  assert.deepEqual(next.workspace.data, w.data)
  await assert.rejects(
    pair(session, name, pass + 'bad', editor, () => true),
    /口令/,
  )
  const sync = () => reconcile(session, w, key, validateConfig, () => true)
  assert.equal((await sync()).sha, w.sha)
  assert.equal(state.puts.length, 1)
  w.data.drafts[id].source = '另一版'
  await assert.rejects(
    reconcile(session, w, key, validateConfig, () => false),
    /正在编辑/,
  )
  state.change = true
  await assert.rejects(sync(), /版本/)
  state.change = false
  const updated = await sync()
  assert.equal(state.puts[1].sha, w.sha)
  assert.notEqual(updated.sha, w.sha)
  const pulled = await reconcile(session, next.workspace, next.key, validateConfig, () => true)
  assert.equal(pulled.data.drafts[id].source, '另一版')
  state.repo.id++
  await assert.rejects(sync(), /身份/)
  state.repo = repo()
  state.repo.default_branch = 'other'
  await assert.rejects(sync(), /分支/)
  state.repo = repo()
  state.file = null
  await assert.rejects(sync(), /移除/)
  assert.equal(state.puts.length, 2)
})

test('merge independent drafts, sites and receipts, preserve conflicting manuscripts and block ambiguous destinations', () => {
  const base = data(),
    local = data(),
    remote = data()
  const other = draftID()
  local.drafts[other] = { source: '未写完的 YAML\n---', modified: 1000 }
  remote.sites.journal.format.type = 'astro'
  remote.receipts['github:17:main:posts/a.md'] = sha
  local.drafts[id].source = '本地'
  remote.drafts[id].source = '云端'
  const { data: out, copies } = mergeData(base, local, remote)
  validateData(out, validateConfig)
  assert.equal(out.drafts[id].source, '云端')
  assert.equal(out.drafts[copies.get(id)].source, '本地')
  assert.equal(out.drafts[copies.get(id)].conflict, true)
  assert.equal(out.drafts[other].source, local.drafts[other].source)
  assert.deepEqual(out.receipts, remote.receipts)
  assert.equal(out.sites.journal.format.type, 'astro')
  local.sites.journal.format.type = 'json'
  assert.throws(() => mergeData(base, local, remote), /站点配置/)
  local.sites = base.sites
  local.receipts['github:17:main:posts/a.md'] = 'a'.repeat(40)
  assert.throws(() => mergeData(base, local, remote), /发布记录/)
})

test('malformed receipts, accidental credential text and a shared blog/data destination stay out of sync', () => {
  const bad = data()
  bad.receipts['github:5:main:../path'] = sha
  assert.throws(() => validateData(bad, validateConfig), /路径/)
  const identity = data()
  identity.drafts[id].source = token
  assert.throws(() => validateData(identity, validateConfig), /令牌/)
  const shared = data()
  shared.sites.journal.publish = {
    type: 'github',
    repo: name,
    visibility: 'private',
    branch: 'main',
  }
  assert.throws(() => checkWorkspace(shared, { repo: name }, validateConfig), /分开/)
})

test('photo ciphertext is scoped to one repository, reference and random ID', async () => {
  const { syncDraftImages, fetchDraftImage } = await import('../src/web/draft-images.mjs')
  const { fingerprint, placeholder } = await import('../src/web/image-hosts.mjs')
  const key = await derive(pass)
  const bytes = new TextEncoder().encode('synthetic-private-image-content')
  const ref = placeholder + (await fingerprint(bytes)) + '.png'
  const w = data()
  w.drafts[id].source = '![one](' + ref + ') ![two](' + ref + ')'
  let uploads = 0,
    cipher
  const remote = {
    link: { ownerId: 1, id: 17 },
    async writeImage(name, payload) {
      uploads++
      assert.notEqual(name, ref)
      assert.ok(!Buffer.from(payload).includes(bytes))
      assert.equal(payload.length, bytes.length + 28)
      cipher = payload
      return sha
    },
    async readImage() {
      return cipher
    },
  }
  const sync = async (s, local = () => bytes, valid = () => true) =>
    syncDraftImages(remote, key, s, local, valid)
  await assert.rejects(
    sync(w, () => null),
    /缺少/,
  )
  await assert.rejects(
    sync(w, () => new Uint8Array([1])),
    /不符/,
  )
  await assert.rejects(
    sync(
      w,
      () => bytes,
      () => false,
    ),
    /正在编辑/,
  )
  assert.equal(uploads, 0)
  const retry = structuredClone(w)
  await sync(w)
  await sync(retry)
  assert.deepEqual(w.assets, retry.assets)
  assert.equal(uploads, 1)
  validateData(w, validateConfig)
  const entry = w.assets[ref]
  const fetch = (r = ref, e = entry) => fetchDraftImage(remote, key, r, e)
  assert.deepEqual(await fetch(), bytes)
  await assert.rejects(fetch(ref.replace('png', 'jpg')), /校验/)
  await assert.rejects(fetch(ref, { ...entry, id: draftID() }), /校验/)
  remote.link.id++
  await assert.rejects(fetch(), /校验/)
  remote.link.id--
  cipher[18] ^= 1
  await assert.rejects(fetch(), /校验/)
  const invalid = structuredClone(w)
  invalid.assets[ref].sha = '../file'
  assert.throws(() => validateData(invalid, validateConfig), /索引/)
  const original = data()
  const cloud = data()
  cloud.drafts[id].source = 'conflict'
  const merged = mergeData(original, w, cloud).data
  await sync(merged, () => null)
  assert.ok(merged.assets[ref])
  assert.equal(uploads, 1)
  for (const d of Object.values(merged.drafts)) d.source = 'no local image'
  await sync(merged)
  assert.equal(merged.assets, undefined)
})

test('private image writes enforce a pinned private repository even after initial verification', async (t) => {
  const state = mock(t)
  const session = await connect(token)
  const remote = await session.workspace(name)
  await assert.rejects(remote.writeImage('../bad', new Uint8Array(48)), /标识/)
  state.repo.private = false
  await assert.rejects(remote.writeImage(draftID(), new Uint8Array(48)), /私有仓库/)
  assert.equal(state.puts.length, 0)
})
