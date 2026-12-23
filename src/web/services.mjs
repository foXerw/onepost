import { zipSync, strToU8 } from 'fflate'
import { matches, renderFeed } from '../integrations/feed.mjs'

export function receiptLabel(r) {
  if (!r) return '等待工作流接收，尚未确认送达博客园。'
  if (r.status === 'setup') return '交付仓库缺少 CNBLOGS_PAT。添加密钥后再从 OnePost 发布同一稿件。'
  if (r.status === 'denied')
    return '博客园拒绝授权。请修正私有仓库的 CNBLOGS_PAT 或账号权限，再从 OnePost 发布同一稿件。'
  if (r.status === 'unknown') return '结果未知，已停止重发。请先到博客园核对文章，避免重复发文。'
  if (r.status === 'pending')
    return '已登记，正在等待博客园返回结果。若持续未变，请先在博客园核对，避免重发。'
  return (
    '文章 #' +
    r.postId +
    ' · ' +
    (r.mode === 'draft'
      ? '已按非公开方式提交'
      : (['待审核', '审核通过', '未通过审核'][r.review] ?? '已提交公开审核，尚未查询结果'))
  )
}
export function addPostLink(node, r) {
  if (
    r?.status === 'submitted' &&
    typeof r.url === 'string' &&
    /^https:\/\/www\.cnblogs\.com\/[a-zA-Z0-9_-]+\/(?:p|articles)\/[a-zA-Z0-9._-]+$/.test(r.url)
  ) {
    const a = document.createElement('a')
    a.href = r.url
    a.textContent = ' 查看博文 ↗'
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    node.append(a)
  }
}
export function serviceUI({ media, $, el, button, download, account, workflow, config, slug }) {
  const hub = $('hub'),
    tasks = $('tasks')
  const target = (id) => config().sites[$(id).value]?.publish
  function choices(id, type) {
    const list = $(id)
    list.replaceChildren()
    for (const [key, s] of Object.entries(config().sites)) {
      if (s.publish?.type === type)
        list.add(new Option((s.label || key) + ' · ' + s.publish.repo, key))
    }
  }
  function login(next) {
    if (!account.session) {
      account.signIn(next)
      return false
    }
    return true
  }
  let cards = [],
    picked = new Set(),
    loaded = false
  const options = () => ({
    kind: $('filterKind').value,
    tags: $('filterTags')
      .value.split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean),
    slugs: Array.from(picked),
    format: $('feedFormat').value,
    body: $('feedBody').value,
  })
  const chosen = () => {
    const settings = options()
    return cards.filter((card) => matches(card, settings))
  }
  function status(note, error = false) {
    $('hubNote').textContent = note
    $('hubNote').className = error ? 'error' : ''
  }
  function count() {
    const n = chosen().length
    $('feedCount').textContent = '已选 ' + n + ' / ' + cards.length + ' 篇'
    $('feedZip').disabled = !n
    $('saveScript').disabled =
      !loaded ||
      (!n && $('filterKind').value === 'manual') ||
      ($('filterKind').value === 'tags' && !options().tags.length)
  }
  function draw() {
    const opts = options()
    $('tagsLabel').hidden = opts.kind !== 'tags'
    $('hostList').replaceChildren()
    for (const a of cards) {
      const row = el('div', '', 'article-row')
      const label = el('label', '')
      const box = el('input', '')
      box.type = 'checkbox'
      box.checked = matches(a, opts)
      box.disabled = opts.kind !== 'manual'
      box.onchange = () => {
        if (box.checked) picked.add(a.slug)
        else picked.delete(a.slug)
        count()
      }
      const text = el('span', a.title)
      text.append(el('small', [a.date, ...a.tags].join(' · ')))
      label.append(box, text)
      const remove = button('撤回', async () => {
        const d = target('hostChoice')
        if (
          !confirm(
            '从 ' +
              d.repo +
              ' 的托管清单和当前分支撤回《' +
              a.title +
              '》？Git 历史、已部署页面和博客园副本仍保留。',
          )
        )
          return
        await blockHub(async () => {
          const result = await account.session.withdraw(d, a.slug, a.sha)
          const refs = await media.track([
            {
              state: 'withdrawn',
              publish: d,
              file: { path: 'onepost/articles/' + a.slug + '.json' },
            },
          ])
          await load()
          status('已撤回。' + result.notice + refs)
        })
      })
      remove.type = 'button'
      remove.className = 'text danger'
      row.append(label, remove)
      $('hostList').append(row)
    }
    count()
  }
  let working = false
  async function blockHub(fn) {
    if (working) return
    working = true
    $('hubForm').inert = true
    try {
      await fn()
    } catch (e) {
      status(e.message, true)
    } finally {
      working = false
      $('hubForm').inert = false
    }
  }
  async function load() {
    $('notifySites').hidden = !target('hostChoice').notify?.length
    loaded = false
    cards = []
    draw()
    status('正在核对选稿清单…')
    cards = await account.session.hosted(target('hostChoice'))
    picked = new Set([...picked].filter((s) => cards.some((c) => c.slug === s)))
    loaded = true
    draw()
    status(
      cards.length
        ? '网站每次构建会按订阅规则重新选文。ZIP 只包含本次选择。'
        : '尚未入库。勾选托管库并发布第一篇文章。',
    )
  }
  $('openHub').onclick = () => {
    if (!login($('openHub').onclick) || working) return
    choices('hostChoice', 'hosted')
    picked.clear()
    $('filterKind').value = 'all'
    hub.showModal()
    blockHub(load)
  }
  hub.oncancel = (e) => {
    if (working) e.preventDefault()
  }
  $('notifySites').onclick = () =>
    blockHub(async () => {
      const d = target('hostChoice')
      if (!confirm('向 ' + d.notify.map((s) => s.repo).join('、') + ' 重新发送构建通知？')) return
      status(await account.session.notifySites(d))
    })
  $('reloadHub').onclick = () => blockHub(load)
  $('hostChoice').onchange = () => {
    picked.clear()
    blockHub(load)
  }
  $('hubForm').onsubmit = (e) => e.preventDefault()
  $('filterKind').onchange = draw
  $('filterTags').oninput = draw
  $('saveScript').onclick = () => {
    const { repo, branch } = target('hostChoice')
    const settings = { repo, branch, ...options() }
    const script =
      '// OnePost · Node 20+ · Git\nconst ONEPOST_SUBSCRIPTION = ' +
      JSON.stringify(settings, null, 2) +
      ';\n' +
      __OP_SUBSCRIBE__
    download(script, 'onepost-subscribe.mjs', 'text/javascript')
  }
  $('feedZip').onclick = () =>
    blockHub(async () => {
      const d = target('hostChoice'),
        opts = options(),
        rows = chosen(),
        zip = Object.create(null)
      if (rows.length > 50) throw Error('网页单次导出最多 50 篇。更多文章请使用订阅脚本。')
      for (const [i, card] of rows.entries()) {
        status('正在读取 ' + (i + 1) + ' / ' + rows.length + ' 篇…')
        const file = renderFeed(await account.session.readHosted(d, card), card, opts)
        zip[file.path] = strToU8(file.text)
      }
      download(zipSync(zip), 'onepost-feed.zip', 'application/zip')
      status('已导出 ' + rows.length + ' 篇。')
    })

  let generation = 0
  const detail = $('taskDetail')
  async function lookup(review = false) {
    const n = ++generation
    const d = target('taskSite'),
      id = $('taskSlug').value.trim()
    $('checkReview').hidden = true
    detail.className = 'hint'
    detail.textContent = '正在读取私有交付仓库…'
    try {
      const state = await account.session.cnStatus(d, id, null, workflow, review)
      if (n !== generation) return
      const r = state?.receipt
      detail.textContent = !state ? '尚未找到这篇文章的交付记录。' : receiptLabel(r)
      addPostLink(detail, r)
      $('checkReview').hidden = !(r?.mode === 'publish' && r.status === 'submitted')
      if (review || (state && (!r || r.status === 'pending'))) {
        if (review) detail.textContent += ' 正在请求最新审核状态…'
        for (let i = 0; i < 16; i++) {
          await new Promise((resolve) => setTimeout(resolve, 4000))
          if (n !== generation || !tasks.open) return
          const current = await account.session.cnStatus(d, id, state.sha)
          if (n !== generation || !tasks.open) return
          const latest = current?.receipt
          if (review ? latest?.checked !== r.checked : latest && latest.status !== 'pending') {
            detail.textContent = receiptLabel(latest)
            addPostLink(detail, latest)
            $('checkReview').hidden = !(latest?.mode === 'publish' && latest.status === 'submitted')
            return
          }
        }
        detail.textContent += ' 尚无新结果，请稍后刷新。'
      }
    } catch (e) {
      if (n === generation) {
        detail.textContent = e.message
        detail.className = 'hint error'
      }
    }
  }
  $('openTasks').onclick = () => {
    if (!login($('openTasks').onclick)) return
    choices('taskSite', 'cnblogs')
    $('taskSlug').value = slug() || ''
    tasks.showModal()
    if ($('taskSlug').value) lookup()
    else reset()
  }
  function reset() {
    generation++
    $('checkReview').hidden = true
    detail.textContent = ''
  }
  $('outboxHistory').ontoggle = async () => {
    if (!$('outboxHistory').open) return
    const list = $('sentSlugs'),
      d = target('taskSite'),
      session = account.session
    list.textContent = '正在读取…'
    try {
      const slugs = await session.cnSlugs(d)
      if (session !== account.session || !tasks.open || d !== target('taskSite')) return
      list.replaceChildren()
      if (!slugs.length) list.textContent = '没有交付记录。'
      for (const id of slugs) {
        const pick = button(id, () => {
          $('taskSlug').value = id
          $('outboxHistory').open = false
          lookup()
        })
        pick.type = 'button'
        pick.className = 'text'
        list.append(pick)
      }
    } catch (e) {
      list.textContent = e.message
    }
  }
  tasks.onclose = () => {
    reset()
    $('outboxHistory').open = false
    $('sentSlugs').replaceChildren()
  }
  $('taskSite').onchange = () => {
    reset()
    $('outboxHistory').open = false
    $('sentSlugs').replaceChildren()
  }
  $('taskSlug').oninput = reset
  $('taskForm').onsubmit = (e) => {
    e.preventDefault()
    lookup()
  }
  $('checkReview').onclick = () => lookup(true)
}
