import { marked } from 'marked'
import { assert } from '../validation.mjs'
import { refs } from './image-hosts.mjs'

// Work from the actual outputs. An excerpt-only site must never publish an
// unused body photo, and a code example must never authorize a file upload.
export function outputImages(article, files, source) {
  const output = files.map((f) => f.text).join('\n')
  if (!/onepost\.invalid\/assets\//i.test(output)) return []
  const allowed = new Set([article.cover])
  for (const body of [article.body, article.summary]) {
    marked.walkTokens(marked.lexer(body), (token) => {
      if (token.type === 'image') allowed.add(token.href)
    })
  }
  const selected = refs(output)
  const local = new Set(refs(source))
  assert(
    selected.every((ref) => allowed.has(ref) && local.has(ref)) &&
      !/onepost\.invalid\/assets\//i.test(
        output.replace(
          /https:\/\/onepost\.invalid\/assets\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)\b/g,
          '',
        ),
      ),
    '输出中有无法识别的草稿图片。请检查图片语法、封面和占位链接。',
  )
  return selected
}
export function assertResolved(files) {
  assert(
    files.every((f) => !/onepost\.invalid\/assets\//i.test(f.text)),
    '仍有未替换的图片，已停止提交',
  )
}
