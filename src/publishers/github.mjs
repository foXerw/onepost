import { execFileSync } from 'node:child_process'
import { assert, onlyKeys } from '../validation.mjs'
import { tracked } from './receipt.mjs'

function gh(endpoint, payload) {
  try {
    const args = ['api', '--hostname', 'github.com', endpoint]
    if (payload) args.push('--method', 'PUT', '--input', '-')
    return JSON.parse(
      execFileSync('gh', args, {
        encoding: 'utf8',
        input: payload ? JSON.stringify(payload) : undefined,
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: 16000000,
        timeout: 45000,
        windowsHide: true,
      }),
    )
  } catch (e) {
    throw Error(
      e.code === 'ENOENT'
        ? '找不到 GitHub CLI，请安装 gh'
        : 'GitHub 请求未确认，请检查 gh 登录、仓库权限和远程版本。',
    )
  }
}

export function github({ options, file, baseDir }) {
  onlyKeys(options, ['repo', 'branch', 'visibility'], 'github')
  const { repo, branch, visibility } = options
  assert(
    typeof repo === 'string' &&
      /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_-][a-z0-9_.-]{0,99}$/i.test(repo),
    'repo 需要 owner/repo',
  )
  assert(
    typeof branch === 'string' &&
      /^[a-z0-9_-][\w./-]{0,180}$/i.test(branch) &&
      !branch.includes('..') &&
      !branch.includes('//') &&
      !branch.endsWith('/'),
    '请明确配置 Git 分支',
  )
  assert(['public', 'private'].includes(visibility), '请明确 visibility 为 public 或 private')
  const api = 'repos/' + repo
  function verify() {
    const r = gh(api)
    assert(
      r.full_name?.toLowerCase() === repo.toLowerCase() &&
        r.permissions?.push &&
        !r.disabled &&
        !r.archived &&
        r.visibility === visibility &&
        Number.isSafeInteger(r.id),
      '目标仓库身份、权限或可见性不符',
    )
    return r.id
  }
  const id = verify()
  const ref = encodeURIComponent(branch)
  const branchData = gh(api + '/branches/' + ref)
  assert(
    branchData.name === branch && /^[a-f0-9]{40}$/.test(branchData.commit?.sha),
    '找不到分支或版本无效',
  )
  const tree = gh(api + '/git/trees/' + branchData.commit.commit.tree.sha + '?recursive=1')
  assert(!tree.truncated && Array.isArray(tree.tree), '无法核对完整仓库目录')
  const entry = tree.tree.find((x) => x.path === file.path)
  const endpoint = api + '/contents/' + file.path.split('/').map(encodeURIComponent).join('/')
  let previous = null
  if (entry) {
    assert(entry.mode === '100644' && entry.size <= 1000000, '不会更新非常规文件或超大文件')
    const remote = gh(endpoint + '?ref=' + ref)
    assert(
      remote.sha === entry.sha &&
        remote.encoding === 'base64' &&
        remote.type === 'file' &&
        !remote.submodule_git_url,
      '远程文件已改变',
    )
    previous = Buffer.from(remote.content, 'base64')
  }
  const key = 'github:' + id + ':' + branch + ':' + file.path.toLowerCase()
  return tracked({
    key,
    baseDir,
    previous,
    file,
    write() {
      assert(verify() === id, '仓库已更换，停止提交')
      const result = gh(endpoint, {
        branch,
        message: 'Publish ' + file.path + ' via OnePost',
        content: Buffer.from(file.text).toString('base64'),
        ...(entry ? { sha: entry.sha } : {}),
      })
      assert(result.commit?.sha, '提交结果待确认')
      return repo + '@' + branch + ' 已提交 ' + result.commit.sha.slice(0, 8) + '，部署状态请查站点'
    },
  })
}
