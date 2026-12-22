import { createRequire } from 'node:module'
import { dirname, resolve, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { createRegistry, validateConfig, plan, parseArticle, checkRelease } from './index.mjs'
import { assert, deepFreeze } from './validation.mjs'
import { folder, exportTask } from './publishers/folder.mjs'
import { github } from './publishers/github.mjs'

export async function loadWorkspace(filename, { trustPlugins = false } = {}) {
  const configPath = resolve(filename)
  const baseDir = dirname(configPath)
  const config = validateConfig(JSON.parse(readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')))
  const registry = createRegistry()
  registry.use({ apiVersion: 1, publishers: { folder, github } })
  for (const entry of config.plugins || []) {
    assert(trustPlugins, '配置包含第三方可执行代码。审查插件及依赖后再传入 --trust-plugins。')
    let file
    if (entry.startsWith('./') || entry.startsWith('../')) {
      file = resolve(baseDir, entry)
    } else {
      assert(
        /^(?:@[a-z0-9_-]+\/)?onepost-plugin-[a-z0-9-]+$/.test(entry),
        '只能加载相对文件或已安装的 onepost-plugin-* 包',
      )
      file = createRequire(configPath).resolve(entry)
    }
    assert(['.js', '.mjs', '.cjs'].includes(extname(file)), '插件必须为 JS 模块')
    const mod = await import(pathToFileURL(file).href)
    registry.use(mod.default)
  }
  return { baseDir, config: deepFreeze(config), registry }
}

export async function run(source, workspace, { mode = 'preview', out, only } = {}) {
  assert(['preview', 'export', 'publish'].includes(mode), '不支持的模式')
  const { baseDir, config, registry } = workspace
  let article = parseArticle(source)
  if (only) {
    assert(
      only.length &&
        new Set(only).size === only.length &&
        only.every((s) => article.targets.includes(s)),
      '--only 只能缩小原稿的 targets 范围',
    )
    article = deepFreeze({ ...article, targets: [...only] })
  }
  if (mode !== 'preview') checkRelease(article)
  const files = plan(article, config, registry)
  const results = []
  if (mode === 'preview') return { article, files, results }
  const keys = new Set(),
    jobs = []
  // Validate the whole batch before calling commit on any destination.
  for (const file of files) {
    const { siteId } = file
    try {
      let task
      if (mode === 'export') {
        assert(typeof out === 'string' && out.trim(), '请填写导出目录')
        task = exportTask(out, file)
      } else {
        const settings = config.sites[siteId].publish
        assert(settings, '缺少 publish 配置。可以先用 --out 导出。')
        const { type, ...options } = settings
        assert(!file.private || type === 'folder', '私有草稿只能写入自己指定的本地目录')
        const prepare = registry.publisher(type)
        assert(prepare, '没有注册发布插件 ' + type)
        task = await prepare({
          siteId,
          file,
          slug: article.slug,
          baseDir,
          options: deepFreeze(options),
        })
      }
      assert(
        task &&
          typeof task.key === 'string' &&
          task.key.trim() &&
          (task.commit === null || typeof task.commit === 'function'),
        '发布插件应返回 key 及 commit 函数或 null',
      )
      assert(!keys.has(task.key), '同一批次内有重复目标位置')
      keys.add(task.key)
      jobs.push({ siteId, task })
    } catch (e) {
      throw Error(siteId + ' 预检失败。' + e.message)
    }
  }
  for (const { siteId, task } of jobs) {
    try {
      if (!task.commit) results.push({ siteId, status: 'unchanged', message: '内容相同，跳过' })
      else results.push({ siteId, status: 'written', message: String(await task.commit()) })
    } catch (e) {
      results.push({ siteId, status: 'failed', message: e.message || '发布失败' })
    }
  }
  return { article, files, results }
}
