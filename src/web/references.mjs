import { assert, size } from '../validation.mjs'
import { validSha } from '../publishers/github-shared.mjs'
import { decode64 } from './vault.mjs'
import { fingerprint, settings, publicURL } from './image-hosts.mjs'

const indexPath = '.imgbed/references.v1.json'
const limit = 6 * 1024 * 1024
const validKey = (value) => /^[0-9a-f]{64}$/.test(value)
function imageID(id) {
  return (
    typeof id === 'string' &&
    size(id) <= 480 &&
    !/[\\:\x00-\x1f]/.test(id) &&
    id.split('/').every((s) => s && !s.startsWith('.')) &&
    /\.(?:jpe?g|png|webp|gif|avif|svg)$/i.test(id)
  )
}

// Parse the final artifact of each destination, including covers, JSON and HTML.
// Only IDs inside the selected image host are sent. Drop query strings and fragments.
export function referencedImages(config, text) {
  const host = settings(config)
  const gh = host.kind === 'github'
  const prefix = gh ? host.base : publicURL(config.publicBase).replace(/\/+$/, '')
  const result = new Set()
  const urls = text.matchAll(/https:\/\/[^\s<>"'`\\()\[\]]+/gi)
  for (const [value] of urls) {
    try {
      if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(decodeURIComponent(value.split(/[?#]/)[0]))) continue
      const url = new URL(value)
      if (url.username || url.password) continue
      const plain = url.origin + url.pathname
      let part
      if (prefix && plain.startsWith(prefix + '/')) part = plain.slice(prefix.length + 1)
      else if (gh && url.origin === 'https://raw.githubusercontent.com') {
        const parts = url.pathname.split('/')
        if (parts.slice(1, 3).join('/').toLowerCase() !== host.repo.toLowerCase()) continue
        const path = parts.slice(3).join('/')
        const branch = [config.branch, 'refs/heads/' + config.branch].find(
          (v) => v && path.startsWith(v + '/'),
        )
        if (branch) part = path.slice(branch.length + 1)
        else if (validSha(parts[3])) part = parts.slice(4).join('/')
      }
      if (!part) continue
      const id = decodeURIComponent(part).replace(/[.,;，。；！、]+$/u, '')
      if (imageID(id) && (!gh || id.startsWith(host.dir + '/'))) result.add(id)
    } catch {
      /* A malformed unrelated URL must not disclose article content. */
    }
  }
  assert(result.size <= 512, '单篇引用上限为 512 张')
  return [...result].sort()
}
export async function referenceUpdates(host, jobs, title) {
  const updates = []
  for (const { file, publish: d, state } of jobs) {
    if (file.private || !['written', 'unchanged', 'withdrawn'].includes(state)) continue
    const key = await fingerprint(
      new TextEncoder().encode(JSON.stringify([d.repo.toLowerCase(), d.branch, file.path])),
    )
    const publicTarget = d.type !== 'cnblogs' && d.visibility === 'public'
    const label = (d.type === 'cnblogs' ? '博客园交付' : '私有文章') + ' · ' + key.slice(0, 10)
    const link = publicTarget
      ? 'https://github.com/' +
        d.repo +
        '/blob/' +
        [d.branch, ...file.path.split('/')].map(encodeURIComponent).join('/')
      : ''
    updates.push({
      key,
      title: publicTarget
        ? Array.from(String(title || '公开文章').replace(/[\r\n\0]/g, ' '))
            .slice(0, 180)
            .join('')
        : label,
      link,
      images: state === 'withdrawn' ? [] : referencedImages(host, file.text),
    })
  }
  return updates
}
export async function writeReferences(config, secret, updates) {
  const host = settings(config)
  assert(
    host.kind === 'imgbed' &&
      config.references === true &&
      /^[\x21-\x7e]{1,1024}$/.test(secret || '') &&
      !/github_pat_|gh[pousr]_/i.test(secret),
    '请重新连接 PicMoor 上传令牌',
  )
  const response = await fetch(host.base + '/api/references', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Auth-Token': secret },
    body: JSON.stringify({ version: 1, updates }),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(20000),
  })
  assert(response.ok && (await response.json()).ok === true, '图床未确认引用')
}

// Use a single fast-forward from the inspected tree. A concurrent purge or
// another writer must invalidate the operation, even when the index is unchanged.
export async function githubReferences(api, checked, config, updates) {
  const { target, root, tree, commit } = checked
  assert(target.id === config.id && target.branch === config.branch, '图床仓库已改变')
  const listing = await api(root + '/git/trees/' + tree + '?recursive=1')
  assert(listing.truncated === false && Array.isArray(listing.tree), '无法读取完整图床目录')
  const entries = new Map(listing.tree.map((f) => [f.path, f]))
  const parent = entries.get('.imgbed'),
    entry = entries.get(indexPath)
  assert(!parent || parent.mode === '040000', '图床索引目录无效')
  let sources = {}
  if (entry) {
    assert(entry.mode === '100644' && validSha(entry.sha) && entry.size <= limit, '图床索引不可写')
    const blob = await api(root + '/git/blobs/' + entry.sha)
    assert(
      blob.sha === entry.sha && blob.encoding === 'base64' && typeof blob.content === 'string',
      '图床索引已变化',
    )
    const doc = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(decode64(blob.content.replace(/\s/g, ''))),
    )
    assert(
      doc.version === 1 &&
        doc.sources &&
        typeof doc.sources === 'object' &&
        !Array.isArray(doc.sources) &&
        Object.keys(doc).length === 2,
      '未知索引格式',
    )
    sources = doc.sources
    for (const [key, s] of Object.entries(sources))
      assert(
        validKey(key) && s?.key === key && Array.isArray(s.images) && s.images.every(imageID),
        '引用索引损坏',
      )
  }
  let changed = false
  for (const u of updates) {
    const old = sources[u.key]
    if (!u.images.length) {
      if (old) {
        delete sources[u.key]
        changed = true
      }
      continue
    }
    if (
      old &&
      old.title === u.title &&
      old.link === u.link &&
      JSON.stringify(old.images) === JSON.stringify(u.images)
    )
      continue
    sources[u.key] = { ...u, updatedAt: new Date().toISOString() }
    changed = true
  }
  if (!changed) return
  const content = JSON.stringify({ version: 1, sources }) + '\n'
  assert(size(content) <= limit, '图床引用索引超过 6 MiB')
  const next = await api(
    root + '/git/trees',
    { base_tree: tree, tree: [{ path: indexPath, type: 'blob', mode: '100644', content }] },
    'POST',
  )
  assert(validSha(next.sha), '无法保存引用索引')
  const saved = await api(
    root + '/git/commits',
    { message: 'Sync image references via OnePost', tree: next.sha, parents: [commit] },
    'POST',
  )
  assert(validSha(saved.sha), '无法提交引用索引')
  const result = await api(
    root + '/git/refs/heads/' + target.branch.split('/').map(encodeURIComponent).join('/'),
    { sha: saved.sha, force: false },
    'PATCH',
  )
  assert(result.object?.sha === saved.sha, '引用索引写入结果未知')
}
