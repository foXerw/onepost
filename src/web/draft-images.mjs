// The encrypted workspace is the only index. Neither the original filename,
// the content fingerprint nor the article slug appears in a Git path.
import { assert } from '../validation.mjs'
import { refs, fileName, fingerprint, maxImageBytes } from './image-hosts.mjs'
import { context } from './private-repo.mjs'
import { draftID, encryptPhoto, decryptPhoto } from './vault.mjs'

export function draftRefs(data) {
  return [...new Set(Object.values(data.drafts).flatMap((d) => refs(d.source)))]
}

async function verify(ref, bytes) {
  assert(
    bytes instanceof Uint8Array &&
      bytes.length > 0 &&
      bytes.length <= maxImageBytes &&
      fileName(ref).split('.')[0] === (await fingerprint(bytes)),
    '草稿图片与引用不符，请重新插入原图',
  )
  return bytes
}
const purpose = (link, id, ref) => context(link) + '/photo/' + id + '/' + ref

// Retain acknowledged blobs across a failed manifest write in this session.
// A different key or repository must never inherit another archive's receipts.
const transfers = new WeakMap()
export async function syncDraftImages(remote, key, data, readLocal, isCurrent, progress) {
  const list = draftRefs(data)
  if (!list.length) {
    delete data.assets
    return
  }
  let sent = transfers.get(key)
  if (!sent) {
    sent = new Map()
    transfers.set(key, sent)
  }
  const next = {}
  for (const [index, ref] of list.entries()) {
    const receipt = context(remote.link) + '/' + ref
    const entry = data.assets?.[ref] || sent.get(receipt)
    if (entry) {
      next[ref] = entry
      continue
    }
    assert(isCurrent(), '正在编辑，稍后再同步')
    progress?.('正在加密同步草稿图片 ' + (index + 1) + ' / ' + list.length)
    const bytes = await readLocal?.(ref)
    assert(bytes, '缺少草稿原图，请在原设备同步或重新插入同一文件。尚未写入新版工作区。')
    await verify(ref, bytes)
    const id = draftID()
    const sealed = await encryptPhoto(key, purpose(remote.link, id, ref), bytes)
    assert(isCurrent(), '正在编辑，稍后再同步')
    const sha = await remote.writeImage(id, sealed)
    next[ref] = { id, sha, size: bytes.length }
    sent.set(receipt, next[ref])
  }
  data.assets = next
}

export async function fetchDraftImage(remote, key, ref, entry) {
  const cipher = await remote.readImage(entry)
  const bytes = await decryptPhoto(key, purpose(remote.link, entry.id, ref), cipher)
  assert(bytes.length === entry.size, '草稿图片不完整')
  return verify(ref, bytes)
}
