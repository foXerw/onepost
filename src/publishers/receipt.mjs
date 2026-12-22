import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { assert } from '../validation.mjs'

export const digest = (value) => createHash('sha256').update(value).digest('hex')

export function inspect(path) {
  try {
    const s = lstatSync(path)
    assert(!s.isSymbolicLink(), '目标路径包含符号链接')
    return s
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw e
  }
}
export function checkPath(path) {
  const parts = []
  for (let p = resolve(path); p !== dirname(p); p = dirname(p)) parts.push(p)
  for (const p of parts.reverse()) {
    const s = inspect(p)
    if (s) assert(p === path ? s.isFile() : s.isDirectory(), '文件或目录类型不正确 ' + p)
  }
}
export function readLocal(path) {
  checkPath(path)
  const s = inspect(path)
  if (!s) return null
  assert(s.size <= 1100000, '同名文件过大')
  return readFileSync(path)
}
export function putLocal(path, data, mode, previous) {
  checkPath(path)
  mkdirSync(dirname(path), { recursive: true })
  checkPath(path)
  if (previous === null) {
    writeFileSync(path, data, { flag: 'wx', mode })
    return
  }
  const temp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, data, { flag: 'wx', mode })
  try {
    assert(readLocal(path)?.equals(previous), '预检后目标内容发生改变')
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

// Local receipts carry no article text, tokens or URLs. Never adopt an existing
// file simply because it happens to match a first export byte for byte.
export function tracked({ baseDir, key, previous, file, write }) {
  const receipt = join(baseDir, '.onepost', digest(key) + '.sha256')
  const old = readLocal(receipt)
  const intended = Buffer.from(file.text)
  if (previous !== null) {
    if (previous.equals(intended)) return { key, commit: null }
    assert(
      old?.toString() === digest(previous),
      '存在同名文件或上次发布后有人工修改，拒绝覆盖。请核对目标或更换路径。',
    )
  } else {
    assert(!old, '先前发布的文件已被移除，请核对后再发布。')
  }
  return {
    key,
    async commit() {
      const result = await write()
      try {
        putLocal(receipt, digest(intended), 0o600, old)
      } catch {
        throw Error('内容已写入，但本机未能保存版本记录，请核实目标。')
      }
      return result
    },
  }
}
