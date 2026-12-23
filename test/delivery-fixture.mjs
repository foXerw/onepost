// In-memory GitHub v3 fixtures. No credentials or network.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { workflowPath } from '../src/web/delivery.mjs'
export const template = readFileSync(
  new URL('../src/integrations/cnblogs.yml', import.meta.url),
  'utf8',
)
export const owner = { type: 'User', login: 'river', id: 50 }
export const host = {
  repo: 'river/library',
  type: 'hosted',
  id: 7,
  visibility: 'public',
  branch: 'main',
}
export const cn = {
  repo: 'river/delivery',
  type: 'cnblogs',
  id: 8,
  visibility: 'private',
  branch: 'main',
}
export function fixture() {
  const records = new Map(),
    dispatches = [],
    blobs = new Map(),
    writes = []
  const sha = (text) =>
    createHash('sha1')
      .update('blob ' + Buffer.byteLength(text) + '\0' + text)
      .digest('hex')
  const github = { owner, default_branch: 'main', fork: false, permissions: { push: true } }
  const repos = {
    library: { ...github, full_name: host.repo, id: host.id, visibility: 'public', private: false },
    delivery: { ...github, full_name: cn.repo, id: cn.id, visibility: 'private', private: true },
  }
  const add = (text) => {
    const hash = sha(text)
    blobs.set(hash, text)
    return hash
  }
  const set = (path, text) => records.set(path, add(text))
  const text = (path) => blobs.get(records.get(path))
  set(workflowPath, template)
  let head = sha('first'),
    changes
  const route = async (path, body, method = body ? 'PUT' : 'GET') => {
    if (path === 'user') return owner
    const [, user, repo, ...rest] = path.split('/')
    if (user !== 'river' || !repos[repo]) throw Error('unexpected URL')
    const key = rest.join('/').split('?')[0]
    if (!key) return repos[repo]
    if (method !== 'GET') writes.push({ path, method, body })
    if (key === 'branches/main')
      return { name: 'main', commit: { sha: head, commit: { tree: { sha: head } } } }
    if (key === 'git/trees/' + head)
      return {
        truncated: false,
        tree: [...records].map(([path, sha]) => ({
          path,
          mode: '100644',
          sha,
          size: Buffer.byteLength(blobs.get(sha)),
        })),
      }
    const encoded = (hash) => ({
      sha: hash,
      encoding: 'base64',
      content: Buffer.from(blobs.get(hash)).toString('base64'),
    })
    if (key.startsWith('git/blobs/')) return encoded(rest.at(-1))
    if (key === 'git/blobs' && method === 'POST')
      return { sha: add(Buffer.from(body.content, body.encoding).toString()) }
    if (key === 'git/trees' && method === 'POST') {
      if (body.base_tree !== head) throw Error('stale parent')
      changes = body.tree
      return { sha: sha(JSON.stringify(body)) }
    }
    if (key === 'git/commits' && method === 'POST') {
      if (body.parents[0] !== head) throw Error('stale commit')
      return { sha: sha(JSON.stringify(body)) }
    }
    if (key === 'git/refs/heads/main' && method === 'PATCH' && body.force === false) {
      for (const f of changes)
        if (f.sha === null) records.delete(f.path)
        else records.set(f.path, f.sha || add(f.content))
      head = body.sha
      return { object: { sha: head } }
    }
    if (key.startsWith('contents/')) {
      const path = key.slice(9)
      if (method === 'GET')
        return records.has(path) ? { ...encoded(records.get(path)), type: 'file', path } : null
      if (body.sha !== records.get(path)) throw Error('file conflict')
      set(path, Buffer.from(body.content, 'base64').toString())
      return { content: { sha: records.get(path), path }, commit: { sha: sha('commit') } }
    }
    if (key === 'dispatches' && method === 'POST' && body.event_type === 'onepost-cnblogs-v1') {
      dispatches.push(body.client_payload)
      return 'accepted'
    }
    throw Error('unexpected request ' + key)
  }
  return { records, repos, set, text, route, writes, dispatches }
}
