import { githubReferences } from './references.mjs'
import { githubImages } from './image-hosts.mjs'
import { createDelivery } from './delivery.mjs'
import { privateRepo } from './private-repo.mjs'
import { encode64 } from './vault.mjs'
import { assert } from '../validation.mjs'
import {
  validateDestination,
  validateRepo,
  verifyRepo,
  treeSha,
  fileEntry,
  githubKey,
  validSha,
} from '../publishers/github-shared.mjs'

const problems = {
  401: '令牌无效或已过期，请重新连接 GitHub',
  403: '请求被拒绝，请检查令牌的 Contents 读写权限、组织策略或请求限额',
  404: '找不到仓库或分支，请检查名称、初始化状态及令牌授权范围',
  409: '远程版本已变化或分支受保护，请核对后重试',
  422: '提交被拒绝，检查同名文件、路径和分支保护规则',
  429: '请求过于频繁，请稍后再试',
}

// The credential never becomes a field on the session, configuration or a receipt.
export async function connect(token) {
  const shared = globalThis.SuiteAuth?.valid(token)
  assert(
    shared || /^github_pat_[a-zA-Z0-9_]{20,250}$/.test(token),
    '请使用以 github_pat_ 开头的细粒度令牌',
  )
  async function request(path, body, method, optional) {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 30000)
    try {
      const result = shared
        ? await token.request('/' + path, method || (body ? 'PUT' : 'GET'), body, abort.signal)
        : await fetch('https://api.github.com/' + path, {
            method: method || (body ? 'PUT' : 'GET'),
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            signal: abort.signal,
            headers: {
              Accept: 'application/vnd.github+json',
              Authorization: 'Bearer ' + token,
              ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
          })
      if (shared && [401, 403].includes(result.status))
        return {
          error:
            result.status === 401
              ? '共享登录已失效，请重新连接'
              : '请到账号中心检查此仓库的 OnePost 授权和 GitHub App 权限',
        }
      if (result.status === 404 && optional) return { data: null }
      if (!result.ok)
        return { error: problems[result.status] || 'GitHub 请求失败（' + result.status + '）' }
      return { data: result.status === 204 ? null : await result.json() }
    } catch {
      throw Error(
        body ? '提交结果未知，请核对 GitHub 后重试' : '无法连接 GitHub，请检查网络或稍后重试',
      )
    } finally {
      clearTimeout(timer)
    }
  }
  async function api(path, body, method, optional) {
    const { data, error } = await request(path, body, method, optional)
    if (error) throw Error(error)
    return data
  }
  const user = await api('user')
  const { login } = user
  assert(typeof login === 'string' && login.trim(), '无法确认 GitHub 账号')

  async function inspect(repo, visibility) {
    const r = await api('repos/' + validateRepo(repo))
    const id = verifyRepo(r, repo, visibility)
    return { id, repo: r.full_name, visibility: r.visibility, branch: r.default_branch }
  }

  const images = githubImages(api, inspect, login)
  const delivery = createDelivery(api, user)
  async function prepare({ file, publish, workflow }, receipts) {
    assert(!file.private, '私人草稿只允许本地保存')
    const { type, ...options } = publish || {}
    if (['hosted', 'cnblogs'].includes(type))
      return delivery.prepareDelivery(file, publish, receipts, workflow)
    assert(
      !/^onepost\/(?:catalog\.json|articles\/|outbox\/|receipts\/)/i.test(file.path),
      'onepost 交付路径已保留，请使用托管库或博客园发布方式',
    )
    assert(type === 'github', '请先为站点配置 GitHub')
    validateDestination(options)
    const { repo, branch, visibility } = options
    const { id } = await inspect(repo, visibility)
    const root = 'repos/' + repo
    const ref = encodeURIComponent(branch)
    const sha = treeSha(await api(root + '/branches/' + ref), branch)
    const entry = fileEntry(await api(root + '/git/trees/' + sha + '?recursive=1'), file.path)
    const key = githubKey(id, branch, file.path)
    const before = receipts.get(key)
    const endpoint = root + '/contents/' + file.path.split('/').map(encodeURIComponent).join('/')
    const content = encode64(new TextEncoder().encode(file.text))
    if (entry) {
      const remote = await api(endpoint + '?ref=' + ref)
      assert(
        remote.type === 'file' &&
          remote.sha === entry.sha &&
          remote.encoding === 'base64' &&
          !remote.submodule_git_url &&
          typeof remote.content === 'string',
        '远程文件已改变',
      )
      if (remote.content.replace(/\s/g, '') === content) return { key, commit: null }
      assert(
        before === entry.sha,
        '同名文件未经本机发布或已被修改，已阻止覆盖。请核对文件或更换路径',
      )
    } else {
      assert(!before, '先前发布的文件已被删除，请核对后更换路径')
    }
    return {
      key,
      async commit() {
        assert((await inspect(repo, visibility)).id === id, '目标仓库已更换，停止提交')
        const result = await api(endpoint, {
          branch,
          message: 'Publish ' + file.path + ' via OnePost',
          content,
          ...(entry ? { sha: entry.sha } : {}),
        })
        assert(
          validSha(result.commit?.sha) &&
            validSha(result.content?.sha) &&
            result.content?.path === file.path,
          '提交结果待确认，请检查 GitHub',
        )
        const saved = await receipts.set(key, result.content.sha, {
          repo,
          branch,
          path: file.path,
          commit: result.commit.sha,
          time: Date.now(),
        })
        return { url: 'https://github.com/' + repo + '/commit/' + result.commit.sha, saved }
      },
    }
  }
  return {
    login,
    shared: shared || undefined,
    inspect,
    checkImageHost: images.check,
    uploadImage: images.upload,
    trackReferences: async (config, updates) =>
      githubReferences(api, await images.inspectImages(config), config, updates),
    ...delivery,
    prepare,
    workspace: (repo, expected) => privateRepo(api, user, repo, expected),
  }
}

// Preflight the entire selection, then serialize writes (GitHub Contents API).
// A retry can pass just the original failed jobs without touching completed sites.
export async function preflightBatch(session, jobs, receipts, notify) {
  const pending = []
  const keys = new Set()
  let blocked = false
  for (const job of jobs) {
    notify(job, 'checking')
    try {
      const task = await session.prepare(job, receipts)
      assert(!keys.has(task.key), '本次有两个站点指向同一文件，请更换仓库或路径')
      keys.add(task.key)
      pending.push({ job, task })
      notify(job, 'ready')
    } catch (e) {
      blocked = true
      notify(job, 'blocked', { error: e.message })
    }
  }
  if (blocked) {
    for (const { job } of pending) notify(job, 'paused')
    return null
  }
  return pending
}
export async function publishBatch(session, jobs, receipts, notify) {
  // Even if a caller skips the review UI, never commit a draft image marker.
  for (const job of jobs)
    assert(!/onepost\.invalid\/assets\//i.test(job.file.text), '图片链接尚未替换')
  const pending = await preflightBatch(session, jobs, receipts, notify)
  if (!pending) return
  for (const { job, task } of pending) {
    if (!task.commit) notify(job, 'unchanged', task.info)
    else {
      notify(job, 'writing')
      try {
        notify(job, 'written', await task.commit())
      } catch (e) {
        notify(job, 'failed', { error: e.message })
      }
    }
  }
}
