import { assert, onlyKeys, size, safePath } from '../validation.mjs'
import {
  validateRepo,
  validateDestination,
  verifyRepo,
  treeSha,
  validSha,
  githubKey,
  fileEntry,
} from '../publishers/github-shared.mjs'
import { decode64, encode64 } from './vault.mjs'

export const workflowPath = '.github/workflows/onepost-cnblogs.yml'
const catalog = 'onepost/catalog.json'
const articlePath = (slug) => 'onepost/articles/' + slug + '.json'
const outbox = (slug) => 'onepost/outbox/' + slug + '.json'
const receipt = (slug) => 'onepost/receipts/' + slug + '.json'
const limit = 6 * 1024 * 1024
const decode = (data) => new TextDecoder('utf-8', { fatal: true }).decode(decode64(data))
const encode = (data) => encode64(new TextEncoder().encode(data))
const slugOK = (slug) =>
  typeof slug === 'string' && slug.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
const normalized = (s) => s.replace(/\r\n/g, '\n').trim()
export function validateDelivery(d) {
  const { type, id, notify, ...rest } = d
  if (notify !== undefined) {
    assert(
      type === 'hosted' && Array.isArray(notify) && notify.length <= 8,
      '最多通知 8 个订阅站点',
    )
    const ids = new Set([id])
    for (const target of notify) {
      onlyKeys(target, ['repo', 'id'], '订阅站点')
      validateRepo(target.repo)
      assert(
        Number.isSafeInteger(target.id) && target.id > 0 && !ids.has(target.id),
        '通知站点重复或编号异常',
      )
      ids.add(target.id)
    }
  }
  validateDestination(rest)
  assert(
    ['hosted', 'cnblogs'].includes(type) && Number.isSafeInteger(id) && id > 0,
    '请先检查仓库并绑定仓库编号',
  )
  if (type === 'cnblogs') assert(d.visibility === 'private', '博客园交付必须使用独立私有仓库')
}
function validateIndex(index) {
  onlyKeys(index, ['version', 'articles'], '选稿清单')
  assert(index.version === 1 && Array.isArray(index.articles), '无法识别选稿清单')
  const seen = new Set()
  for (const a of index.articles) {
    onlyKeys(a, ['slug', 'title', 'summary', 'tags', 'date', 'sha', 'link'], '选稿条目')
    assert(
      slugOK(a.slug) &&
        !seen.has(a.slug) &&
        validSha(a.sha) &&
        typeof a.title === 'string' &&
        typeof a.summary === 'string' &&
        typeof a.date === 'string' &&
        Array.isArray(a.tags) &&
        a.tags.every((t) => typeof t === 'string'),
      '选稿清单损坏或标识重复',
    )
    seen.add(a.slug)
  }
  return index
}

