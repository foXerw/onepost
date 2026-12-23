import { workflowPath } from './delivery.mjs'
import { receiptLabel, addPostLink } from './services.mjs'
import { assert } from '../validation.mjs'
import { preflightBatch, publishBatch } from './github.mjs'
import { validateRepo } from '../publishers/github-shared.mjs'

export const repositoryName = (text) =>
  validateRepo(
    text
      .trim()
      .replace(/^https:\/\/github\.com\//i, '')
      .replace(/\/$/, '')
      .replace(/\.git$/i, ''),
  )

export function publishingUI({
  media,
  $,
  el,
  button,
  manage,
  snapshot,
  finalize,
  account,
  workflow,
  download,
}) {
  let busy = false
  const release = $('release')
  $('saveAction').onclick = () => download(workflow, 'onepost-cnblogs.yml', 'text/yaml')
  $('copyAction').onclick = async () => {
    try {
      await navigator.clipboard.writeText(workflow)
      $('repoNote').textContent = '工作流已复制，请在 GitHub 新建文件页粘贴并提交。'
    } catch {
      $('repoNote').textContent = '无法复制，请下载 YML 文件。'
    }
  }
  function setupLinks(repo, branch) {
    const url = 'https://github.com/' + repo
    $('installLink').href =
      url + '/new/' + encodeURIComponent(branch) + '?filename=' + encodeURIComponent(workflowPath)
    $('secretLink').href = url + '/settings/secrets/actions/new'
  }
  async function detect() {
    const { session } = account
    if (!session) return account.signIn(detect)
    const kind = $('delivery').value
    delete $('repo').dataset.checked
    $('repoNote').className = ''
    const raw = $('repo').value
    const branch = $('branch').value
    const subscribers = $('subscribers').value
    const current = session
    const siteId = $('choose').value
    $('detect').disabled = true
    $('repoNote').textContent = '正在检查仓库…'
    try {
      const info = await session.inspect(repositoryName(raw))
      if (
        current !== account.session ||
        kind !== $('delivery').value ||
        !$('settings').open ||
        $('choose').value !== siteId ||
        $('repo').value !== raw ||
        $('branch').value !== branch
      )
        return
      $('repo').value = info.repo
      $('branch').value = info.branch
      $('visibility').value = info.visibility
      if (['cnblogs', 'hosted'].includes(kind)) {
        const target = { type: kind, ...info }
        if (kind === 'cnblogs') {
          if (info.visibility === 'private' && info.repo.split('/')[0] === session.login)
            setupLinks(info.repo, info.branch)
          $('cnSetup').open = true
        }
        if (kind === 'hosted' && subscribers.trim())
          target.notify = await session.bindSites(
            subscribers.split(/[,，]/).map((x) => repositoryName(x)),
          )
        await session.checkDelivery(target, workflow)
        if (
          subscribers !== $('subscribers').value ||
          current !== account.session ||
          !$('settings').open ||
          $('choose').value !== siteId ||
          $('repo').value !== info.repo ||
          $('delivery').value !== kind
        )
          return
        $('repo').dataset.checked = JSON.stringify(target)
        $('repoNote').textContent =
          kind === 'hosted'
            ? '已绑定托管库。文章与清单会同时写入默认分支。'
            : '工作流匹配。请确认已在 GitHub 配置 CNBLOGS_PAT，网页无法读取密钥。'
      } else $('repoNote').textContent = '已读取仓库可见性和默认分支。可改用其他已存在的分支。'
    } catch (e) {
      $('repoNote').className = 'error'
      $('repoNote').textContent = e.message
    } finally {
      $('detect').disabled = false
    }
  }
  $('detect').onclick = detect

  let epoch = 0
  release.addEventListener('close', () => {
    epoch++
  })
  function monitor(job, cn) {
    const ticket = epoch,
      session = account.session
    const line = el('div', '', 'delivery-note')
    job.note.append(line)
    let attempts = 0
    function show(r) {
      line.textContent = receiptLabel(r)
      addPostLink(line, r)
      if (r?.status === 'submitted') job.badge.textContent = '已交付'
      if (['denied', 'setup', 'unknown'].includes(r?.status)) {
        job.badge.textContent = r.status === 'unknown' ? '结果未知' : '需检查授权'
        job.row.dataset.state = 'failed'
      }

      if (!r || r.status === 'pending') {
        if (attempts++ < 16)
          setTimeout(async () => {
            if (
              !release.open ||
              ticket !== epoch ||
              session !== account.session ||
              !line.isConnected
            )
              return
            try {
              const next = await session.cnStatus(job.publish, cn.slug, cn.sha)
              show(next.receipt)
            } catch (e) {
              line.textContent = e.message + ' 可从「博客园回执」重新查询。'
            }
          }, 4000)
        else line.textContent += ' 可关闭窗口，稍后到「博客园回执」刷新。'
      }
    }
    show(cn.receipt)
  }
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
    if (info.cn)
      job.badge.textContent = info.cn.receipt?.status === 'submitted' ? '已交付' : '已发起'
    if (info.url) {
      const a = el('a', '查看提交 ↗')
      a.href = info.url
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      job.note.append(a)
      if (!info.saved) job.note.append(' 本机版本记录未保存，后续更新将受保护。')
    }
    if (info.notice) job.note.append(el('div', info.notice, 'delivery-note'))
    if (info.cn) monitor(job, info.cn)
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

  function verifyReview(batch) {
    const now = snapshot()
    assert(
      !now.error &&
        batch.before === now.source &&
        JSON.stringify(now.cfg) === batch.config &&
        batch.provider === media.destination()?.host,
      '文章、站点或图床已变化，请返回编辑并重新核对',
    )
  }
  async function send(jobs, batch) {
    const { session, receipts } = account
    if (busy || !session) return
    const retry = jobs.filter((j) => !['written', 'unchanged'].includes(j.state))
    setBusy(true)
    action.textContent = '发布中…'
    hint.textContent = '正在检查所有目标。请保持页面打开。'
    let outcome = '',
      staged,
      uploaded = false
    const report = (message) => {
      hint.textContent = message
    }
    const notify = (job, state, info) => {
      status(job, state, info)
      if (state === 'writing') report('正在逐站提交，请保持页面打开。')
    }
    try {
      await account.beforePublish()
      if (batch) {
        verifyReview(batch)
        await media.prepare(batch.list)
        // This first pass is read-only. Discard its closures: they still
        // contain draft placeholders, and the remote state can change.
        if (await preflightBatch(session, retry, receipts, notify)) {
          if (account.paired) {
            report('正在保存加密原稿与图片…')
            await account.syncBeforeImages()
          }
          verifyReview(batch)
          staged = await media.upload(batch, report)
          uploaded = true
          verifyReview(batch)
          const files = finalize(staged)
          await account.beforePublish()
          verifyReview(batch)
          for (const job of retry) job.file = files.find((f) => f.siteId === job.file.siteId)
          report('图片已就绪，正在复核各站最终版本…')
        }
      }
      if (!batch || staged) await publishBatch(session, retry, receipts, notify)
      const accepted = retry.some((j) => ['written', 'unchanged'].includes(j.state))
      if (staged && accepted) {
        media.apply(batch.before, staged)
        batch = undefined
      }
      if (accepted) {
        report('正在核对图床引用…')
        outcome = await media.track(retry, $('postTitle').textContent)
      }
      if (retry.some((j) => j.state === 'written') || (staged && accepted))
        outcome += await account.afterPublish()
    } catch (e) {
      hint.textContent = (uploaded ? '图片已公开。' : '') + e.message
      action.textContent = batch ? '重试发布' : '返回编辑'
      action.onclick = batch ? () => send(jobs, batch) : () => release.close()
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
        : jobs.some((j) => j.publish.type === 'cnblogs')
          ? '已发起交付'
          : '发布完成'
    hint.textContent = blocked
      ? '本轮未提交文章。请检查标记的站点，修正后再试。'
      : '已提交 ' +
        count('written') +
        ' 个，内容相同 ' +
        count('unchanged') +
        ' 个，失败 ' +
        failed +
        ' 个。站点上线进度请查看各仓库的部署记录。'
    if (!blocked && jobs.some((j) => j.publish.type === 'cnblogs'))
      hint.textContent += ' 博客园以回执为准，发起任务不代表公开成功。'
    if (uploaded)
      hint.textContent += batch ? ' 图片已公开，原稿未改动。' : ' 已将公开图片链接写回原稿。'
    hint.textContent += outcome
    action.textContent = blocked ? '重新检查并发布' : failed ? '仅重试失败站点' : '完成'
    action.onclick = blocked || failed ? () => send(jobs, batch) : () => release.close()
  }

  function review() {
    if (busy) return
    const { session } = account
    const { files, cfg, article, error, example, needed, source } = snapshot()
    const destination = media.destination()
    const batch = needed.length
      ? { list: needed, before: source, config: JSON.stringify(cfg), provider: destination?.host }
      : undefined
    const panel = $('releaseImages')
    const tracking = $('trackingNote')
    tracking.hidden = !destination?.tracking
    tracking.textContent = destination?.tracking
      ? '发布后向 ' +
        destination.label +
        ' 同步图片引用。' +
        (destination.host.kind === 'github' ? '引用索引公开。' : '') +
        '公开目标含标题和源文件链接，私有目标和博客园只登记编号与图片路径。'
      : ''
    panel.hidden = !batch
    panel.replaceChildren()
    action.disabled = false
    const configureImages = () => {
      release.close()
      media.open(review)
    }
    if (batch) {
      const line = el('div', '', 'row')
      const manageImages = button('图床设置', configureImages)
      manageImages.className = 'text'
      line.append(el('strong', '将公开 ' + needed.length + ' 张配图'), manageImages)
      panel.append(
        line,
        el('div', destination?.label || '请先配置图床', 'target'),
        el('small', '图片会先公开，即使文章是私密的或之后提交失败。请核对截图和照片定位信息。'),
      )
    }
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
      if (file.private || !['github', 'hosted', 'cnblogs'].includes(target?.type)) {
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
        const cn = target.type === 'cnblogs'
        const publicScope = cn ? site.format.mode === 'publish' : target.visibility === 'public'
        heading.append(
          el(
            'span',
            cn ? (publicScope ? '提交公开审核' : '博客园非公开') : publicScope ? '公开' : '私有',
            'scope ' + (publicScope ? 'public' : 'private'),
          ),
          badge,
        )
        row.append(
          el('div', target.repo + '  /  ' + target.branch, 'target'),
          el('div', file.path, 'filepath'),
        )
        if (cn)
          row.append(
            el(
              'div',
              (JSON.parse(file.text).isAigc ? '标记 AI 生成' : '未标识 AI') +
                ' · 通过私有仓库自动交付，同一 slug 仅创建一次',
              'detail',
            ),
          )
        if (target.type === 'hosted') row.append(el('div', '托管全文 · 一并更新订阅清单', 'detail'))
        if (target.type === 'hosted' && target.notify?.length)
          row.append(el('div', '自动通知 ' + target.notify.map((s) => s.repo).join('、'), 'detail'))
        const job = { file, publish: target, row, badge, note, workflow }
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
    } else if (
      batch &&
      (!destination || (!destination.connected && destination.host.kind !== 'github'))
    ) {
      hint.textContent = '在本机设置一次图床，保存后点「返回发布」即可继续。'
      action.textContent = '设置图床'
      action.onclick = configureImages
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
      action.textContent = jobs.some(
        (j) => j.publish.type === 'cnblogs' && JSON.parse(j.file.text).mode === 'publish',
      )
        ? '一键发布并提交公开审核'
        : '一键发布 · ' + jobs.length + ' 站'
      action.onclick = () => send(jobs, batch)
      if (batch) {
        const label = action.textContent
        action.textContent = '正在核对图片…'
        action.disabled = true
        const strip = el('div', '', 'photo-strip')
        panel.insertBefore(strip, panel.lastElementChild)
        media
          .prepare(needed)
          .then((items) => {
            if (!strip.isConnected) return
            for (const item of items) {
              const image = el('img')
              image.src = item.preview
              image.alt = '待公开配图'
              strip.append(image)
            }
            action.textContent = label + ' · 含配图'
            action.disabled = false
          })
          .catch((e) => {
            if (!strip.isConnected) return
            hint.textContent = e.message
            action.textContent = '检查图片'
            action.disabled = false
            action.onclick = configureImages
          })
      }
    }
    if (!release.open) release.showModal()
    release.scrollTop = 0
    $('back').focus({ preventScroll: true })
  }
  $('publish').onclick = review
}
