import test from 'node:test'
import assert from 'node:assert/strict'
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  existsSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { loadWorkspace, run } from '../src/node.mjs'
import { retarget } from '../src/index.mjs'

const read = (f) => readFileSync(f, 'utf8')
const example = read('article.md')
const input = retarget(example, ['a', 'b'])
const single = retarget(example, ['a'])
const folder = (dir = 'out') => ({ format: { type: 'astro' }, publish: { type: 'folder', dir } })
function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'onepost-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
async function workspace(t, sites) {
  const base = sandbox(t),
    cfg = join(base, 'onepost.json')
  writeFileSync(cfg, JSON.stringify({ version: 1, sites }))
  return loadWorkspace(cfg)
}
const send = (src, w, only) => run(src, w, { mode: 'publish', only })
test('preview is side-effect free, publishing updates tracked files and detects manual edits', async (t) => {
  const w = await workspace(t, { a: folder(), b: folder('other') })
  const { files } = await run(input, w)
  const path = join(w.baseDir, 'out', files[0].path)
  assert.equal(existsSync(path), false)
  const r = await send(input, w)
  assert.deepEqual(
    r.results.map((x) => x.status),
    ['written', 'written'],
  )
  assert.equal(read(path), files[0].text)
  assert.equal((await send(input, w)).results[0].status, 'unchanged')
  assert.equal((await send(input + '\nNew paragraph', w)).results[0].status, 'written')
  writeFileSync(path, 'manual')
  await assert.rejects(send(input, w), /拒绝覆盖/)
  assert.equal(read(path), 'manual')
  await assert.rejects(send(single, w, ['b']), /only/)
})

test('all-site preflight refuses duplicates, unconfigured destinations and private network delivery', async (t) => {
  for (const b of [
    folder(),
    { format: { type: 'hugo' } },
    { format: { type: 'lifefolio' }, publish: { type: 'github' } },
  ]) {
    const w = await workspace(t, { a: folder(), b })
    await assert.rejects(send(input, w))
    assert.equal(existsSync(join(w.baseDir, 'out')), false)
  }
})
test(
  'nested symlinks cannot redirect writes',
  { skip: process.platform === 'win32' },
  async (t) => {
    const w = await workspace(t, { a: folder() })
    const dir = join(w.baseDir, 'out')
    mkdirSync(dir)
    symlinkSync(w.baseDir, join(dir, 'src'))
    await assert.rejects(send(single, w), /符号链接/)
  },
)
test('third-party modules require explicit trust; local and package loading work', async (t) => {
  const cfg = 'examples/plugin/onepost.json'
  const source = read('examples/plugin/article.md')
  await assert.rejects(loadWorkspace(cfg), /trust-plugins/)
  const external = await loadWorkspace(cfg, { trustPlugins: true })
  const r = await run(source, external)
  const json = JSON.parse(r.files[0].text)
  assert.equal(json.channel, 'field-notes')
  assert.equal(json.id, 'morning-walk')
  assert.equal(json.body, undefined)
  const tmp = sandbox(t)
  const pkg = join(tmp, 'node_modules', 'onepost-plugin-river')
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ type: 'module', main: 'index.mjs' }))
  writeFileSync(join(pkg, 'index.mjs'), read('examples/plugin/river.mjs'))
  const tempCfg = join(tmp, 'cfg.json')
  writeFileSync(tempCfg, JSON.stringify({ ...external.config, plugins: ['onepost-plugin-river'] }))
  const w = await loadWorkspace(tempCfg, { trustPlugins: true })
  assert.deepEqual((await run(source, w)).files, r.files)
})
test('external publisher preflights GET, sends only rendered data and uses conditional writes', async (t) => {
  const base = await loadWorkspace('examples/plugin/onepost.json', { trustPlugins: true })
  const config = structuredClone(base.config)
  config.sites.river.publish = {
    type: 'river-api',
    endpoint: 'https://example.invalid/cards',
    tokenEnv: 'ONEPOST_TEST_KEY',
  }
  const w = { ...base, config }
  const source = read('examples/plugin/article.md')
  const calls = []
  let previous = ''
  process.env.ONEPOST_TEST_KEY = 'test-only'
  t.after(() => {
    delete process.env.ONEPOST_TEST_KEY
  })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(init.method)
    assert.equal(url.href, 'https://example.invalid/cards/morning-walk')
    if (init.method === 'GET')
      return previous
        ? new Response(previous, { headers: { etag: '"v1"' } })
        : new Response(null, { status: 404 })
    assert.equal(init.headers[previous ? 'If-Match' : 'If-None-Match'], previous ? '"v1"' : '*')
    assert.ok(!init.body.includes('test-only'))
    previous = init.body
    return new Response(null, { status: 200 })
  })
  await run(source, w)
  assert.deepEqual(calls, [])
  for (const [src, status] of [
    [source, 'written'],
    [source, 'unchanged'],
    [source.replace('三公里', '四公里'), 'written'],
  ]) {
    assert.equal((await send(src, w)).results[0].status, status)
  }
  assert.deepEqual(calls, ['GET', 'PUT', 'GET', 'GET', 'PUT'])
})
test('partial failure does not prevent an independent retry', async (t) => {
  const w = await workspace(t, {
    a: folder(),
    b: { format: { type: 'json' }, publish: { type: 'demo' } },
  })
  let online = false
  w.registry.use({
    apiVersion: 1,
    publishers: {
      demo: () => ({
        key: 'demo',
        commit() {
          if (!online) throw Error('offline')
          return 'ok'
        },
      }),
    },
  })
  assert.deepEqual(
    (await send(input, w)).results.map((r) => r.status),
    ['written', 'failed'],
  )
  online = true
  assert.deepEqual(
    (await send(input, w)).results.map((r) => r.status),
    ['unchanged', 'written'],
  )
})

