export function assert(condition, message) {
  if (!condition) throw new Error(message)
}

export function record(value, name) {
  assert(value && typeof value === 'object' && !Array.isArray(value), name + ' 应为对象')
  return value
}

export function onlyKeys(value, keys, name) {
  for (const key of Object.keys(record(value, name))) {
    assert(keys.includes(key), name + ' 不支持字段 ' + key)
  }
}

export function identifier(s) {
  assert(
    typeof s === 'string' &&
      /^[a-z][a-z0-9-]{0,47}$/.test(s) &&
      !['constructor', 'prototype'].includes(s),
    '无效的站点或插件标识 ' + s,
  )
  safePath(s)
  return s
}

// Shared by the ZIP writer, CLI and plugin API. Forbid non-portable names, Git
// internals, drive letters, traversal and paths interpreted differently on Windows.
export function safePath(path) {
  assert(
    typeof path === 'string' &&
      path.length <= 240 &&
      path === path.normalize('NFC') &&
      path
        .split('/')
        .every(
          (s) =>
            /^[\p{L}\p{N}_-][\p{L}\p{N}._-]{0,127}$/u.test(s) &&
            !s.endsWith('.') &&
            !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(s) &&
            !/^git~[0-9]/i.test(s),
        ),
    '文件路径不安全或无法跨平台使用 ' + path,
  )
  return path
}

export const size = (s) => new TextEncoder().encode(s).byteLength

export function deepFreeze(object) {
  if (!object || typeof object !== 'object' || Object.isFrozen(object)) return object
  Object.freeze(object)
  for (const v of Object.values(object)) deepFreeze(v)
  return object
}

export function httpsURL(input) {
  try {
    const u = new URL(input)
    return u.protocol === 'https:' && !u.username && !u.password
  } catch {
    return false
  }
}
