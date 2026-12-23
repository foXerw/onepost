import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fixture, owner, cn, host, template } from './delivery-fixture.mjs'
import { createDelivery, workflowPath, validateDelivery } from '../src/web/delivery.mjs'
import { checkWorkspace } from '../src/web/sync.mjs'
import { validateConfig, parseArticle, plan } from '../src/index.mjs'
import { renderFeed, matches } from '../src/integrations/feed.mjs'
const article = parseArticle(
  '---\nslug: plans\ntitle: 想法\nsummary: 一次实验\ndate: 2025-01-01\ntags: [个人]\nmeta: {isAigc: true, notes: HIDDEN}\ntargets: [library,delivery]\ndraft: false\n---\n\n我的内容',
)
const cfg = {
  version: 1,
  sites: {
    library: { format: { type: 'hosted' }, publish: host },
    delivery: { format: { type: 'cnblogs', mode: 'draft', isAigc: false }, publish: cn },
  },
}
const [file, request] = plan(article, cfg)
test('public output allowlist, article AI override, private workspace containment and defaults', () => {
  for (const f of [file, request]) assert.doesNotMatch(f.text, /HIDDEN|notes|targets|river\//)
  assert.equal(JSON.parse(request.text).isAigc, true)
  assert.equal(JSON.parse(request.text).mode, 'draft')
  assert.throws(() => validateDelivery({ ...cn, visibility: 'public' }), /私有/)
  for (const d of [host, cn])
    assert.throws(
      () => checkWorkspace({ ...cfg, drafts: {}, history: {}, receipts: {} }, d, validateConfig),
      /分开/,
    )
})
test('one fast-forward per article and catalog, protected edits, withdrawals and stale list refusal', async () => {
  const f = fixture(),
    api = createDelivery(f.route, owner),
    log = new Map()
  const submit = async (file) => (await api.prepareDelivery(file, host, log)).commit()
  await submit(file)
  assert.equal(f.writes.filter((w) => w.method === 'PATCH').length, 1)
  const [card] = await api.hosted(host)
  assert.equal(card.sha, f.records.get(file.path))
  assert.equal((await api.prepareDelivery(file, host, log)).commit, null)
  const edit = plan({ ...article, title: '新标题' }, cfg)[0]
  await assert.rejects(api.prepareDelivery(edit, host, new Map()), /阻止/)
  await submit(edit)
  await assert.rejects(api.withdraw(host, card.slug, card.sha), /改变/)
  const [next] = await api.hosted(host)
  assert.equal(next.title, '新标题')
  const data = await api.readHosted(host, next)
  assert(matches(next, { kind: 'tags', tags: ['个人'] }))
  assert(!matches(next, { kind: 'manual', slugs: [] }))
  assert.doesNotMatch(renderFeed(data, next, { format: 'blog', body: 'summary' }).text, /我的内容/)
  await api.withdraw(host, next.slug, next.sha)
  assert.deepEqual(await api.hosted(host), [])
  assert(!f.records.has(file.path))
  f.set(file.path, 'outside change')
  await assert.rejects(api.hosted(host), /不一致/)
})
test('CNBlogs validates workflow, ownership, immutable draft SHA and dispatch payloads; receipt blocks duplicates', async () => {
  const f = fixture(),
    api = createDelivery(f.route, owner),
    log = new Map()
  const pre = () => api.prepareDelivery(request, cn, log, template)
  f.records.delete(workflowPath)
  await assert.rejects(pre(), /工作流/)
  f.set(workflowPath, template + '\n# changed')
  await assert.rejects(pre(), /工作流/)
  f.set(workflowPath, template)
  f.repos.delivery.fork = true
  await assert.rejects(pre(), /独立仓库/)
  f.repos.delivery.fork = false
  const todo = await pre()
  assert.equal(f.writes.length, 0)
  const { cn: state } = await todo.commit()
  assert.deepEqual(f.dispatches, [{ action: 'draft', sha: state.sha, slug: 'plans' }])
  const store = (info) =>
    f.set(
      'onepost/receipts/plans.json',
      JSON.stringify({ mode: 'draft', source: state.sha, ...info }),
    )
  store({ status: 'pending' })
  assert.equal((await pre()).commit, null)
  store({ status: 'submitted', postId: 17 })
  assert.equal((await pre()).info.cn.receipt.postId, 17)
  await assert.rejects(api.cnStatus(cn, 'plans', null, template, true), /公开/)
  await assert.rejects(
    api.prepareDelivery(
      { ...request, text: request.text.replace('想法', '变化') },
      cn,
      log,
      template,
    ),
    /同名/,
  )
  store({ status: 'submitted', source: 'f'.repeat(40), postId: 17 })
  await assert.rejects(pre(), /回执/)
  assert.equal(f.dispatches.length, 1)
})
test('subscription script builds from a real Git snapshot and refuses to clobber manual changes', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'onepost-'))
  t.after(() => rmSync(repo, { force: true, recursive: true }))
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
  git('init', '-q')
  const f = fixture(),
    api = createDelivery(f.route, owner)
  await (await api.prepareDelivery(file, host, new Map())).commit()
  mkdirSync(join(repo, 'onepost/articles'), { recursive: true })
  const record = () => {
    for (const path of [file.path, 'onepost/catalog.json'])
      writeFileSync(join(repo, path), f.text(path))
    git('add', 'onepost')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'publish')
  }
  record()
  const output = join(repo, 'feed')
  const opts = { repo: host.repo, branch: 'main', kind: 'all', body: 'full', format: 'blog' }
  const module = pathToFileURL(join(process.cwd(), 'src/integrations/subscribe.mjs')).href
  const build = () =>
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        'globalThis.ONEPOST_SUBSCRIPTION=' +
          JSON.stringify(opts) +
          ';await import(' +
          JSON.stringify(module) +
          ')',
      ],
      { env: { ...process.env, ONEPOST_SOURCE: repo, ONEPOST_OUTPUT: output }, stdio: 'pipe' },
    )
  build()
  const path = join(output, 'plans.md')
  assert.match(readFileSync(path, 'utf8'), /excerpt.*一次实验/)
  opts.kind = 'tags'
  opts.tags = ['其他']
  build()
  assert(!existsSync(path))
  opts.kind = 'all'
  build()
  writeFileSync(path, 'manual')
  assert.throws(build)
  assert.equal(readFileSync(path, 'utf8'), 'manual')
})
test('hosted subscribers get content-free build events, while a changed site ID cannot receive the trigger', async () => {
  const f = fixture()
  f.repos.blog = { ...f.repos.library, id: 12, full_name: 'river/blog' }
  const events = []
  const api = createDelivery(async (path, body, ...rest) => {
    if (path === 'repos/river/blog/dispatches') {
      events.push(body)
      return null
    }
    return f.route(path, body, ...rest)
  }, owner)
  const delivery = { ...host, notify: await api.bindSites(['river/blog']) }
  const result = await (await api.prepareDelivery(file, delivery, new Map())).commit()
  assert.match(result.notice, /接收/)
  assert.deepEqual(events, [{ event_type: 'onepost-content-v1' }])
  f.repos.blog.id = 222
  assert.match(await api.notifySites(delivery), /失败/)
  assert.equal(events.length, 1)
})

test('CNBlogs dispatch workflow contract with synthetic GitHub and CNBlogs APIs', (t) => {
  const { status, stdout, stderr, error } = spawnSync('python3', ['test/cnblogs_workflow.py'], {
    encoding: 'utf8',
  })
  if (error?.code === 'ENOENT' && !process.env.CI)
    return t.skip('Python 3 required for workflow tests')
  assert.equal(status, 0, stdout + stderr)
})
