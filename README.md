<h1 align="center">OnePost</h1>
<p align="center"><strong>Write once, publish everywhere.</strong></p>
<p align="center">
  <a href="https://foxerw.github.io/onepost/"><strong>打开在线编辑器</strong></a> ·
  <a href="https://github.com/foXerw/onepost/archive/refs/heads/main.zip">下载编辑器和源码</a> ·
  <a href="docs/IMAGES.md">图片与图床</a> ·
  <a href="docs/HOSTING.md">托管与订阅</a> ·
  <a href="docs/CNBLOGS.md">博客园</a> ·
  <a href="docs/SYNC.md">跨设备同步</a> ·
  <a href="docs/GITHUB.md">网页发布</a> ·
  <a href="docs/PLUGINS.md">插件开发</a> ·
  <a href="docs/CONFIG.md">配置手册</a> ·
  <a href="docs/EN.md">English</a>
</p>

OnePost 是一款本地优先的 Markdown 一稿多发工具。在浏览器里写一篇文章，勾选托管库、博客园和自己的 GitHub 博客，一次确认发布。你可以让个人博客收到全文、动态页收到摘要，也可以离线导出或通过插件接入自建 CMS。

![同时勾选托管库与博客园，左侧是原稿，右侧是当前站点的预览](docs/services.png)

## 可选的 GitHub App 共享登录

