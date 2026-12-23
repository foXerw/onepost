import { assert } from '../validation.mjs'
import {
  fileEntry,
  validateRepo,
  verifyRepo,
  treeSha,
  validSha,
} from '../publishers/github-shared.mjs'
import { decode64, encode64, fileLimit, readBox, same } from './vault.mjs'

const path = 'onepost.v1.json'
export const context = (link) => 'workspace/' + link.ownerId + '/' + link.id
export async function privateRepo(api, user, repo, expected) {
  const root = 'repos/' + validateRepo(repo)
  async function verify() {
    const r = await api(root)
    const id = verifyRepo(r, repo, 'private')
    assert(
      r.private === true &&
        r.fork === false &&
        r.owner?.type === 'User' &&
        Number.isSafeInteger(user.id) &&
        user.id > 0 &&
        r.owner.id === user.id &&
        r.owner.login === user.login &&
        r.full_name.split('/')[0] === user.login,
      '仅支持本人拥有的独立私有仓库，请勿使用公开仓库、组织仓库或 Fork',
    )
    const branch = r.default_branch
    assert(
      typeof branch === 'string' && branch && branch !== '.' && branch !== '..',
      '请先初始化仓库',
    )
    const metadata = { repo: r.full_name, id, ownerId: user.id, branch }
    assert(!expected || same(metadata, expected), '账号、仓库身份或默认分支已改变，已停止同步')
    return metadata
  }
  const link = await verify()
  const ref = encodeURIComponent(link.branch)
  const tree = treeSha(await api(root + '/branches/' + ref), link.branch)
  const entry = fileEntry(await api(root + '/git/trees/' + tree), path, fileLimit)
  assert(!expected || entry, '远端工作区已被移除，不会自动重建')
  return {
    link,
    sha: entry?.sha,
    async writeImage(id, bytes) {
      assert(
        /^[a-f0-9-]{36}$/.test(id) && bytes.length > 28 && bytes.length <= 10 * 1024 * 1024 + 28,
        '草稿图片大小或标识无效',
      )
      const target = 'onepost-assets/' + id + '.bin'
      assert(same(await verify(), link), '私有仓库身份已变更')
      // No SHA on creation. Never overwrite any existing path, even on retry.
      const result = await api(root + '/contents/' + target, {
        message: 'Store encrypted OnePost attachment',
        branch: link.branch,
        content: encode64(bytes),
      })
      assert(
        result.content?.path === target &&
          validSha(result.content.sha) &&
          validSha(result.commit?.sha),
        '图片保存结果未知，请重新同步',
      )
      return result.content.sha
    },
    async readImage({ sha, size }) {
      assert(
        validSha(sha) && Number.isSafeInteger(size) && size > 0 && size <= 10 * 1024 * 1024,
        '无效的草稿图片',
      )
      const blob = await api(root + '/git/blobs/' + sha)
      assert(
        blob.sha === sha && blob.encoding === 'base64' && typeof blob.content === 'string',
        '私有仓库图片版本不符',
      )
      const cipher = decode64(blob.content)
      assert(cipher.length === size + 28, '私有仓库图片不完整')
      return cipher
    },
    async read() {
      assert(entry, '远程工作区不存在')
      const blob = await api(root + '/git/blobs/' + entry.sha)
      assert(
        blob.sha === entry.sha && blob.encoding === 'base64' && typeof blob.content === 'string',
        '读取的版本不一致，请重新同步',
      )
      const raw = decode64(blob.content)
      assert(raw.length === entry.size && raw.length <= fileLimit, '工作区文件不完整')
      try {
        return readBox(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)))
      } catch {
        throw Error('无法识别远端工作区，未写入任何内容')
      }
    },
    async write(box) {
      const bytes = new TextEncoder().encode(JSON.stringify(readBox(box)))
      assert(bytes.length <= fileLimit, '工作区过大，未上传')
      assert(same(await verify(), link), '仓库身份已更换，已取消写入')
      const result = await api(root + '/contents/' + path, {
        message: 'Sync encrypted OnePost workspace',
        branch: link.branch,
        content: encode64(bytes),
        ...(entry ? { sha: entry.sha } : {}),
      })
      assert(
        validSha(result.content?.sha) &&
          result.content?.path === path &&
          validSha(result.commit?.sha),
        '工作区提交结果未知，请重新同步确认',
      )
      return result.content.sha
    },
  }
}
