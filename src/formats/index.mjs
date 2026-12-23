import { stringify } from 'yaml'
import { assert, record, onlyKeys } from '../validation.mjs'
import { checkMarkdown } from '../article.mjs'

const base = { title: 'title', date: 'date', tags: 'tags' }
const classic = { ...base, description: 'summary', draft: 'draft' }
export const presets = {
  astro: { path: 'src/content/blog/{slug}.md', fields: classic },
  hugo: {
    path: 'content/posts/{slug}.md',
    fields: { ...base, summary: 'summary', draft: 'draft' },
  },
  jekyll: {
    path: '_posts/{date}-{slug}.md',
    fields: { ...base, excerpt: 'summary' },
    defaults: { layout: 'post' },
  },
  hexo: {
    path: 'source/_posts/{slug}.md',
    fields: { ...base, description: 'summary', categories: 'categories' },
  },
  markdown: { path: 'posts/{slug}.md', fields: classic },
  json: {
    path: 'posts/{slug}.json',
    fields: { slug: 'slug', ...base, summary: 'summary', body: 'body' },
  },
}

function interpolate(template, a) {
  const [year, month, day] = a.date.split('-')
  const vars = { slug: a.slug, date: a.date, year, month, day }
  assert(typeof template === 'string' && template.includes('{slug}'), 'path 需要包含 {slug}')
  return template.replace(/\{([^{}]+)\}/g, (_, k) => {
    assert(Object.hasOwn(vars, k), '未知路径变量 ' + k)
    return vars[k]
  })
}
function mapFields(fields, a) {
  const result = Object.create(null)
  for (const [key, ref] of Object.entries(record(fields, 'fields'))) {
    assert(
      /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(key) && !['constructor', 'prototype'].includes(key),
      '无效的字段名 ' + key,
    )
    assert(typeof ref === 'string', '字段映射应指向原稿字段')
    const custom = ref.startsWith('meta.')
    const name = custom ? ref.slice(5) : ref
    assert(
      custom
        ? /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name)
        : [
            'title',
            'date',
            'tags',
            'slug',
            'summary',
            'draft',
            'categories',
            'featured',
            'cover',
            'updated',
            'link',
            'stage',
            'project',
            'body',
          ].includes(name),
      '未知字段 ' + ref + '，自定义字段请使用 meta.字段名',
    )
    const src = custom ? a.meta : a
    if (Object.hasOwn(src, name)) result[key] = src[name]
  }
  return result
}
function template(type, { article: a, options: o }) {
  const json = type === 'json'
  onlyKeys(o, json ? ['path', 'fields'] : ['path', 'fields', 'body'], '格式配置')
  const preset = presets[type]
  const path = interpolate(o.path ?? preset.path, a)
  const fields = { ...preset.defaults, ...mapFields(o.fields ?? preset.fields, a) }
  const mode = o.body ?? 'body'
  assert(['summary', 'body'].includes(mode), 'body 请选 body 或 summary')
  const body = a[mode]
  if (json) return { path, text: JSON.stringify(fields, null, 2) + '\n' }
  if (mode === 'body') checkMarkdown(body)
  const head = stringify(fields, { lineWidth: 0 })
  return {
    path,
    text: '---\n' + head + '---\n\n' + body + '\n',
    preview: { title: a.title, body, subtitle: [a.date, ...a.tags].join('  ·  ') },
  }
}

// The delivery envelope intentionally excludes targets, arbitrary metadata and credentials.
function delivery(kind, { article: a, options }) {
  const cn = kind === 'cnblogs'
  onlyKeys(options, cn ? ['mode', 'isAigc'] : [], kind)
  if (cn)
    assert(
      ['draft', 'publish'].includes(options.mode) && typeof options.isAigc === 'boolean',
      '请选择博客园可见范围和 AI 标识',
    )
  checkMarkdown(a.body)
  const { slug, title, date, summary, tags, body, draft } = a
  const doc = { version: 1, slug, title, date, summary, tags, body, draft }
  if (cn) {
    doc.mode = options.mode
    doc.isAigc = a.meta?.isAigc ?? options.isAigc
    assert(typeof doc.isAigc === 'boolean', 'meta.isAigc 请填 true 或 false')
  } else if (a.link) doc.link = a.link
  const text = JSON.stringify(doc, null, 2) + '\n'
  assert(
    !/github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[a-zA-Z0-9_]{20,}/.test(text),
    '内容中疑似包含访问令牌',
  )
  const subtitle = cn
    ? '博客园 · ' +
      (doc.mode === 'draft' ? '非公开' : '提交公开审核') +
      (doc.isAigc ? ' · AI 生成' : ' · 未标识 AI')
    : '托管库 · ' + tags.join(' · ')
  return {
    path: 'onepost/' + (cn ? 'outbox' : 'articles') + '/' + slug + '.json',
    text,
    preview: { title, body, subtitle },
  }
}
export const formats = {
  hosted: (ctx) => delivery('hosted', ctx),
  cnblogs: (ctx) => delivery('cnblogs', ctx),
  ...Object.fromEntries(Object.keys(presets).map((name) => [name, (ctx) => template(name, ctx)])),
  liveonlyonce({ article: a, options }) {
    onlyKeys(options, [], 'liveonlyonce')
    const moment = {
      date: a.date,
      title: { zh: a.title },
      description: { zh: a.summary },
      pinned: false,
    }
    return {
      path: a.date + '-' + a.slug + '/moment.yaml',
      text: stringify(moment, { lineWidth: 0 }),
      preview: { title: a.title, body: a.summary, subtitle: a.date + ' · 文字瞬间' },
    }
  },
  lifefolio({ article: a, options }) {
    onlyKeys(options, [], 'lifefolio')
    assert(a.slug.length <= 48, 'LifeFolio 要求 slug 不超过 48 字符')
    const data = {
      format: 'OnePost/1',
      slug: a.slug,
      title: a.title,
      date: a.date,
      project: a.project || '',
      stage: a.stage || '',
      body: a.summary,
      link: a.link || '',
      draft: true,
    }
    return {
      path: a.slug + '.onepost.json',
      text: JSON.stringify(data, null, 2) + '\n',
      private: true,
      preview: {
        title: a.title,
        body: a.summary,
        subtitle: [a.date, '仅草稿', data.project, data.stage].filter(Boolean).join(' · '),
      },
    }
  },
}
