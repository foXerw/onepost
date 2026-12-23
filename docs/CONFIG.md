# OnePost 配置手册

## 原稿和站点分开保存

文章使用 UTF-8 Markdown，开头用两行 `---` 包住 YAML。可以复制 [article.md](../article.md) 起步。站点设置放在单独的 JSON 文件。一个项目可以有多套配置，建议实际部署使用独立的私人工作目录。

| 原稿字段 | 说明 |
| --- | --- |
| `slug` | 长期保留的文章标识。最多 64 位小写英文字母、数字与中间的短横线。改名会生成新的路径 |
| `title`、`date` | 标题和 YYYY-MM-DD 发布日期。未来日期不会立即发布 |
| `summary` | 一句话摘要，最多 1000 字符。兼容 `excerpt` 或 `description` |
| `targets` | 站点标识符列表。最多 32 个，必须出现在配置中。支持 `--only` 在此范围内选择一部分 |
| `draft` | 只有显式填写布尔值 `false` 才能导出或发布。缺省按草稿处理 |
| `tags`、`categories` | 可选的文字列表 |
| `updated`、`featured`、`cover` | 可选更新日期、布尔值、HTTPS 封面地址 |
| `project`、`stage`、`link` | 项目、阶段和 HTTPS 作品地址。通用预设默认不输出 |
| `meta` | 自定义字段，如 `meta: { author: River }`。未识别的顶层字段也会放到这里。通过 `meta.author` 显式选择 |

原稿最多 500 KB。全文模式按标准 Markdown 检查内嵌 HTML、链接和图片，推荐使用完整 HTTPS 地址。文本校验不能替代目标博客自己的 HTML 安全处理。

## 定义站点

`version` 目前固定为 1。`sites` 包含 1–32 个站点，以小写字母开头，使用字母、数字和短横线命名。`label` 在编辑器中显示。每个站点需要 `format`，按需增加 `publish`。

```json
{
  "version": 1,
  "sites": {
    "garden": {
      "label": "我的花园",
      "format": {
        "type": "markdown",
        "path": "articles/{year}/{slug}.md",
        "fields": { "title": "title", "posted": "date", "author": "meta.author" },
        "body": "body"
      },
      "publish": { "type": "folder", "dir": "./out/garden" }
    }
  }
}
```

路径模板必须包含 `{slug}`。还可使用 `{date}`、`{year}`、`{month}`、`{day}`。请使用正斜线、字母、数字、短横线、下划线或文件后缀，避免隐藏目录和设备名。映射写成「站点字段 → 原稿字段」，缺失的可选值会跳过。提供 `fields` 时，请列全需要保留的字段。

| 格式 | 默认输出 | 备注 |
| --- | --- | --- |
| `astro` | `src/content/blog/{slug}.md` | 摘要映射到 description，可修改以匹配集合 schema |
| `hugo` | `content/posts/{slug}.md` | YAML 文件头，保留 summary |
| `jekyll` | `_posts/{date}-{slug}.md` | 默认使用 layout 为 post，摘要字段为 excerpt |
| `hexo` | `source/_posts/{slug}.md` | 可选 categories |
| `markdown` | `posts/{slug}.md` | 同样支持自定义 YAML 文件头 |
| `json` | `posts/{slug}.json` | 只序列化映射的字段，默认带正文 |
| `liveonlyonce` | `{date}-{slug}/moment.yaml` | 中文标题与摘要，纯文字瞬间 |
| `lifefolio` | `{slug}.onepost.json` | 私人草稿，slug 最多 48 字符，仅允许 folder 作为发布器 |

前五种格式可以设置 `body: "summary"` 将正文换成摘要。JSON 直接使用 `fields` 决定保留哪些内容。内置模板是常见目录约定，使用前请核对自己的主题、内容模型和构建命令。

## 托管与平台发布

在网页点「添加站点」选择 [托管库](HOSTING.md) 或 [博客园](CNBLOGS.md)。这两种方式的 format.type 和 publish.type 必须一致，分别为 `hosted` 和 `cnblogs`。检查仓库后会绑定默认分支、可见性和数字 ID。托管设置可包含 notify 站点列表。博客园格式包含 mode（draft 或 publish）和 isAigc 布尔值。请通过网页配置，导出文件不包含平台密钥。命令行可生成相应 JSON 文件，内置的平台投递、订阅管理和回执查询由网页执行。

