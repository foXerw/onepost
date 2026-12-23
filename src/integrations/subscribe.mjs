// This entry point is bundled into a single, dependency-free build step.
import {
  mkdtempSync,
  existsSync,
  readdirSync,
  lstatSync,
  renameSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, basename, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { matches, renderFeed } from './feed.mjs'

const options = ONEPOST_SUBSCRIPTION
const temp = mkdtempSync(join(tmpdir(), 'onepost-'))
const input = process.env.ONEPOST_SOURCE || join(temp, 'repo')
const output = resolve(process.env.ONEPOST_OUTPUT || 'onepost-feed')
const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
const read = (key) => JSON.parse(git('-C', input, 'cat-file', 'blob', key))
const marker = '.onepost-owner'
const owner = options.repo + '@' + options.branch
try {
  if (!process.env.ONEPOST_SOURCE)
    git(
      'clone',
      '--quiet',
      '--bare',
      '--depth=1',
      '--single-branch',
      '--branch',
      options.branch,
      'https://github.com/' + options.repo + '.git',
      input,
    )
  const rev = git('-C', input, 'rev-parse', '--verify', 'HEAD^{commit}').trim()
  const index = read(rev + ':onepost/catalog.json')
  if (index.version !== 1 || !Array.isArray(index.articles)) throw Error('无法读取 OnePost 清单')
  const files = new Map()
  for (const card of index.articles) {
    if (!matches(card, options)) continue
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.slug) || !/^[a-f0-9]{40}$/.test(card.sha))
      throw Error('无效的选稿版本')
    if (
      git(
        '-C',
        input,
        'rev-parse',
        '--verify',
        rev + ':onepost/articles/' + card.slug + '.json',
      ).trim() !== card.sha
    )
      throw Error('清单版本过期')
    const f = renderFeed(read(card.sha), card, options)
    if (files.has(f.path)) throw Error('文章标识重复')
    files.set(f.path, f.text)
  }
  // Replace only unchanged, generated output. Preserve the last good build on any read error.
  const parent = dirname(output)
  mkdirSync(parent, { recursive: true })
  const previous = existsSync(output)
  if (previous) {
    if (!lstatSync(output).isDirectory() || !basename(output)) throw Error('输出路径不安全')
    const records = JSON.parse(readFileSync(join(output, marker), 'utf8'))
    if (
      records.owner !== owner ||
      readdirSync(output).length !== Object.keys(records.files).length + 1
    )
      throw Error('输出目录中有其他文件')
    for (const [path, hash] of Object.entries(records.files)) {
      if (
        !/^[a-z0-9-]+\.(json|md)$/.test(path) ||
        !lstatSync(join(output, path)).isFile() ||
        git('hash-object', '--no-filters', join(output, path)).trim() !== hash
      )
        throw Error('生成文件已被修改，停止替换')
    }
  }
  const stage = mkdtempSync(join(parent, '.onepost-build-'))
  const records = { owner, files: {} }
  for (const [path, text] of files) {
    writeFileSync(join(stage, path), text, { flag: 'wx' })
    records.files[path] = git('hash-object', '--no-filters', join(stage, path)).trim()
  }
  writeFileSync(join(stage, marker), JSON.stringify(records))
  const old = stage + '-old'
  if (previous) renameSync(output, old)
  try {
    renameSync(stage, output)
  } catch (e) {
    if (previous) renameSync(old, output)
    throw e
  }
  if (previous) rmSync(old, { recursive: true })
  console.log('OnePost · ' + rev.slice(0, 12) + ' · ' + files.size + ' 篇')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
