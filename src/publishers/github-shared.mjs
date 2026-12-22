import { assert, onlyKeys, safePath } from '../validation.mjs'

export const validSha = (v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v)

export function validateRepo(repo) {
  assert(
    typeof repo === 'string' &&
      /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_-][a-z0-9_.-]{0,99}$/i.test(repo),
    '仓库请填写 owner/repo',
  )
  return repo
}

export function validateDestination(options) {
  onlyKeys(options, ['repo', 'branch', 'visibility'], 'github')
  const { repo, branch, visibility } = options
  validateRepo(repo)
  assert(
    typeof branch === 'string' &&
      /^[a-z0-9_-][\w./-]{0,180}$/i.test(branch) &&
      !branch.includes('..') &&
      !branch.includes('//') &&
      !branch.endsWith('/'),
    '请明确配置 Git 分支',
  )
  assert(['public', 'private'].includes(visibility), '请明确仓库为公开或私有')
}

export function verifyRepo(r, repo, visibility) {
  assert(
    r.full_name?.toLowerCase() === repo.toLowerCase() && Number.isSafeInteger(r.id) && r.id > 0,
    '仓库身份不符，检查名称或迁移状态',
  )
  assert(r.permissions?.push && !r.disabled && !r.archived, '仓库只读或账号没有推送权限')
  assert(
    ['private', 'public'].includes(r.visibility) && (!visibility || r.visibility === visibility),
    '仓库公开范围不符，请重新核对站点设置',
  )
  return r.id
}

export function treeSha(data, branch) {
  const sha = data.commit?.commit?.tree?.sha
  assert(
    data.name === branch && validSha(data.commit?.sha) && validSha(sha),
    '找不到分支或版本无效',
  )
  return sha
}

// A missing path is safe to create only when the tree listing is complete.
export function fileEntry(tree, path, maxBytes = 1000000) {
  safePath(path)
  assert(tree.truncated === false && Array.isArray(tree.tree), '无法核对完整仓库目录')
  const parts = path.split('/')
  const parents = new Set(parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/')))
  const entries = tree.tree.filter((e) => e.path.toLowerCase() === path.toLowerCase())
  assert(
    entries.length <= 1 && (!entries.length || entries[0].path === path),
    '文件名存在大小写冲突',
  )
  assert(!tree.tree.some((e) => parents.has(e.path) && e.mode !== '040000'), '上级路径不是普通目录')
  const entry = entries[0]
  if (entry)
    assert(
      entry.mode === '100644' &&
        Number.isSafeInteger(entry.size) &&
        entry.size >= 0 &&
        entry.size <= maxBytes &&
        validSha(entry.sha),
      '不会更新非常规文件或超大文件',
    )
  return entry
}

export function githubKey(id, branch, path) {
  return 'github:' + id + ':' + branch + ':' + path.toLowerCase()
}
