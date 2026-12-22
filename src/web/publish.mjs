import { publishBatch } from './github.mjs'
import { validateRepo } from '../publishers/github-shared.mjs'

export const repositoryName = (text) =>
  validateRepo(
    text
      .trim()
      .replace(/^https:\/\/github\.com\//i, '')
      .replace(/\/$/, '')
      .replace(/\.git$/i, ''),
  )

export function publishingUI({ $, el, button, manage, snapshot, account }) {
  let busy = false
  const release = $('release')
  async function detect() {
    const { session } = account
    if (!session) return account.signIn(detect)
    const raw = $('repo').value
    const branch = $('branch').value
    const current = session
    const siteId = $('choose').value
    $('detect').disabled = true
    $('repoNote').textContent = '正在检查仓库…'
    try {
      const info = await session.inspect(repositoryName(raw))
      if (
        current !== account.session ||
        !$('settings').open ||
        $('choose').value !== siteId ||
        $('repo').value !== raw ||
        $('branch').value !== branch
      )
        return
      $('repo').value = info.repo
      $('branch').value = info.branch
      $('visibility').value = info.visibility
      $('repoNote').textContent = '已读取仓库可见性和默认分支。可改用其他已存在的分支。'
    } catch (e) {
      $('repoNote').textContent = e.message
    } finally {
      $('detect').disabled = false
    }
  }
  $('detect').onclick = detect

  const labels = {
    waiting: '待发布',
    checking: '检查中…',
    ready: '已检查',
    paused: '已暂停',
    writing: '提交中…',
    written: '已提交',
    unchanged: '无变化',
    blocked: '未通过',
    failed: '提交失败',
  }
  function status(job, state, info = {}) {
    job.state = state
    job.badge.textContent = labels[state]
    job.row.dataset.state = state
    job.note.textContent = info.error || ''
    if (info.url) {
      const a = el('a', '查看提交 ↗')
      a.href = info.url
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      job.note.append(a)
      if (!info.saved) job.note.append(' 本机版本记录未保存，后续更新将受保护。')
    }
  }

  const action = $('send')
  const hint = $('outcome')
  function setBusy(active) {
    busy = active
    release.querySelectorAll('button').forEach((b) => {
      b.disabled = active
    })
    release.setAttribute('aria-busy', String(active))
  }
  release.oncancel = (event) => {
    if (busy) event.preventDefault()
  }
  window.addEventListener('beforeunload', (event) => {
    if (busy) {
      event.preventDefault()
      event.returnValue = ''
    }
  })

  async function send(jobs) {
    const { session, receipts } = account
    if (busy || !session) return
    const retry = jobs.filter((j) => !['written', 'unchanged'].includes(j.state))
    setBusy(true)
    action.textContent = '发布中…'
    hint.textContent = '正在检查所有目标。请保持页面打开。'
    let outcome = ''
    try {
      await account.beforePublish()
      await publishBatch(session, retry, receipts, (job, state, info) => {
        status(job, state, info)
        if (state === 'writing') hint.textContent = '正在逐站提交，请保持页面打开。'
      })
      if (retry.some((j) => j.state === 'written')) outcome = await account.afterPublish()
    } catch (e) {
      hint.textContent = e.message
      action.textContent = '返回编辑'
      action.onclick = () => release.close()
      return
    } finally {
      setBusy(false)
    }
    const count = (state) => jobs.filter((j) => j.state === state).length
    const blocked = count('blocked')
    const failed = count('failed')
    $('releaseTitle').textContent = blocked
      ? '预检未通过'
      : failed
        ? '有站点未完成提交'
        : '发布完成'
    hint.textContent = blocked
      ? '本轮没有写入。请检查标记的站点，修正后再试。'
      : '已提交 ' +
        count('written') +
        ' 个，内容相同 ' +
        count('unchanged') +
        ' 个，失败 ' +
        failed +
        ' 个。站点上线进度请查看各仓库的部署记录。'
    hint.textContent += outcome
    action.textContent = blocked ? '重新检查并发布' : failed ? '仅重试失败站点' : '完成'
    action.onclick = blocked || failed ? () => send(jobs) : () => release.close()
  }

  function review() {
    if (busy) return
    const { session } = account
    const { files, cfg, article, error, example } = snapshot()
    $('releaseTitle').textContent = '确认发布'
    $('byline').textContent =
      'GitHub  /  ' +
      (session ? '@' + session.login : '未连接') +
      '  ·  已选 ' +
      files.length +
      ' 个站点'
    $('postTitle').textContent = article?.title || '原稿尚未准备好'
    $('destinations').replaceChildren()
    $('back').textContent = '返回编辑'
    action.hidden = false
    action.onclick = null
    const jobs = []
    const unconfigured = []
    for (const file of files) {
      const site = cfg.sites[file.siteId]
      const target = site.publish
      const row = el('div', '', 'destination')
      const heading = el('div', '', 'row')
      heading.append(el('strong', site.label || file.siteId))
      const badge = el('span', '', 'state')
      const note = el('div', '', 'detail')
      row.append(heading)
      if (file.private || target?.type !== 'github') {
        unconfigured.push(file)
        const configure = button(file.private ? '仅本地' : '配置站点', () => {
          release.close()
          manage(file.siteId)
          $('delivery').focus()
        })
        configure.className = 'text'
        configure.disabled = file.private
        heading.append(configure)
        note.textContent = file.private
          ? '私人草稿受保护，请取消勾选后单独导出。'
          : '此站点还没有配置 GitHub 发布。'
      } else {
        heading.append(
          el(
            'span',
            target.visibility === 'public' ? '公开' : '私有',
            'scope ' + target.visibility,
          ),
          badge,
        )
        row.append(
          el('div', target.repo + '  /  ' + target.branch, 'target'),
          el('div', file.path, 'filepath'),
        )
        const job = { file, publish: target, row, badge, note }
        jobs.push(job)
        status(job, 'waiting')
      }
      row.append(note)
      $('destinations').append(row)
    }
    if (account.syncing || account.conflict) {
      hint.textContent = account.syncing
        ? '正在同步，请稍后重新核对内容。'
        : '请先核对原稿库中的冲突副本。'
      action.hidden = true
    } else if (error) {
      hint.textContent = error
      action.hidden = true
    } else if (unconfigured.length) {
      hint.textContent = '请为上方站点配置 GitHub，或返回编辑取消勾选。不会跳过任何已选站点。'
      action.hidden = true
    } else if (!session) {
      hint.textContent = '连接账号后，核对仓库和路径，再确认发布。'
      action.textContent = '连接 GitHub'
      action.onclick = () => account.signIn(review)
    } else {
      hint.textContent =
        (example ? '这是内置示例稿。' : '') +
        '文件会直接提交到以上分支，可能触发部署。私有仓库也可能生成公开网页。' +
        (account.paired ? '成功提交后会同步加密工作区。' : '')
      action.textContent = '一键发布 · ' + jobs.length + ' 站'
      action.onclick = () => send(jobs)
    }
    if (!release.open) release.showModal()
    release.scrollTop = 0
    $('back').focus({ preventScroll: true })
  }
  $('publish').onclick = review
}
