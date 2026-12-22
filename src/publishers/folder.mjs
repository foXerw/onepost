import { join, resolve, dirname } from 'node:path'
import { readdirSync } from 'node:fs'
import { readLocal, putLocal, inspect, tracked } from './receipt.mjs'
import { onlyKeys, assert } from '../validation.mjs'

export function folder({ baseDir, options, file, slug }) {
  onlyKeys(options, ['dir'], 'folder')
  assert(typeof options.dir === 'string' && options.dir.trim(), '请配置 folder.dir')
  const dir = resolve(baseDir, options.dir)
  const path = join(dir, file.path)
  const previous = readLocal(path)
  if (file.format === 'liveonlyonce' && inspect(dir)) {
    assert(
      !readdirSync(dir).some((v) => v.slice(11) === slug && v !== file.path.split('/')[0]),
      '同一瞬间的日期发生改变，请先迁移旧目录。',
    )
    assert(!inspect(dirname(path)) || previous, '目标瞬间目录已存在。')
  }
  return tracked({
    key: 'folder:' + path.toLowerCase(),
    baseDir,
    previous,
    file,
    write() {
      putLocal(path, file.text, file.private ? 0o600 : 0o644, previous)
      return '写入 ' + path
    },
  })
}

export function exportTask(root, file) {
  const path = resolve(root, file.siteId, file.path)
  const prev = readLocal(path)
  assert(
    prev === null || prev.equals(Buffer.from(file.text)),
    '导出目录存在不同版本，请选择新目录。',
  )
  return {
    key: 'export:' + path.toLowerCase(),
    commit: prev
      ? null
      : () => {
          putLocal(path, file.text, 0o600, null)
          return '导出 ' + path
        },
  }
}
