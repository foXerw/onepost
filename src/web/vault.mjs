// Web Crypto only. The device profile and the portable workspace have
// independent salts, distinct authenticated contexts and fresh IVs per save.
import { assert, size, record, onlyKeys, safePath } from '../validation.mjs'
import { validSha, validateRepo } from '../publishers/github-shared.mjs'

export const archiveLimit = 12 * 1024 * 1024
export const fileLimit = 17 * 1024 * 1024
const bytes = (s) => new TextEncoder().encode(s)
const format = 'OnePost/v1'
const random = (n) => crypto.getRandomValues(new Uint8Array(n))

export function encode64(buffer) {
  let out = ''
  for (let i = 0; i < buffer.length; i += 24576)
    out += btoa(String.fromCharCode(...buffer.subarray(i, i + 24576)))
  return out
}
export function decode64(s) {
  assert(typeof s === 'string' && s.length < 64 * 1024 * 1024, '数据过大或格式有误')
  const raw = atob(s)
  const buffer = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) buffer[i] = raw.charCodeAt(i)
  return buffer
}
export function readBox(box) {
  onlyKeys(box, ['format', 'salt', 'iv', 'ciphertext'], '加密文件')
  assert(
    box.format === format &&
      decode64(box.salt).length === 16 &&
      decode64(box.iv).length === 12 &&
      typeof box.ciphertext === 'string',
    '加密文件格式不正确，已停止同步',
  )
  return box
}
export async function derive(password, salt = encode64(random(16))) {
  assert(globalThis.crypto?.subtle, '请在支持 Web Crypto 的可信 HTTPS 页面中使用')
  assert(
    password.trim().length >= 12 && password.length <= 256 && !password.includes('github_pat_'),
    '请设置 12 至 256 个字符的独立口令，不能使用 GitHub 令牌',
  )
  const raw = decode64(salt)
  assert(raw.length === 16, '盐值格式不正确')
  const material = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', iterations: 600000, hash: 'SHA-256', salt: raw },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  return { key, salt }
}
const params = (iv, purpose) => ({
  name: 'AES-GCM',
  iv,
  additionalData: bytes(format + '/' + purpose),
})
// Binary envelope for Git blobs. The archive key and authenticated context
// are the same as the manifest's, with a distinct purpose for every image.
export async function encryptPhoto({ key }, purpose, bytes) {
  const iv = random(12)
  const encrypted = await crypto.subtle.encrypt(params(iv, purpose), key, bytes)
  const result = new Uint8Array(12 + encrypted.byteLength)
  result.set(iv)
  result.set(new Uint8Array(encrypted), 12)
  return result
}
export async function decryptPhoto({ key }, purpose, bytes) {
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(params(bytes.subarray(0, 12), purpose), key, bytes.subarray(12)),
    )
  } catch {
    throw Error('私有仓库图片校验失败，请检查口令和文件完整性')
  }
}

export async function seal({ key, salt }, purpose, data) {
  const iv = random(12)
  const plain = bytes(JSON.stringify(data))
  assert(
    plain.length <=
      (purpose === 'device'
        ? 32 * 1024 * 1024
        : purpose.startsWith('photo:')
          ? 14 * 1024 * 1024
          : archiveLimit),
    '工作区超过容量限制，请先导出备份',
  )
  const cipher = await crypto.subtle.encrypt(params(iv, purpose), key, plain)
  return { format, salt, iv: encode64(iv), ciphertext: encode64(new Uint8Array(cipher)) }
}
export async function unseal({ key, salt }, purpose, value) {
  const box = readBox(value)
  assert(salt === box.salt, '工作区密钥已更换，请先备份本机内容')
  try {
    const plain = await crypto.subtle.decrypt(
      params(decode64(box.iv), purpose),
      key,
      decode64(box.ciphertext),
    )
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain))
  } catch {
    throw Error('口令不正确或文件已损坏。没有替换任何内容。')
  }
}

