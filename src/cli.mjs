#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { readFileSync } from 'node:fs'
import { loadWorkspace, run } from './node.mjs'

const help = `OnePost · Markdown publishing
  onepost article.md [--config onepost.json] [--only journal,feed] [--show]
  onepost article.md --config onepost.json --out ./out
  onepost article.md --config onepost.local.json --publish
  onepost --config onepost.json --list

  --trust-plugins  加载你已审查的外部 JS 插件（以当前用户的权限运行）
  --show           预览所选文件的完整内容
  --out            导出文件到本地，按站点分目录
  --publish        执行已配置的发布器。默认为只预览，不提交。`

async function main() {
  const bool = { type: 'boolean' },
    string = { type: 'string' }
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: string,
      only: string,
      out: string,
      publish: bool,
      help: bool,
      list: bool,
      show: bool,
      'trust-plugins': bool,
    },
  })
  if (v.help || (!positionals.length && !v.list && !v.publish && !v.out)) {
    console.log(help)
    return
  }
  if (
    positionals.length !== (v.list ? 0 : 1) ||
    (v.out !== undefined && v.publish) ||
    ((v.show || v.list) && (v.out !== undefined || v.publish))
  )
    throw Error(help)
  if ((v.publish || v['trust-plugins']) && !v.config)
    throw Error('发布和加载插件需要显式传入 --config 文件')
  const workspace = await loadWorkspace(v.config ?? 'onepost.json', {
    trustPlugins: v['trust-plugins'],
  })
  if (v.list) {
    console.log(workspace.registry.names())
    for (const [key, site] of Object.entries(workspace.config.sites)) {
      console.log(key + ' · ' + site.format.type + ' → ' + (site.publish?.type || '仅导出'))
    }
    return
  }
  const mode = v.publish ? 'publish' : v.out !== undefined ? 'export' : 'preview'
  const { article, files, results } = await run(readFileSync(positionals[0], 'utf8'), workspace, {
    mode,
    out: v.out,
    only: v.only?.split(','),
  })
  console.log(article.title + ' · ' + article.date + (article.draft ? ' · 草稿' : ''))
  for (const f of files) {
    console.log(f.siteId + ' → ' + f.path + (f.private ? ' · 私密' : ''))
    if (v.show) console.log(f.text)
  }
  if (mode === 'preview') console.log('仅预览，不执行发布器。')
  for (const r of results) {
    console.log(r.siteId + ' [' + r.status + '] ' + r.message)
    if (r.status === 'failed') process.exitCode = 1
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
