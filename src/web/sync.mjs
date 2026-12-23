import { assert } from '../validation.mjs'
import { syncDraftImages, draftRefs } from './draft-images.mjs'
import { context } from './private-repo.mjs'
import { derive, draftID, mergeData, seal, same, unseal, validateData } from './vault.mjs'

export function checkWorkspace(data, link, checkConfig) {
  validateData(data, checkConfig)
  for (const site of Object.values(data.sites)) {
    if (site.publish?.type === 'hosted')
      assert(
        !site.publish.notify?.some((n) => n.repo.toLowerCase() === link.repo.toLowerCase()),
        '请勿通知私稿同步仓库',
      )
    assert(
      !['github', 'hosted', 'cnblogs'].includes(site.publish?.type) ||
        site.publish.repo.toLowerCase() !== link.repo.toLowerCase(),
      '请使用与博客分开的私有同步仓库',
    )
  }
  return data
}

export async function pair(session, repo, password, editor, approve) {
  const remote = await session.workspace(repo)
  const { link } = remote
  const box = remote.sha ? await remote.read() : null
  const key = await derive(password, box?.salt)
  const data = box ? await unseal(key, context(link), box) : editor.initial()
  checkWorkspace(data, link, editor.checkConfig)
  const summary =
    Object.keys(data.drafts).length +
    ' 篇原稿、' +
    draftRefs(data).length +
    ' 张草稿图片、' +
    Object.keys(data.sites).length +
    ' 个站点、' +
    Object.keys(data.receipts).length +
    ' 条文件版本记录'
  const msg = link.repo + ' / ' + link.branch + ' · onepost.v1.json\n' + summary + '\n\n'
  const extra = box && editor.hasOriginal()
  if (
    !approve(
      msg +
        (box
          ? '取回加密工作区。本机原有的站点和发布记录会单独保留。' +
            (extra ? '当前原稿将作为独立副本加入工作区，图片会随原稿加密同步。' : '')
          : '首次同步会加密上传当前原稿和图片、全部站点和此浏览器的发布记录。请妥善保管口令，遗失无法找回。'),
    )
  )
    return
  if (!box) {
    await syncDraftImages(remote, key, data, editor.readPhoto, () => true)
    checkWorkspace(data, link, editor.checkConfig)
  }
  const sha = remote.sha || (await remote.write(await seal(key, context(link), data)))
  const workspace = { link, sha, salt: key.salt, base: data, data: structuredClone(data) }
  if (extra) {
    workspace.current = draftID()
    workspace.data.drafts[workspace.current] = { source: editor.source(), modified: Date.now() }
    checkWorkspace(workspace.data, link, editor.checkConfig)
  }
  return { workspace, key }
}

// Read a pinned snapshot. Fast-forward or perform a three-way merge. The
// Contents API enforces the expected blob SHA even if a writer races the PUT.
export async function reconcile(
  session,
  ws,
  key,
  checkConfig,
  isCurrent,
  restore = false,
  readLocal,
  progress,
) {
  const { link, sha } = ws
  const remote = await session.workspace(link.repo, link)
  const cloud =
    remote.sha === sha
      ? ws.base
      : checkWorkspace(await unseal(key, context(link), await remote.read()), link, checkConfig)
  const result = restore ? { data: cloud, copies: new Map() } : mergeData(ws.base, ws.data, cloud)
  const { data, copies } = result
  checkWorkspace(data, link, checkConfig)
  if (!restore) {
    await syncDraftImages(remote, key, data, readLocal, isCurrent, progress)
    checkWorkspace(data, link, checkConfig)
  }
  let nextSha = remote.sha
  if (!same(data, cloud)) {
    const box = await seal(key, context(link), data)
    assert(isCurrent(), '正在编辑，稍后再同步')
    nextSha = await remote.write(box)
  }
  return { sha: nextSha, data, copies }
}
