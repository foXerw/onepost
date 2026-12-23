// Shared between the downloadable reader and the in-browser ZIP preview.
export function matches(card, options) {
  if (options.kind === 'tags') return card.tags.some((tag) => options.tags.includes(tag))
  if (options.kind === 'manual') return options.slugs.includes(card.slug)
  return options.kind === 'all'
}
export function renderFeed(doc, card, options) {
  const { slug, title, date, tags, summary, body, link } = doc
  if (
    doc.version !== 1 ||
    doc.draft !== false ||
    slug !== card.slug ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    slug.length > 64 ||
    typeof title !== 'string' ||
    typeof date !== 'string' ||
    typeof summary !== 'string' ||
    typeof body !== 'string' ||
    !Array.isArray(tags) ||
    !tags.every((t) => typeof t === 'string') ||
    title !== card.title ||
    summary !== card.summary ||
    date !== card.date ||
    JSON.stringify(tags) !== JSON.stringify(card.tags)
  )
    throw Error('文章与清单不匹配')
  const data = { slug, title, date, tags, summary }
  if (link && typeof link === 'string' && /^https:\/\//.test(link)) data.link = link
  if (options.body === 'full') data.body = body
  if (options.format === 'json')
    return { path: slug + '.json', text: JSON.stringify(data, null, 2) + '\n' }
  const field = { astro: 'description', blog: 'excerpt', hugo: 'summary' }[options.format]
  const head = { title, date, tags, [field]: summary, draft: false }
  if (data.link) head.link = data.link
  const lines = Object.entries(head)
    .map(([k, v]) => k + ': ' + JSON.stringify(v))
    .join('\n')
  return { path: slug + '.md', text: '---\n' + lines + '\n---\n\n' + (data.body ?? summary) + '\n' }
}