export const draftID = () => crypto.randomUUID()
const isID = (value) => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)
export function same(left, right) {
  if (left === right) return true
  if (
    !left ||
    !right ||
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)
  )
    return false
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every((k) => Object.hasOwn(right, k) && same(left[k], right[k]))
  )
}
export function validateData(data, checkConfig) {
  onlyKeys(data, ['version', 'drafts', 'sites', 'receipts', 'history', 'assets'], '工作区')
  assert(data.version === 1, '不支持的工作区版本')
  checkConfig({ version: 1, sites: data.sites })
  for (const [id, draft] of Object.entries(record(data.drafts, '原稿'))) {
    onlyKeys(draft, ['source', 'modified', 'conflict'], '原稿')
    assert(
      isID(id) &&
        typeof draft.source === 'string' &&
        size(draft.source) <= 500000 &&
        Number.isSafeInteger(draft.modified) &&
        draft.modified > 0 &&
        draft.modified < 8640000000000000 &&
        (draft.conflict === undefined || draft.conflict === true),
      '原稿格式不正确或超过 500 KB',
    )
  }
  for (const [key, sha] of Object.entries(record(data.receipts, '版本记录'))) {
    const match = key.match(/^github:[1-9][0-9]*:[\w./-]{1,181}:(.+)$/)
    assert(match && validSha(sha), '无效的版本记录')
    safePath(match[1])
  }
  for (const [id, h] of Object.entries(record(data.history, '发布历史'))) {
    onlyKeys(h, ['repo', 'branch', 'path', 'commit', 'time'], '发布历史')
    validateRepo(h.repo)
    safePath(h.path)
    assert(
      isID(id) &&
        validSha(h.commit) &&
        typeof h.branch === 'string' &&
        Number.isSafeInteger(h.time) &&
        h.time > 0 &&
        h.time < 8640000000000000,
      '无效的发布历史',
    )
  }
  for (const [ref, entry] of Object.entries(record(data.assets ?? {}, '草稿图片'))) {
    onlyKeys(entry, ['id', 'sha', 'size'], '图片索引')
    assert(
      /^https:\/\/onepost\.invalid\/assets\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/.test(ref) &&
        isID(entry.id) &&
        validSha(entry.sha) &&
        Number.isSafeInteger(entry.size) &&
        entry.size > 0 &&
        entry.size <= 10 * 1024 * 1024,
      '无效的草稿图片索引',
    )
  }
  const serialized = JSON.stringify(data)
  assert(
    !/github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[a-zA-Z0-9_]{20,}/.test(serialized),
    '原稿或配置中疑似含有访问令牌，已停止同步',
  )
  assert(size(serialized) <= archiveLimit, '工作区超过 12 MiB，请先导出备份')
  return data
}

// An article is atomic, including incomplete Markdown and unparseable YAML.
// Never resolve divergent publishing destinations or version receipts by time.
export function mergeData(base, local, remote) {
  const data = { version: 1 }
  const copies = new Map()
  for (const group of ['drafts', 'sites', 'receipts', 'history']) {
    const a = base[group],
      b = local[group],
      c = remote[group]
    const result = new Map()
    for (const key of new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(c)])) {
      const [old, mine, theirs] = [a, b, c].map((row) =>
        Object.hasOwn(row, key) ? row[key] : undefined,
      )
      let picked
      if (same(mine, theirs) || same(old, theirs)) picked = mine
      else if (same(old, mine)) picked = theirs
      else if (group === 'drafts' && mine && theirs) {
        picked = theirs
        if (mine.source !== theirs.source) {
          const id = draftID()
          result.set(id, { ...mine, conflict: true })
          copies.set(key, id)
        }
      } else {
        throw Error(
          (group === 'sites' ? '站点配置' : '发布记录') +
            '有冲突。请先导出本机备份，再取回云端版本。',
        )
      }
      if (picked !== undefined) result.set(key, picked)
    }
    data[group] = Object.fromEntries(result)
  }
  // The same fingerprint denotes the same plaintext. Prefer the cloud copy
  // on concurrent inserts, retaining images from conflicting local drafts.
  if (local.assets || remote.assets) data.assets = { ...local.assets, ...remote.assets }
  return { data, copies }
}