按 [Cloudflare 免费额度部署教程](https://github.com/foXerw/picmoor/blob/main/auth/cloudflare/README.md)或 [Docker 自托管教程](https://github.com/foXerw/picmoor/blob/main/auth/README.md)部署后，LifeFolio、OnePost 和 PicMoor 可在同一浏览器共享一次 GitHub 登录。打开 GitHub 连接窗口，点击「GitHub 登录与授权」，在账号中心保存权限，再回到应用选择「使用此账号」。为私有同步、发布目标和图床分别勾选所需仓库。若要管理同一个图床，请同时为 PicMoor 勾选该公开仓库。本地加密口令仍需单独输入。

共享服务代管短期凭证并转发仓库请求。Docker 版使用进程内存，Cloudflare 版将凭证加密后存入 Durable Objects。请只使用可信的部署。原有在线版和离线文件继续使用细粒度令牌，无需部署此服务。[English setup guide](https://github.com/foXerw/picmoor/blob/main/auth/README.en.md)

## 选择文章的去向

在「添加站点」配置一次，之后勾选需要的目标即可。可以在同一批次中混合使用。

| 目标 | 首次配置 | 日常操作 |
| --- | --- | --- |
| [托管库](docs/HOSTING.md) | 绑定独立的内容仓库。各网站安装一份按规则生成的订阅脚本 | 发布或撤回文章，自动更新清单，可通知站点重新构建 |
| [博客园](docs/CNBLOGS.md) | 在自己的私有交付仓库安装配套工作流，添加 CNBLOGS_PAT 密钥 | 选择非公开或公开审核，网页自动发起任务，直接查询回执 |
| [GitHub 仓库](docs/GITHUB.md) | 选择博客、分支、格式与路径 | 按站点分别生成文件，直接提交到指定分支 |

托管和博客园交付都只处理勾选后明确确认的文章。两者使用独立仓库，与[加密私稿](docs/SYNC.md)分开。博客园当前每个 slug 创建一次，修改已经提交的文章请使用博客园后台。

## 插图和图床

在电脑上粘贴截图，手机打开同一篇原稿就能继续写。启用[私有仓库同步](docs/SYNC.md)后，草稿图片在浏览器里逐张加密。写作、同步和预览不会把图片发到公开图床。

在发布设备上配置一次「图床」。点「发布文章」，核对本次要公开的缩略图和目标。点「一键发布」后，OnePost 自动上传所选站点实际用到的配图，把正式链接写回 Markdown，再同步更新后的原稿。只发纯文字摘要时，正文截图仍然保密。

- **没有服务器**可以使用自己已初始化的 GitHub 公开仓库，支持自定义目录和访问前缀。
- **已有图床**可以连接 [PicMoor](https://github.com/foXerw/picmoor) 或支持 multipart 表单与 JSON 返回值的 HTTPS 上传接口。

**查看配图引用**。使用 GitHub 图床或新版自建 PicMoor，在「图床」面板打开管理后台。发布后可以从图片查到文章，也可以从文章查看全部配图。换图后重新发布会更新引用，托管文章撤回后会解除对应记录。轻量模式的引用索引公开，私有目标只登记编号和图片路径。[打开 PicMoor](https://foxerw.github.io/picmoor/) · [登记规则和隐私范围](docs/IMAGES.md#查看哪些文章用了这张图)

图片公开范围独立于文章。即使选择私有站点，传到公开图床的图片也能被访问。未启用同步时，请在离开前保存草稿 ZIP。[配置方法与隐私说明](docs/IMAGES.md)

## 从浏览器发布到 GitHub

直接打开 [OnePost 在线版](https://foxerw.github.io/onepost/)，即可写作、预览和发布。也可以下载[独立网页](https://github.com/foXerw/onepost/raw/refs/heads/main/OnePost.html)或解压[项目 ZIP](https://github.com/foXerw/onepost/archive/refs/heads/main.zip)，用浏览器打开 `OnePost.html`。下载后可离线编辑、预览和导出。发布到 GitHub 需要联网，无需安装 Node.js、Git 或命令行工具。

1. **连接 GitHub**。使用[细粒度令牌](https://github.com/settings/personal-access-tokens/new)，只授权需要的博客、图片和私有同步仓库，为 Contents 授予读写权限。
2. **管理站点**。选择已有站点或添加站点，发布方式选「GitHub 仓库」。填写仓库名或网址，点「检查仓库」读取默认分支和可见性。核对输出路径，点「应用修改」。
3. **写作与预览**。点「打开原稿」载入 Markdown，补齐文章信息。勾选本次的站点，点「看源码」逐站核对，完成后取消「草稿」。
4. **发布文章**。核对仓库、分支、文件路径和公开范围，点「一键发布」。各站单独显示提交结果和链接。发生部分失败时可以只重试失败站点。

<img src="docs/publish.png" alt="在发布前核对两个 GitHub 仓库与各自的文件路径" width="760">

浏览器直接请求 GitHub API。默认仅当前页面使用令牌，原稿请自行保存。了解[权限、更新保护和常见问题](docs/GITHUB.md)。

## 在电脑上写，在手机上接着发布

打开「连接 GitHub」，按需勾选「在这台设备加密记住令牌」和「同步到自己的 GitHub 私有仓库」。各设备首次授权后，用同一个加密口令解锁。电脑和手机可以分别使用自己的访问令牌。

- 原稿库、草稿图片、站点配置、文件版本与发布记录会在浏览器中加密，再同步到个人私有仓库。令牌仅在本机加密保存。
- 可以手动同步，或选择停笔 15 秒后自动同步。发布仍需自己确认。
- 同一篇文章出现并发修改时，保留冲突副本。切换设备前请确认显示「已同步」。

[首次设置、换设备与恢复指南](docs/SYNC.md)

![OnePost 加密工作区](docs/workspace.png)

<details><summary>查看站点配置与手机界面</summary>

<img src="docs/add-site.png" alt="设置 GitHub 仓库" width="480"> <img src="docs/mobile.png" alt="手机发布界面" width="240">

</details>

## 离线导出

打开内置示例或自己的文章。选择站点后可以在「管理站点」自定义格式、字段映射和输出路径。如输出包含未公开的本机图片，请先到「图床」点「单独公开上传」。确认内容并取消草稿状态后，点「导出 ZIP」即可按站点分目录下载，不会向仓库提交文件。通过「导出配置」备份所有站点，下次可以在另一台设备导入。

## 命令行示例 · 让两个博客共用一份 Markdown

把项目中的 [examples/sites](examples/sites) 当作起点。站点名称由你决定，原稿只引用配置中的标识符。

```markdown
---
slug: morning-walk
title: 清晨六点，我重新认识了这条街
date: 2026-05-16
summary: 用一个小时走完每天八分钟的路。
tags: [散步, 摄影]
meta: { author: River }
targets: [writing, updates]
draft: false
---

花店的卷帘门刚拉开一半。
```

使用 Node.js 20.19 或更新版本，在解压目录运行下列命令。随附的 `onepost.cjs` 已打包依赖。

```sh
node onepost.cjs examples/sites/article.md --config examples/sites/onepost.json --show
node onepost.cjs examples/sites/article.md --config examples/sites/onepost.json --publish
```

第一条命令显示文件内容。第二条使用两个本地目录作为目标，不会联网。

| 目标 | 输出位置 | 内容 |
| --- | --- | --- |
| `writing` | `examples/sites/out/blog/articles/2026/morning-walk.md` | 全文，带标题、发布日期、标签、摘要与作者 |
| `updates` | `examples/sites/out/updates/posts/morning-walk.json` | 仅标识符和一句话摘要 |

重复运行会跳过相同内容。改稿后重新运行会更新由当前工作区管理的文件。手动修改过的目标文件受保护。各站独立提交，部分失败时可加 `--only updates` 只重试该站。

## 接入自己的站点

| 需求 | 做法 |
| --- | --- |
| Astro、Hugo、Jekyll、Hexo | 从内置预设开始，按主题调整目录和字段 |
| 其他 Markdown 博客或 JSON 数据源 | 在编辑器或 [JSON 配置](examples/sites/onepost.json) 里设置路径和字段映射 |
| 本地仓库、挂载的内容目录 | 配置 `folder` 发布器，指定目标目录 |
| GitHub 上的博客 | 在[网页中配置](docs/GITHUB.md)，也可使用 [CLI 配置样例](examples/sites/github.example.json) |
| 自建 API 或特殊文件格式 | 通过 [插件 API v1](docs/PLUGINS.md) 接入，可用本地 JS 文件或已安装的 npm 插件包 |
| 早期原型中的四个站点 | 使用[兼容配置](examples/legacy/onepost.json)，详见[迁移说明](docs/CONFIG.md#旧原型迁移) |

`format` 决定生成什么，`publish` 决定文件送到哪里。常规文件格式可以搭配不同发布器。托管与博客园使用各自固定的格式和网页发布流程。项目根目录的示例默认仅预览与导出。命令行发布必须显式指定 `--config` 与 `--publish`。GitHub 提交成功后还需由站点自己的构建流程完成上线。

## 插件示例

[River 插件](examples/plugin/river.mjs) 同时演示自定义 JSON 格式和一个支持版本检查的 HTTP 发布器。下面的命令只预览卡片，不调用 API。

```sh
node onepost.cjs examples/plugin/article.md --config examples/plugin/onepost.json --trust-plugins --show
```

外部插件是在本机运行的 JS 代码，拥有当前用户的文件、网络和环境变量访问权限。请先审查插件及依赖，只向可信代码授予 `--trust-plugins`。浏览器版只处理内置格式和声明式配置，不执行导入的第三方脚本。

## 使用边界

- 普通文件发布每个站点生成一个文本文件。支持标准 Markdown 和完整 HTTPS 图片地址。网页一键发布时自动上传配图，命令行请使用已上传的链接。编辑器不模拟各站的主题和代码高亮。
- 发布前请检查全文、摘要、链接与源码。配置中的自定义字段只有显式映射才会进入内置模板。插件可以读取原稿，需另行审查。
- 预检先于写入。没有跨站事务，移除目标不会撤下旧文章，公开 Git 历史也可能保留旧内容。请保留配置目录下的 `.onepost/` 版本记录。
- 不要把令牌、私密草稿、整份分发包或真实站点配置提交到本仓库。

## 开发

```sh
npm ci
npm run check
```

开发命令会重建编辑器与 CLI 并运行测试。要运行浏览器检查，请看 [贡献指南](CONTRIBUTING.md)。项目采用 [MIT](LICENSE) 许可证。打包依赖见 [NOTICES.txt](NOTICES.txt)。
