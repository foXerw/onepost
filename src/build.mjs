import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'

const read = (f) => readFileSync(f, 'utf8')
const reader = await build({
  entryPoints: ['src/integrations/subscribe.mjs'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  target: 'node20',
})
const ui = await build({
  define: { __OP_SUBSCRIBE__: JSON.stringify(reader.outputFiles[0].text) },
  entryPoints: ['src/web/app.mjs'],
  bundle: true,
  write: false,
  minify: true,
  platform: 'browser',
  loader: { '.md': 'text', '.yml': 'text', '.txt': 'text' },
  target: 'es2021',
})
const js = ui.outputFiles[0].text.replaceAll(/<\/script/gi, '<\\/script')
writeFileSync(
  'OnePost.html',
  read('src/web/editor.html')
    .replace('__STYLES__', () => read('src/web/editor.css'))
    .replace('__HASH__', () => createHash('sha256').update(js).digest('base64'))
    .replace(/<script>\s*__SCRIPT__\s*<\/script>/, () => '<script>' + js + '</script>'),
)
await build({
  entryPoints: ['src/cli.mjs'],
  bundle: true,
  minify: true,
  platform: 'node',
  target: 'node20',
  outfile: 'onepost.cjs',
})
const notices = ['yaml/LICENSE', 'fflate/LICENSE', 'marked/LICENSE.md', 'esbuild/LICENSE.md']
writeFileSync(
  'NOTICES.txt',
  notices.map((n) => n + '\n\n' + read('node_modules/' + n).trimEnd()).join('\n\n') + '\n',
)