## 网页发布

在「管理站点」将发布方式改成「GitHub 仓库」，网页与命令行共用 `publish` 的 `type`、`repo`、`branch`、`visibility` 字段。网页可以导入和导出这份配置。GitHub 令牌只在「连接 GitHub」中输入。网页和命令行各自维护版本记录，单独导入配置不会接管旧文件。网页可通过[加密同步](SYNC.md)在设备间传递原稿、站点和发布记录。详见[网页发布指南](GITHUB.md)。

## 命令行预览与交付

在解压目录执行 `node onepost.cjs --help`。可选用 `npm ci` 后运行 `npm link`，在终端使用 `onepost` 命令。

```sh
node onepost.cjs --config onepost.json --list
node onepost.cjs article.md --show
node onepost.cjs article.md --only garden,feed --out ./out
```

- 不给任何写入参数时只预览。`--show` 打印完整输出，可能包含私人内容。请注意终端日志。
- `--out` 导出到相对工作目录，按站点分开。已有不同内容时拒绝覆盖，不调用发布器。
- `--publish` 要求显式传入 `--config`。所有选中的站点都需要发布器。路径相对于配置文件所在目录解析，配置里可以指向别的目录。只使用可信配置，注意本地目录也可能由 Web 服务器公开。
- `folder` 把文件直接放入指定的 `dir`。选择博客源码根目录时，让模板的 `path` 自带内容子目录，避免重复。不要把私密稿件输出到公开站点根目录。
- `github` 通过 GitHub CLI 向已有仓库的指定分支提交文件。先在本机登录 `gh`，确保账号能读仓库、分支和目录树并能写入内容。请用最小权限，只授权自己的目标仓库。仓库可以是公开或私有，实际状态必须匹配 `visibility`。超大目录树无法完整核对时会停止。分支规则仍然有效。
- [GitHub 配置样例](../examples/sites/github.example.json) 中的仓库地址是占位符。复制为 `site.local.json` 并修改。先用 `--show` 检查，再显式使用 `--publish`。命令行直接提交到指定分支，不创建 PR，也不会替你配置构建部署。

## 命令行更新与恢复

首次写入后，内置发布器在配置旁的 `.onepost/` 保存按目标区分的摘要记录。保留该目录，有助于在后续更新时识别外部修改。它不含文章正文，也无法替代原稿备份。不要让多人同时发布同一个目标。

相同内容直接跳过。不同内容只有在远程或本地文件仍匹配上次写入记录时才会更新。未接管的文件、手工修改、记录丢失和已删除的受管文件都会触发保护。请先对照现有文件和 Git 历史，保留需要的修改，再选择另一个输出位置或手动迁移。旧原型生成的文件也按现有文件保护。

预检失败会取消整批提交。执行中部分失败时，成功项会保留，进程返回非零状态。先核对实际效果，再用 `--only` 重试。改路径、改 slug 或取消勾选不会删除已有内容。发布到 GitHub 的内容和提交身份可能留在 Git 历史中。

## 旧原型迁移

把现有原稿配合 [examples/legacy/onepost.json](../examples/legacy/onepost.json) 使用。离线编辑器先导入该配置，再打开旧稿。CLI 示例采用本地导出，不需要凭据。

```sh
node onepost.cjs examples/legacy/article.md --config examples/legacy/onepost.json --out ./out
```

为每个要发布的站点单独添加 `publish`。原来的 `--moments` 和 `--inbox` 目录分别迁移为对应站点的 `folder.dir`。博客仓库、分支、可见性需自己声明，原型作者的地址不会作为默认值。

LifeFolio 仍通过独立离线收稿页接收单篇草稿，不能在「完整备份」中导入。已有收稿页可以继续使用。要重建收稿页，请取 [LifeFolio 兼容版本](https://github.com/foXerw/lifefolio/tree/702d58c1129499d51e4d4bd2997b82dc22235142) 的 `index.html`，再运行以下命令。代码只生成新的离线副本。

```sh
node examples/legacy/build-inbox.mjs path/to/lifefolio/index.html LifeFolio-Inbox.html
```

## 图片与图床

[配置图片仓库、自建服务或第三方接口](IMAGES.md)。开启私有同步后，草稿图片随原稿加密同步。一键发布时自动上传所选站点实际引用的图片，正式地址写回原稿。图床配置和令牌仅留在当前设备。