export function createDelivery(api, user) {
  const root = (d) => 'repos/' + d.repo
  async function verify(d) {
    validateDelivery(d)
    const r = await api(root(d))
    assert(
      verifyRepo(r, d.repo, d.visibility) === d.id &&
        r.default_branch === d.branch &&
        r.fork === false &&
        r.owner?.type === 'User' &&
        Number.isSafeInteger(user.id) &&
        r.owner.id === user.id &&
        r.owner.login === user.login,
      '请使用当前账号拥有的独立仓库及默认分支，核对仓库编号和所有者',
    )
  }
  async function getFile(d, path, optional = false) {
    const r = await api(
      root(d) + '/contents/' + path + '?ref=' + encodeURIComponent(d.branch),
      undefined,
      'GET',
      optional,
    )
    if (!r && optional) return null
    assert(
      r?.type === 'file' &&
        r.path === path &&
        r.encoding === 'base64' &&
        validSha(r.sha) &&
        !r.submodule_git_url &&
        typeof r.content === 'string',
      '交付文件格式不正确',
    )
    return { sha: r.sha, text: decode(r.content) }
  }
  async function subscriber(repo, id) {
    const current = await api('repos/' + validateRepo(repo))
    const actual = verifyRepo(current, repo)
    assert(
      current.owner?.id === user.id &&
        current.owner.login === user.login &&
        current.fork === false &&
        (!id || id === actual),
      '请核对订阅站点仓库编号及所有权',
    )
    return { repo: current.full_name, id: actual }
  }
  async function bindSites(list) {
    assert(list.length <= 8, '最多通知 8 个订阅站点')
    const result = []
    for (const repo of list) result.push(await subscriber(repo))
    return result
  }
  async function notifySites(d) {
    validateDelivery(d)
    if (!d.notify?.length) return ''
    const failed = []
    for (const target of d.notify) {
      try {
        const site = await subscriber(target.repo, target.id)
        await api(
          'repos/' + site.repo + '/dispatches',
          { event_type: 'onepost-content-v1' },
          'POST',
        )
      } catch {
        failed.push(target.repo)
      }
    }
    return failed.length
      ? '部分构建通知失败，可在托管库中重试。未通知 ' + failed.join('、')
      : 'GitHub 已接收 ' + d.notify.length + ' 条构建通知。实际部署以站点为准。'
  }
  async function checkDelivery(d, workflow) {
    await verify(d)
    if (d.type === 'cnblogs') {
      const current = await getFile(d, workflowPath, true)
      assert(
        current && workflow && normalized(current.text) === normalized(workflow),
        '请先在默认分支安装当前版本的博客园工作流，保存后再检查',
      )
    }
  }
  async function snapshot(d) {
    await verify(d)
    assert(d.type === 'hosted', '请选择托管库')
    const branch = await api(root(d) + '/branches/' + encodeURIComponent(d.branch))
    const base = treeSha(branch, d.branch)
    const tree = await api(root(d) + '/git/trees/' + base + '?recursive=1')
    const entry = fileEntry(tree, catalog, limit)
    let index = { version: 1, articles: [] }
    if (entry) {
      const blob = await api(root(d) + '/git/blobs/' + entry.sha)
      assert(blob.sha === entry.sha && blob.encoding === 'base64', '清单版本异常')
      index = validateIndex(JSON.parse(decode(blob.content)))
    }
    const items = new Map(
      tree.tree.filter((f) => f.path.startsWith('onepost/articles/')).map((f) => [f.path, f]),
    )
    assert(
      items.size === index.articles.length &&
        index.articles.every((a) => {
          const f = items.get(articlePath(a.slug))
          return f?.mode === '100644' && f.sha === a.sha
        }),
      '清单与文章版本不一致。请核对仓库中的外部修改。',
    )
    return { index, base, tree, head: branch.commit.sha }
  }
  // Publish the article and its discovery index in a single non-forced ref update.
  async function change(d, base, slug, file) {
    const endpoint = root(d) + '/git/'
    const articles = base.index.articles.filter((a) => a.slug !== slug)
    const path = articlePath(slug)
    let sha = null
    if (file) {
      const { draft, body, version, ...card } = JSON.parse(file.text)
      const blob = await api(
        endpoint + 'blobs',
        { content: encode(file.text), encoding: 'base64' },
        'POST',
      )
      assert(validSha(blob.sha), '文章版本异常')
      sha = blob.sha
      articles.unshift({ ...card, sha })
    }
    const content = JSON.stringify(validateIndex({ version: 1, articles }), null, 2) + '\n'
    assert(size(content) <= limit, '托管清单超过 6 MiB，请拆分托管库')
    const tree = await api(
      endpoint + 'trees',
      {
        base_tree: base.base,
        tree: [
          { path, mode: '100644', type: 'blob', sha },
          { path: catalog, mode: '100644', type: 'blob', content },
        ],
      },
      'POST',
    )
    assert(validSha(tree.sha), '无法创建清单版本')
    const commit = await api(
      endpoint + 'commits',
      {
        message: (file ? 'Publish ' : 'Withdraw ') + slug + ' via OnePost',
        tree: tree.sha,
        parents: [base.head],
      },
      'POST',
    )
    assert(validSha(commit.sha), '无法确认提交')
    await verify(d)
    const ref = await api(
      endpoint + 'refs/heads/' + d.branch.split('/').map(encodeURIComponent).join('/'),
      { sha: commit.sha, force: false },
      'PATCH',
    )
    assert(ref.object?.sha === commit.sha, '分支状态未知，请刷新托管库')
    return { sha, commit: commit.sha, notice: await notifySites(d) }
  }
  async function withdraw(d, slug, sha) {
    assert(slugOK(slug) && validSha(sha), '文章标识无效')
    const state = await snapshot(d)
    assert(fileEntry(state.tree, articlePath(slug))?.sha === sha, '文章已改变，请刷新')
    return change(d, state, slug, null)
  }
  async function readReceipt(d, slug, sha) {
    const result = await getFile(d, receipt(slug), true)
    if (!result) return null
    const r = JSON.parse(result.text)
    assert(
      r.source === sha &&
        ['setup', 'denied', 'unknown', 'pending', 'submitted'].includes(r.status) &&
        ['draft', 'publish'].includes(r.mode) &&
        (r.status !== 'submitted' || (Number.isSafeInteger(r.postId) && r.postId > 0)) &&
        (r.review === undefined || [0, 1, 2].includes(r.review)),
      '回执与请求版本不符，禁止重发',
    )
    return r
  }
  async function dispatch(d, slug, sha, action) {
    await api(
      root(d) + '/dispatches',
      { event_type: 'onepost-cnblogs-v1', client_payload: { slug, sha, action } },
      'POST',
    )
  }
  async function cnSlugs(d) {
    assert(d.type === 'cnblogs', '无效的交付站点')
    await verify(d)
    const branch = await api(root(d) + '/branches/' + encodeURIComponent(d.branch))
    const rev = treeSha(branch, d.branch)
    const data = await api(root(d) + '/git/trees/' + rev + '?recursive=1')
    assert(data.truncated === false && Array.isArray(data.tree), '无法读取完整交付目录')
    return data.tree
      .filter((f) => f.mode === '100644')
      .map((f) => f.path.match(/^onepost\/outbox\/([a-z0-9-]+)\.json$/)?.[1])
      .filter(slugOK)
      .sort()
  }
  async function cnStatus(d, slug, expected, workflow, review = false) {
    assert(d.type === 'cnblogs' && slugOK(slug), '无效的博客园任务')
    if (review) await checkDelivery(d, workflow)
    else await verify(d)
    if (expected && !review) {
      assert(validSha(expected), '无效的交付版本')
      return { slug, sha: expected, receipt: await readReceipt(d, slug, expected) }
    }
    const item = await getFile(d, outbox(slug), true)
    if (!item) {
      assert(!expected && !review, '请求不存在')
      return null
    }
    assert(!expected || item.sha === expected, '请求版本已变，请重新检查')
    const r = await readReceipt(d, slug, item.sha)
    if (review) {
      assert(r?.status === 'submitted' && r.mode === 'publish', '仅可查询已提交的公开博文')
      await dispatch(d, slug, item.sha, 'review')
    }
    return { sha: item.sha, slug, receipt: r }
  }
  async function prepare(file, d, receipts, workflow) {
    validateDelivery(d)
    const doc = JSON.parse(file.text),
      { slug } = doc
    safePath(file.path)
    const cn = d.type === 'cnblogs'
    assert(
      file.format === d.type &&
        slugOK(slug) &&
        doc.draft === false &&
        doc.version === 1 &&
        file.path === (cn ? outbox(slug) : articlePath(slug)),
      '请使用对应的发布格式并取消草稿状态',
    )
    const key = githubKey(d.id, d.branch, file.path)
    async function record(sha, commit) {
      const saved = await receipts.set(key, sha, {
        repo: d.repo,
        branch: d.branch,
        path: file.path,
        commit,
        time: Date.now(),
      })
      return { saved, url: 'https://github.com/' + d.repo + '/commit/' + commit }
    }
    if (!cn) {
      const base = await snapshot(d)
      const entry = fileEntry(base.tree, file.path)
      if (entry) {
        const blob = await api(root(d) + '/git/blobs/' + entry.sha)
        assert(blob.sha === entry.sha && blob.encoding === 'base64', '文章版本异常')
        if (decode(blob.content) === file.text) return { key, commit: null }
        assert(receipts.get(key) === entry.sha, '同名文章并非当前工作区发布或已被修改，已阻止覆盖')
      }
      return {
        key,
        async commit() {
          await verify(d)
          const result = await change(d, base, slug, file)
          return { ...(await record(result.sha, result.commit)), notice: result.notice }
        },
      }
    }
    assert(
      ['draft', 'publish'].includes(doc.mode) && typeof doc.isAigc === 'boolean',
      '请核对博客园发布范围',
    )
    assert(
      doc.date <= new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
      '请等待北京时间到达发文日期',
    )
    await checkDelivery(d, workflow)
    const existing = await getFile(d, file.path, true)
    assert(
      !existing || existing.text === file.text,
      '博客园已有同名交付。为避免重复发文，请在博客园后台编辑原文。',
    )
    let r = null
    if (existing) r = await readReceipt(d, slug, existing.sha)
    else assert(!(await getFile(d, receipt(slug), true)), '已有历史回执，禁止再次创建')
    if (r && !['setup', 'denied'].includes(r.status))
      return { key, commit: null, info: { cn: { slug, sha: existing.sha, receipt: r } } }
    return {
      key,
      async commit() {
        await checkDelivery(d, workflow)
        let sha = existing?.sha,
          info = {}
        if (!sha) {
          const result = await api(root(d) + '/contents/' + file.path, {
            branch: d.branch,
            message: 'Stage CNBlogs request ' + slug,
            content: encode(file.text),
          })
          sha = result.content?.sha
          assert(
            validSha(sha) && result.content?.path === file.path && validSha(result.commit?.sha),
            '无法确认交付文件',
          )
          info = await record(sha, result.commit.sha)
        }
        await dispatch(d, slug, sha, doc.mode)
        return { ...info, cn: { slug, sha, receipt: null } }
      },
    }
  }
  async function readHosted(d, card) {
    assert(slugOK(card.slug) && validSha(card.sha) && d.type === 'hosted', '订阅条目有误')
    await verify(d)
    const blob = await api(root(d) + '/git/blobs/' + card.sha)
    assert(blob.sha === card.sha && blob.encoding === 'base64', '文章读取失败')
    return JSON.parse(decode(blob.content))
  }
  return {
    checkDelivery,
    bindSites,
    notifySites,
    readHosted,
    hosted: async (d) => (await snapshot(d)).index.articles,
    withdraw,
    cnStatus,
    cnSlugs,
    prepareDelivery: prepare,
  }
}
