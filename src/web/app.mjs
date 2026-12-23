import { zipSync, strToU8 } from 'fflate'
import { marked } from 'marked'
import { parseArticle, retarget, plan, createRegistry, validateConfig, presets } from '../index.mjs'
import { assert } from '../validation.mjs'
import { outputImages, assertResolved } from './release-images.mjs'
import { checkReady, setDraft } from '../article.mjs'
import { validateDestination } from '../publishers/github-shared.mjs'
import { accountUI, localReceipts } from './account.mjs'
import { imageUI } from './images.mjs'
import { draftID } from './vault.mjs'
import { publishingUI, repositoryName } from './publish.mjs'
import workflow from '../integrations/cnblogs.yml'
import { validateDelivery } from './delivery.mjs'
import { serviceUI } from './services.mjs'
import defaults from '../../onepost.json'
import sample from '../../article.md'

const $ = (id) => document.getElementById(id)
const el = (tag, text = '', klass = '') => {
  const n = document.createElement(tag)
  n.textContent = text
  n.className = klass
  return n
}
const addIcon = (n, path) => {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  for (const [name, v] of Object.entries({
    viewBox: '0 0 24 24',
    width: '17',
    height: '17',
    'aria-hidden': 'true',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.8',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }))
    svg.setAttribute(name, v)
  const shape = document.createElementNS(ns, 'path')
  shape.setAttribute('d', path)
  svg.append(shape)
  n.prepend(svg)
}
const drawings = {
  photo:
    'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 16l5-5 5 5 3-3 5 5M15 8a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0',
  open: 'M3 19V5h7l2 3h9v3M3 19l3-8h16l-3 8z',
  save: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  box: 'M3 7 12 2l9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  settings:
    'M3 7h5m4 0h9M3 17h9m4 0h5M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  add: 'M12 4v16M4 12h16',
  pen: 'm4 16 12-12 4 4L8 20l-5 1zM14 6l4 4',
  send: 'M21 3 3 10l8 3 3 8 7-18ZM11 13 21 3',
  github:
    'M9 21v-3c-3 1-4-1-4.5-2M15 21v-3.5c0-1-.2-1.5-.8-2 3-.35 5.8-1.5 5.8-6 0-1.2-.45-2.3-1.25-3.15.2-.7.25-1.8-.15-3.15-1.4-.05-2.85.85-3.55 1.3a12 12 0 0 0-6.1 0C8.2 4.05 6.8 3.15 5.4 3.2c-.4 1.35-.35 2.45-.15 3.15A4.5 4.5 0 0 0 4 9.5c0 4.5 2.8 5.65 5.8 6-.6.5-.8 1-.8 2V21',
  library: 'M3 4h4v16H3zM10 4h3v16h-3zM15 5l4-1 3 15-4 1z',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2',
  sync: 'M3 11a9 9 0 0 1 15-5l3 3M21 4v5h-5m5 4a9 9 0 0 1-15 5l-3-3m0 5v-5h5',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
}
document.querySelectorAll('[data-icon]').forEach((n) => addIcon(n, drawings[n.dataset.icon]))
const logos = [
  ['#e9e4ff', '#654ab5', 'm12 2 9 18-9-4-9 4zM12 9v7'],
  ['#e0f1ea', '#25755f', 'm12 2 9 5v10l-9 5-9-5V7zM8 8v8m8-8v8m-8-4h8'],
  ['#fce9dc', '#b75328', 'M5 3h11l3 4v14H5zM9 9h6M9 13h6M9 17h3'],
  ['#dfecfd', '#316698', 'M9 4H7v6l-3 2 3 2v6h2M15 4h2v6l3 2-3 2v6h-2'],
]
const registry = createRegistry()
const types = {
  astro: 'Astro',
  hugo: 'Hugo',
  jekyll: 'Jekyll',
  hexo: 'Hexo',
  markdown: 'Markdown',
  json: 'JSON',
  liveonlyonce: 'LiveOnlyOnce',
  lifefolio: 'LifeFolio',
}
const source = $('source')
let cfg = structuredClone(defaults),
  selected,
  files = [],
  article,
  raw = false,
  dirty = false,
  configDirty = false,
  media,
  publishError,
  needed = [],
  account
function edited(fresh = false) {
  if (account?.paired) account.edit(fresh)
  dirty = !account?.paired
}
const name = (id) => cfg.sites[id].label || id
const button = (label, handler) => {
  const b = el('button', label)
  b.onclick = handler
  return b
}
const special = (type) => ['hosted', 'cnblogs'].includes(type)
const methods = ['github', 'cnblogs', 'hosted']
function channels() {
  const enabled = (type) => Object.values(cfg.sites).some((s) => s.publish?.type === type)
  $('openHub').hidden = !enabled('hosted')
  $('openTasks').hidden = !enabled('cnblogs')
  $('services').hidden = $('openHub').hidden && $('openTasks').hidden
  $('sites').replaceChildren()
  for (const [i, [id, site]] of Object.entries(cfg.sites).entries()) {
    const row = el('label', '', 'channel'),
      txt = el('div'),
      box = el('input')
    const [bg, fg, path] = logos[i % logos.length]
    row.style.setProperty('--tint', bg)
    row.style.setProperty('--ink', fg)
    addIcon(
      row,
      site.format.type === 'hosted'
        ? drawings.library
        : site.format.type === 'cnblogs'
          ? drawings.send
          : path,
    )
    const gh = methods.includes(site.publish?.type)
    const detail = gh
      ? site.publish.repo
      : site.format.type === 'lifefolio'
        ? '私人草稿'
        : site.publish
          ? '命令行'
          : '仅导出'
    const caption =
      site.format.type === 'cnblogs'
        ? '博客园 · ' + (site.format.mode === 'publish' ? '公开审核' : '非公开')
        : (site.format.type === 'hosted' ? '托管库' : types[site.format.type]) + ' · ' + detail
    txt.append(el('strong', name(id)), el('small', caption))
    row.title = gh ? site.publish.repo + ' / ' + site.publish.branch : id
    box.type = 'checkbox'
    box.value = id
    box.onchange = () => {
      try {
        const ids = Array.from(document.querySelectorAll('#sites input:checked'), (n) => n.value)
        source.value = retarget(source.value, ids)
        if (box.checked) selected = id
        edited()
        update()
      } catch (e) {
        update()
        showError(e.message)
      }
    }
    row.append(txt, box)
    $('sites').append(row)
  }
}
function showTokens(parent, tokens) {
  for (const t of tokens) {
    if (t.type === 'space') continue
    if (t.type === 'image') {
      parent.append(media?.preview(t) || el('span', '〔配图 · ' + t.text + '〕'))
      continue
    }
    const tag =
      {
        paragraph: 'p',
        strong: 'strong',
        em: 'em',
        heading: 'h3',
        codespan: 'code',
        code: 'pre',
        blockquote: 'blockquote',
        list_item: 'li',
        br: 'br',
        hr: 'hr',
      }[t.type] || 'span'
    const n = el(t.type === 'list' ? (t.ordered ? 'ol' : 'ul') : tag)
    const children = t.type === 'list' ? t.items : t.tokens
    if (children) showTokens(n, children)
    else n.textContent = t.text || t.raw
    parent.append(n)
  }
}
function view() {
  const preview = $('preview')
  preview.replaceChildren()
  $('tabs').replaceChildren()
  let f = files.find((x) => x.siteId === selected) || files[0]
  selected = f?.siteId
  for (const x of files) {
    const b = button(name(x.siteId), () => {
      selected = x.siteId
      view()
      preview.scrollTop = 0
    })
    b.setAttribute('aria-pressed', String(selected === x.siteId))
    $('tabs').append(b)
    if (selected === x.siteId)
      $('tabs').scrollLeft = Math.max(0, b.offsetLeft - $('tabs').offsetLeft - 60)
  }
  $('mode').disabled = !f?.preview
  $('mode').textContent = !f?.preview ? '源码' : raw ? '看预览' : '看源码'
  $('mode').setAttribute('aria-pressed', String(raw))
  $('path').textContent = f ? f.siteId + '/' + f.path : '暂无输出文件'
  if (!f) {
    preview.append(el('p', article ? '请检查目标站点与配置。' : '请检查 Markdown 原稿。'))
    return
  }
  if (raw || !f.preview) {
    preview.append(el('pre', f.text))
    return
  }
  const { title, subtitle, body } = f.preview
  preview.append(el('div', subtitle, 'meta'), el('h2', title))
  showTokens(preview, marked.lexer(body))
}
function showError(s) {
  $('notice').textContent = s
  $('notice').className = 'error'
}
function update() {
  files = []
  article = null
  $('export').disabled = true
  publishError = ''
  needed = []
  try {
    article = parseArticle(source.value)
    files = plan(article, cfg, registry)
    checkReady(article)
    needed = outputImages(article, files, source.value)
    $('export').disabled = needed.length > 0
    $('notice').className = ''
    $('notice').textContent = needed.length
      ? '一键发布将自动上传 ' + needed.length + ' 张配图。单独导出前请先上传。'
      : '已生成 ' + files.length + ' 份内容预览 · 请核对各站源码'
  } catch (e) {
    publishError = e.message
    showError(e.message)
  }
  for (const box of document.querySelectorAll('#sites input')) {
    box.disabled = !article
    box.checked = !!article?.targets.includes(box.value)
  }
  $('draft').checked = !!article?.draft
  $('draft').disabled = !article
  $('count').textContent =
    (article?.targets.filter((t) => Object.hasOwn(cfg.sites, t)).length || 0) +
    ' / ' +
    Object.keys(cfg.sites).length
  media?.refresh()
  $('stats').textContent = source.value.length + ' 字符'
  view()
}
function download(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const anchor = el('a')
  anchor.download = filename
  anchor.href = url
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
$('export').onclick = () => {
  update()
  if ($('export').disabled) return
  const zip = Object.fromEntries(files.map((f) => [f.siteId + '/' + f.path, strToU8(f.text)]))
  download(zipSync(zip), article.slug + '-onepost.zip', 'application/zip')
}
$('draft').onchange = () => {
  source.value = setDraft(source.value, $('draft').checked)
  edited()
  update()
}
$('mode').onclick = () => {
  raw = !raw
  view()
}
$('save').onclick = () => {
  if (media?.pending()) {
    if (media.backup(article?.slug || 'article')) dirty = false
    return
  }
  download(source.value, (article?.slug || 'article') + '.md', 'text/markdown')
  dirty = false
}
$('open').onclick = () => $('file').click()
$('file').onchange = async (ev) => {
  const file = ev.target.files[0]
  ev.target.value = ''
  if (!file || (dirty && !confirm('当前原稿尚未保存，继续打开另一篇？'))) return
  if (file.size > 500000) {
    alert('原稿最多 500 KB')
    return
  }
  let body = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10)
  const slug =
    file.name
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48)
      .replace(/-$/, '') || 'post-' + local
  if (!/^---[ \t]*\n/.test(body)) {
    const title = (body.match(/^# +(.+)/)?.[1] || file.name.replace(/\.[^.]+$/, '')).trim()
    body =
      '---\nslug: ' +
      slug +
      '\ntitle: ' +
      JSON.stringify(title) +
      '\ndate: ' +
      local +
      '\nsummary: 请填写一句话摘要\ntags: []\ntargets: []\ndraft: true\n---\n\n' +
      body.replace(/^# +[^\n]+\n/, '') +
      '\n'
  } else if (!/^slug\s*:/m.test(body.split(/\n---[ \t]*\n/)[0])) {
    body = body.replace(/^---[ \t]*\n/, '---\nslug: ' + slug + '\n')
  }
  source.value = body
  if (account.paired) edited(true)
  dirty = false
  update()
}
for (const [k, v] of Object.entries(types)) $('format').add(new Option(v, k))
const modal = $('settings')
function setFormat(opts) {
  const type = opts.type,
    preset = presets[type]
  $('format').value = type
  $('advanced').hidden = $('mapping').hidden = $('pattern').hidden = !preset
  $('modeLabel').hidden = !preset || type === 'json'
  $('template').value = opts.path ?? preset?.path ?? ''
  $('fields').value = JSON.stringify(opts.fields ?? preset?.fields ?? {}, null, 2)
  $('body').value = opts.body || 'body'
}
function deliveryFields() {
  const kind = $('delivery').value
  const fixed = special(kind)
  $('formatLabel').hidden = fixed
  $('formatLabel').parentElement.style.gridTemplateColumns = fixed ? 'minmax(0,1fr)' : ''
  $('cnFields').hidden = $('cnSetup').hidden = kind !== 'cnblogs'
  $('hostIntro').hidden = kind !== 'hosted'
  $('branch').readOnly = $('visibility').disabled = fixed
  $('advanced').hidden = $('pattern').hidden = fixed || !presets[$('format').value]
  const isPrivate = $('format').value === 'lifefolio'
  const selector = $('delivery')
  for (const t of methods) selector.querySelector('[value="' + t + '"]').disabled = isPrivate
  if (isPrivate && methods.includes(selector.value)) selector.value = 'export'
  $('remote').hidden = !methods.includes(selector.value)
  $('repoNote').textContent = fixed
    ? '检查仓库以绑定默认分支及仓库身份。'
    : '检查仓库可自动填写默认分支和可见性。'
  $('publisher').textContent = isPrivate
    ? 'LifeFolio 私人草稿只能保存在本地。'
    : selector.value === 'keep'
      ? '保留原有发布设置，仅命令行执行。'
      : ''
}
function forgetCheck() {
  delete $('repo').dataset.checked
  for (const id of ['installLink', 'secretLink']) $(id).removeAttribute('href')
  $('repoNote').className = ''
}
$('delivery').onchange = () => {
  forgetCheck()
  const kind = $('delivery').value
  if (special(kind)) {
    $('branch').value = $('visibility').value = ''
    if (!$('choose').value) {
      if (['', 'hosted', 'cnblogs'].includes($('key').value)) $('key').value = kind
      if (['', '托管库', '博客园'].includes($('label').value))
        $('label').value = kind === 'hosted' ? '托管库' : '博客园'
    }
  }
  $('cnSetup').open = kind === 'cnblogs'
  deliveryFields()
}
function shortcut(kind) {
  setFormat({ type: 'markdown' })
  $('delivery').value = kind
  $('delivery').onchange()
  $('repo').focus()
}
$('hostStart').onclick = () => shortcut('hosted')
$('cnStart').onclick = () => shortcut('cnblogs')
$('subscribers').oninput = $('repo').oninput = () => {
  forgetCheck()
  $('repoNote').textContent = '请核对分支与仓库可见性。'
}
function showSite(id) {
  $('issue').textContent = ''
  $('choose').value = id
  const site = cfg.sites[id]
  $('key').value = id
  $('key').readOnly = !!site
  $('label').value = site?.label || id
  $('remove').hidden = !site || Object.keys(cfg.sites).length === 1
  $('settingsTitle').textContent = site ? '管理站点' : '添加站点'
  $('advanced').open = false
  const target = site?.publish
  const github = methods.includes(target?.type)
  $('shortcuts').hidden = !!site
  forgetCheck()
  $('subscribers').value = target?.notify?.map((x) => x.repo).join(', ') || ''
  $('cnMode').value = site?.format.mode || 'draft'
  $('cnAI').value = site?.format.type === 'cnblogs' ? (site.format.isAigc ? 'yes' : 'no') : ''
  $('cnSetup').open = false
  if (special(target?.type)) $('repo').dataset.checked = JSON.stringify(target)
  $('delivery').querySelector('[value="keep"]').hidden = !target || github
  $('delivery').value = !target ? 'export' : github ? target.type : 'keep'
  $('repo').value = github ? target.repo : ''
  $('branch').value = github ? target.branch : ''
  $('visibility').value = github ? target.visibility : ''
  setFormat(site && !special(site.format.type) ? site.format : { type: 'markdown' })
  deliveryFields()
}
function manage(id) {
  $('choose').replaceChildren()
  for (const k of Object.keys(cfg.sites)) $('choose').add(new Option(name(k) + ' · ' + k, k))
  $('choose').add(new Option('＋ 新建站点', ''))
  showSite(id)
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
const configKey = 'onepost.sites.v1'
function checkConfig(next) {
  validateConfig(next)
  if (next.plugins?.length) throw Error('外部 JS 插件只在命令行加载。此页面不运行第三方脚本。')
  for (const [id, s] of Object.entries(next.sites)) {
    if (special(s.publish?.type) || special(s.format.type)) {
      if (s.format.type !== s.publish?.type) throw Error('托管或博客园发布方式与格式不一致')
      validateDelivery(s.publish)
      for (const other of Object.values(next.sites)) {
        if (other !== s && other.publish?.repo?.toLowerCase() === s.publish.repo.toLowerCase())
          throw Error('托管库和博客园需分别使用独立仓库，不能与其他站点重复')
      }
    }
    if (s.publish?.type === 'github') {
      const { type, ...options } = s.publish
      validateDestination(options)
      if (s.format.type === 'lifefolio') throw Error('LifeFolio 私人草稿不支持远程发布')
    }
    if (!registry.format(s.format.type)) throw Error('未知的内置格式 ' + s.format.type)
    plan({ ...parseArticle(sample), targets: [id] }, next, registry)
  }
  const json = JSON.stringify(next)
  if (/(?:github_pat_|gh[pousr]_)[a-z0-9_]{20,}/i.test(json))
    throw Error('配置中疑似包含令牌，请检查后重试。')
}
function replaceConfig(next, save) {
  checkConfig(next)
  const cloud = save && account?.settings(next.sites)
  cfg = next
  configDirty = false
  if (save && !cloud) {
    const json = JSON.stringify(next)
    try {
      localStorage.setItem(configKey, json)
    } catch {
      configDirty = true
      $('storageNote').textContent = '本机存储不可用，离开前请保存原稿并导出配置。'
    }
  }
  channels()
  update()
}
$('manage').onclick = () => manage(selected || Object.keys(cfg.sites)[0])
$('add').onclick = () => manage('')
$('guide').onclick = () => $('help').showModal()
document.querySelectorAll('.close').forEach((b) => (b.onclick = () => b.closest('dialog').close()))
$('format').onchange = () => {
  setFormat({ type: $('format').value })
  deliveryFields()
}
$('choose').onchange = () => showSite($('choose').value)
$('setup').onsubmit = (e) => {
  e.preventDefault()
  try {
    const id = $('key').value.trim(),
      type = $('format').value
    if (!$('choose').value && Object.hasOwn(cfg.sites, id)) throw Error('标识符已使用')
    const format = { type }
    if (!special($('delivery').value) && presets[type]) {
      format.path = $('template').value.trim()
      format.fields = JSON.parse($('fields').value)
      if (type !== 'json') format.body = $('body').value
    }
    const site = { ...cfg.sites[id], label: $('label').value.trim(), format }
    const kind = $('delivery').value
    if (special(kind)) {
      const checked = JSON.parse($('repo').dataset.checked || 'null')
      if (
        checked?.type !== kind ||
        checked.repo !== $('repo').value.trim() ||
        checked.branch !== $('branch').value ||
        checked.visibility !== $('visibility').value
      )
        throw Error('请先完成仓库检查')
      site.publish = checked
      site.format = { type: kind }
      if (kind === 'cnblogs') {
        if (!$('cnAI').value) throw Error('请选择默认 AI 标识')
        site.format.mode = $('cnMode').value
        site.format.isAigc = $('cnAI').value === 'yes'
      }
    } else if ($('delivery').value === 'github') {
      site.publish = {
        type: 'github',
        repo: repositoryName($('repo').value),
        branch: $('branch').value.trim(),
        visibility: $('visibility').value,
      }
    } else if ($('delivery').value !== 'keep') delete site.publish
    replaceConfig({ ...cfg, sites: { ...cfg.sites, [id]: site } }, true)
    modal.close()
  } catch (e) {
    $('issue').textContent = e.message
  }
}
$('remove').onclick = () => {
  const id = $('choose').value
  if (!id || !confirm('从本地配置移除 ' + name(id) + '？已发布的内容不受影响。')) return
  const next = structuredClone(cfg)
  delete next.sites[id]
  if (article?.targets.includes(id)) {
    source.value = retarget(
      source.value,
      article.targets.filter((t) => t !== id),
    )
    edited()
  }
  replaceConfig(next, true)
  modal.close()
}
$('saveConfig').onclick = () => {
  download(JSON.stringify(cfg, null, 2) + '\n', 'onepost.json', 'application/json')
  configDirty = false
}
$('loadConfig').onclick = () => $('cfgFile').click()
function switchConfig(next) {
  if (!confirm('确认替换本机的整套站点配置？已发布的内容不受影响。')) return
  replaceConfig(next, true)
  manage(Object.keys(cfg.sites)[0])
}
$('resetConfig').onclick = () => switchConfig(structuredClone(defaults))
$('cfgFile').onchange = async (e) => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    if (file.size > 150000) throw Error('配置文件过大')
    switchConfig(JSON.parse((await file.text()).replace(/^\uFEFF/, '')))
  } catch (e) {
    $('issue').textContent = e.message
  }
}
source.value = sample
try {
  const saved = localStorage.getItem(configKey)
  if (saved) {
    replaceConfig(JSON.parse(saved), false)
    source.value = retarget(
      sample,
      parseArticle(sample).targets.filter((t) => Object.hasOwn(cfg.sites, t)),
    )
  }
} catch {
  $('storageNote').textContent = '未能读取本机配置。请检查浏览器存储或导入配置备份。'
}
const initialSource = source.value
const hasOriginal = () => source.value !== initialSource
account = accountUI({
  $,
  el,
  button,
  download,
  editor: {
    checkConfig,
    hasOriginal,
    onIdentity: (preserve) => media?.identity(preserve),
    readPhoto: (ref) => media.readLocal(ref),
    retryPhotos: () => media.retry(),
    source: () => source.value,
    initial: () => ({
      version: 1,
      sites: cfg.sites,
      receipts: localReceipts(),
      history: {},
      drafts: hasOriginal() ? { [draftID()]: { source: source.value, modified: Date.now() } } : {},
    }),
    install(sites, original) {
      const content =
        original ??
        retarget(
          sample,
          parseArticle(sample).targets.filter((t) => Object.hasOwn(sites, t)),
        )
      if (source.value !== content) source.value = content
      replaceConfig({ version: 1, sites }, false)
      dirty = false
      $('storageNote').textContent = '原稿和草稿图片随工作区加密同步。换设备前请确认已同步。'
    },
  },
})
media = imageUI({
  $,
  el,
  button,
  account,
  source,
  edited,
  update,
  showError,
  download,
  repositoryName,
})
serviceUI({
  media,
  $,
  el,
  button,
  download,
  account,
  workflow,
  config: () => cfg,
  slug: () => article?.slug,
})
publishingUI({
  media,
  workflow,
  download,
  account,
  $,
  el,
  button,
  manage,
  finalize(text) {
    const revised = parseArticle(text)
    checkReady(revised)
    const outputs = plan(revised, cfg, registry)
    assertResolved(outputs)
    assert(
      revised.slug === article.slug &&
        outputs.length === files.length &&
        outputs.every(
          (file, i) =>
            file.siteId === files[i].siteId && file.path === files[i].path && !file.private,
        ),
      '目标已更改，请重新确认',
    )
    return outputs
  },
  snapshot: () => {
    update()
    return {
      files,
      cfg,
      article,
      error: publishError,
      needed,
      source: source.value,
      example:
        article?.body === parseArticle(sample).body &&
        article?.summary === parseArticle(sample).summary,
    }
  },
})
source.oninput = () => {
  edited()
  update()
}
window.addEventListener('beforeunload', (e) => {
  if (dirty || configDirty) {
    e.preventDefault()
    e.returnValue = ''
  }
})
channels()
update()
