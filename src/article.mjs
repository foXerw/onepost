import { parseDocument } from 'yaml'
import { marked } from 'marked'
import { assert, identifier, record, deepFreeze, size, httpsURL } from './validation.mjs'

function line(s, key, max = 180) {
  assert(
    typeof s === 'string' && !!s.trim() && s.length <= max && !/[\x00-\x1f]/.test(s),
    key + ' 需填写一行文本，最多 ' + max + ' 字符',
  )
  return s.trim()
}
function day(value, key) {
  assert(
    typeof value === 'string' &&
      /^(19|20|21)\d\d-\d\d-\d\d$/.test(value) &&
      !isNaN(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
    key + ' 请填写有效日期 YYYY-MM-DD',
  )
  return value
}
function split(source) {
  assert(typeof source === 'string' && size(source) <= 500000, '原稿最多 500 KB')
  const parts = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n([\s\S]*)$/)
  assert(parts, '请在原稿开头用两行 --- 包住 YAML 信息。')
  const doc = parseDocument(parts[1], { uniqueKeys: true, stringKeys: true })
  assert(!doc.errors.length && !doc.warnings.length, '请检查 YAML 格式、引号和重复字段。')
  return { doc, body: parts[2].replace(/^\n+|\n+$/g, '') }
}

export function parseArticle(source) {
  const { doc, body } = split(source)
  const data = record(doc.toJS({ maxAliasCount: 0 }), '文章信息')
  assert(body.trim(), '正文不能为空')
  const slug = line(data.slug, 'slug', 64)
  assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug), 'slug 请用小写字母、数字及中间的短横线')
  const {
    targets = [],
    tags = [],
    categories,
    featured,
    updated,
    link,
    cover,
    project,
    stage,
  } = data
  assert(
    Array.isArray(targets) && targets.length <= 32 && new Set(targets).size === targets.length,
    'targets 应为不重复的站点列表，最多 32 个',
  )
  targets.forEach(identifier)
  assert(Array.isArray(tags) && tags.length <= 32, 'tags 应为标签列表，最多 32 项')
  assert(data.draft === undefined || typeof data.draft === 'boolean', 'draft 只能是 true 或 false')
  const article = {
    slug,
    title: line(data.title, 'title'),
    date: day(data.date, 'date'),
    summary: line(data.summary ?? data.excerpt ?? data.description, 'summary', 1000),
    tags: tags.map((t) => line(t, 'tags', 60)),
    draft: data.draft !== false,
    targets,
    body,
  }
  if (featured !== undefined) {
    assert(typeof featured === 'boolean', 'featured 应为布尔值')
    article.featured = featured
  }
  if (categories !== undefined) {
    assert(Array.isArray(categories), 'categories 应为数组')
    article.categories = categories.map((c) => line(c, 'categories'))
  }
  if (updated) article.updated = day(updated, 'updated')
  for (const [k, v] of Object.entries({ link, cover })) {
    if (v) {
      article[k] = line(v, k, 2000)
      assert(httpsURL(article[k]), k + ' 请用不含登录信息的 HTTPS 地址')
    }
  }
  if (project) article.project = line(project, 'project')
  if (stage) article.stage = line(stage, 'stage')
  // Preserve custom fields for explicit mappings only. Never forward all YAML.
  const known = [...Object.keys(article), 'excerpt', 'description', 'targets', 'meta']
  const meta = Object.assign(Object.create(null), record(data.meta ?? {}, 'meta'))
  for (const [k, v] of Object.entries(data)) {
    if (known.includes(k)) continue
    assert(!Object.hasOwn(meta, k), '自定义字段重复 ' + k)
    meta[k] = v
  }
  article.meta = meta
  return deepFreeze(article)
}

export const retarget = (source, keys) => edit(source, 'targets', keys)
export const setDraft = (source, value) => edit(source, 'draft', value)

function edit(source, key, value) {
  const { doc, body } = split(source)
  doc.set(key, value)
  return '---\n' + doc.toString({ lineWidth: 0 }) + '---\n\n' + body + '\n'
}
export function checkRelease(article) {
  assert(
    !JSON.stringify(article).toLowerCase().includes('onepost.invalid/assets/'),
    '有本机图片尚未上传。请打开「图床」确认上传，或移除占位链接。',
  )
  checkReady(article)
}
export function checkReady(article) {
  assert(!article.draft, '草稿可预览。取消草稿状态（draft: false）后才能分发。')
  assert(article.summary !== '请填写一句话摘要', '请填写摘要。')
  assert(article.targets.length, '请选择目标站点。')
  const localToday = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10)
  assert(article.date <= localToday, '尚未到文章日期，暂不分发。')
}
export function checkMarkdown(body) {
  marked.walkTokens(marked.lexer(body), (t) => {
    assert(t.type !== 'html', '请使用标准 Markdown，暂不支持内嵌 HTML。')
    if (t.type === 'image' || t.type === 'link') {
      if (t.type === 'link' && t.href.startsWith('#')) return
      assert(httpsURL(t.href), '图片和外链请使用完整 HTTPS 地址。不会自动上传本地文件。')
    }
  })
}
