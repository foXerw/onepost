import { formats } from './formats/index.mjs'
import { assert, onlyKeys, record, identifier, safePath, deepFreeze, size } from './validation.mjs'
export { parseArticle, retarget, checkRelease } from './article.mjs'
export { presets } from './formats/index.mjs'

export function createRegistry() {
  const tables = { formats: new Map(Object.entries(formats)), publishers: new Map() }
  function use(plugin) {
    onlyKeys(plugin, ['apiVersion', 'formats', 'publishers', 'name'], '插件')
    assert(plugin.apiVersion === 1, '只支持插件 API v1')
    const pending = []
    for (const [role, items] of Object.entries(tables)) {
      const definitions = record(plugin[role] ?? {}, role)
      for (const [key, func] of Object.entries(definitions)) {
        identifier(key)
        assert(!items.has(key), '插件名称冲突 ' + key)
        assert(typeof func === 'function', key + ' 需要提供函数')
        pending.push(() => items.set(key, func))
      }
    }
    assert(pending.length > 0, '插件未声明任何格式或发布器')
    for (const register of pending) register()
  }
  return {
    use,
    names: () => ({
      formats: [...tables.formats.keys()],
      publishers: [...tables.publishers.keys()],
    }),
    format: (key) => tables.formats.get(key),
    publisher: (key) => tables.publishers.get(key),
  }
}

export function validateConfig(config) {
  onlyKeys(config, ['version', 'plugins', 'sites'], '配置')
  assert(config.version === 1, '需要 version: 1 的 OnePost 配置')
  const plugins = config.plugins ?? []
  assert(
    Array.isArray(plugins) &&
      plugins.every((p) => typeof p === 'string' && p.length > 0) &&
      new Set(plugins).size === plugins.length,
    'plugins 需为不重复的插件路径列表',
  )
  const sites = Object.entries(record(config.sites, 'sites'))
  assert(sites.length && sites.length <= 32, '请配置 1 到 32 个站点')
  for (const [id, site] of sites) {
    identifier(id)
    onlyKeys(site, ['label', 'format', 'publish'], id)
    if (site.label !== undefined)
      assert(
        typeof site.label === 'string' && site.label.trim() && site.label.length <= 48,
        id + ' 的 label 无效',
      )
    identifier(record(site.format, id + '.format').type)
    if (site.publish !== undefined) identifier(record(site.publish, id + '.publish').type)
  }
  return config
}

export function plan(article, config, registry = createRegistry()) {
  validateConfig(config)
  const files = article.targets.map((id) => {
    assert(Object.hasOwn(config.sites, id), '未配置站点 ' + id + '，请检查 targets 或切换配置。')
    const site = config.sites[id]
    const { type, ...opts } = site.format
    const format = registry.format(type)
    assert(format, '未加载格式 ' + type)
    const file = format({ article, siteId: id, options: deepFreeze(structuredClone(opts)) })
    assert(!file?.then, '格式函数应同步返回结果')
    onlyKeys(file, ['path', 'text', 'private', 'preview'], '格式返回值')
    safePath(file.path)
    assert(
      typeof file.text === 'string' && size(file.text) > 0 && size(file.text) <= 1000000,
      '输出应为 1 到 1000000 字节的文本',
    )
    if (file.private !== undefined)
      assert(typeof file.private === 'boolean', 'private 必须为布尔值')
    if (file.preview !== undefined) {
      onlyKeys(file.preview, ['title', 'body', 'subtitle'], 'preview')
      assert(
        ['title', 'body'].every((k) => typeof file.preview[k] === 'string'),
        '预览需要 title 和 body',
      )
    }
    return deepFreeze({ ...file, siteId: id, format: type })
  })
  assert(files.reduce((n, f) => n + size(f.text), 0) <= 16000000, '总输出过大，请减少目标数量')
  return files
}