test(
  'GitHub uses configured owner, visibility, branch and previous SHA via a fake CLI',
  { skip: process.platform === 'win32' },
  async (t) => {
    const base = sandbox(t),
      state = join(base, 'state.json')
    const config = {
      version: 1,
      sites: {
        a: {
          format: { type: 'hugo' },
          publish: {
            type: 'github',
            repo: 'writer/journal',
            visibility: 'private',
            branch: 'content',
          },
        },
      },
    }
    writeFileSync(join(base, 'onepost.json'), JSON.stringify(config))
    writeFileSync(join(base, 'post.md'), single)
    // PATH exposes only the fixture, never a live gh executable or any credentials.
    writeFileSync(
      join(base, 'gh'),
      '#!' +
        process.execPath +
        '\n' +
        `
 const fs=require('node:fs')
 const args=process.argv.slice(2)
 const prefix='repos/writer/journal'
 const file='content/posts/morning-walk.md'
 const sha='a'.repeat(40)
 const data=fs.existsSync('state.json')?JSON.parse(fs.readFileSync('state.json')):null
 const send=v=>console.log(JSON.stringify(v))
 if(!args[3].startsWith(prefix))throw Error()
 const suffix=args[3].slice(prefix.length)
 if(!suffix)send({id:1,full_name:'writer/journal',visibility:'private',permissions:{push:true}})
 else if(suffix==='/branches/content')send({name:'content',commit:{sha,commit:{tree:{sha}}}})
 else if(suffix==='/git/trees/'+sha+'?recursive=1')send({truncated:false,tree:data?[{path:file,mode:'100644',size:500,sha}]:[]})
 else if(suffix==='/contents/'+file+'?ref=content')send({...data,sha,encoding:'base64',type:'file'})
 else if(suffix==='/contents/'+file&&args.includes('PUT')){
  const body=JSON.parse(fs.readFileSync(0,'utf8'))
  if(body.branch!=='content'||body.sha!==(data?sha:undefined))throw Error()
  fs.writeFileSync('state.json',JSON.stringify(body))
  send({commit:{sha}})
 }else throw Error()
 `,
      { mode: 0o700 },
    )
    const publish = () =>
      execFileSync(
        process.execPath,
        [resolve('src/cli.mjs'), 'post.md', '--publish', '--config', 'onepost.json'],
        {
          env: { PATH: base },
          cwd: base,
          encoding: 'utf8',
          stdio: 'pipe',
        },
      )
    assert.match(publish(), /written/)
    assert.match(publish(), /unchanged/)
    writeFileSync(join(base, 'post.md'), single + '\nHello')
    assert.match(publish(), /written/)
    assert.match(Buffer.from(JSON.parse(read(state)).content, 'base64').toString(), /Hello/)
  },
)
