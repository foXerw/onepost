# 托管文章，让多个站点按规则选文

[打开编辑器](https://foxerw.github.io/onepost/) · [博客园自动投递](CNBLOGS.md) · [加密工作区](SYNC.md)

例如将 20 篇稿件交给托管库，让技术博客收录全部带「嵌入式」标签的全文，主页只显示带「精选」标签的摘要。以后发布一篇同时有这两个标签的文章，只需勾选托管库一次。

## 作者首次配置

1. 在个人 GitHub 账号下[新建内容仓库](https://github.com/new?name=onepost-content)。勾选添加 README，初始化默认分支。只使用自己拥有、未 Fork 的独立仓库。与加密私稿、博客园交付以及博客源码分开。
2. 用[细粒度令牌](https://github.com/settings/personal-access-tokens)为该仓库授权 Contents 读写。连接 OnePost，点「添加站点 → 托管库」。输入仓库名，先留空「自动通知构建」。点「检查仓库」，核对公开范围和默认分支，点「应用修改」。
3. 写一篇测试文章，勾选托管库，检查源码、标题与图片地址，取消草稿，点「发布文章 → 一键发布」。写作中的自动同步不会发布内容。可以同时勾选普通 GitHub 目标和博客园。
4. 进入「托管库与订阅」。选择全部、任一标签（精确匹配）或手动勾选。选全文或摘要，设置格式。可下载 ZIP 核对单次结果，或为每个网站下载一份订阅脚本。脚本保存了选文规则，不含令牌。要修改某个网站的规则，重新生成并替换该站脚本。

![托管库按标签订阅](subscribe.png)

**注意公开范围。** 每篇文章以明文 JSON 存入托管仓库，包含标题、日期、摘要、正文、标签、slug 和可选的 link。不会打包整个编辑器工作区。公开仓库的正文和历史可被任何人读取，私有仓库的读者也可以读取其中所有文章。标签和摘要选项只控制输出。若只允许下游看到摘要，请使用独立的摘要发布目标。

## 网站首次接入

已下载的 `onepost-subscribe.mjs` 是独立脚本，需 Node.js 20.19+ 和 Git，无需安装依赖。仓库所有者可以在自己网站的构建流程中放入这个脚本，执行后再构建页面。使用自己信任的脚本和文章仓库，并按模板要求安全渲染 Markdown。

| 站点 | 选择的格式 | 专用生成目录示例 |
| --- | --- | --- |
| 文章有 excerpt 字段的 Astro 博客 | Markdown · excerpt | `src/content/posts/onepost` |
| 使用 description 字段的随笔站 | Markdown · description | `src/content/essays/onepost` |
| Hugo | Markdown · summary | `content/posts/onepost` |
| 自定义网站 | JSON | `src/data/onepost` |

目录应由脚本独占，并确保站点能扫描其子目录。首次生成时目录应不存在。摘要模式不带全文，文章的 link 如有填写会放在文件头或 JSON 中，展示链接需主题支持。先核对新网址、文件名与站点自己的 schema。避免同时对同一站点直推并订阅相同文章。

在网站的 GitHub Actions 工作流中保留已有 checkout、Node 环境与部署步骤。把以下事件合并到现有的 `on` 中。默认分支须已包含这份工作流。

```yaml
on:
  push:
    branches: [main]
  repository_dispatch:
    types: [onepost-content-v1]
```

将下载的脚本放在站点仓库根目录。在原有正式构建之前添加一步。公开内容库可以直接使用。

```yaml
- name: Subscribe to selected articles
  run: node onepost-subscribe.mjs
  env:
    ONEPOST_OUTPUT: src/content/posts/onepost
```

私有内容库需要构建环境具备只读访问权。可用单独的只读令牌作为网站仓库的 `ONEPOST_READ_TOKEN` Secret，仅授予托管仓库 Contents 读取权限。以下两步取代上方的公开库示例。替换示例仓库名及分支，将检出目录排除在站点发布产物之外，尤其不要将整个工作目录作为网站部署。只在受信任的分支和任务中读取密钥。

```yaml
- uses: actions/checkout@v4
  with:
    repository: your-account/onepost-content
    ref: main
    token: ${{ secrets.ONEPOST_READ_TOKEN }}
    path: .onepost-source
    persist-credentials: false
- name: Subscribe to selected articles
  run: node onepost-subscribe.mjs
  env:
    ONEPOST_SOURCE: .onepost-source
    ONEPOST_OUTPUT: src/content/posts/onepost
```

默认会浅克隆托管库并读取一个固定的提交。设置 ONEPOST_SOURCE 后读取指定 Git 工作区的 HEAD，调用方负责选择正确仓库和版本。默认输出路径为 onepost-feed。脚本会校验文章与清单的版本，保留生成记录。若输出目录存在手工改动或其他文件，会停止替换。不要将生成目录加入网站源码提交。构建失败时应保留上次成功部署。

## 发布后自动更新站点

在 OnePost 的「管理站点」选择托管库，填写「自动通知构建」，例如 `your-account/blog, your-account/garden`。最多八个独立的个人仓库。OnePost 使用的 GitHub 令牌还需对这些目标有 Contents 读写权限，这是 [GitHub 跨仓库通知接口](https://docs.github.com/en/rest/repos/repos#create-a-repository-dispatch-event) 的要求。重新检查并应用修改。

- 新文章、内容修改和撤回会发送 `onepost-content-v1`。事件不携带正文。收到通知的站点在构建时按自己的规则从最新清单中选文。GitHub 接收通知不保证站点已配置监听或部署成功。
- 内容无变化时不会重复发通知。通知失败可在「托管库与订阅」里点「重新通知站点构建」。使用其他构建平台时可自行定时构建或监听托管仓库变更。
- 「撤回」会在确认后从默认分支移除文章与清单条目。不会改动原稿、历史提交、旧站缓存或博客园副本。已部署页面需等新构建成功才会消失。
- 文章路径为 `onepost/articles/{slug}.json`，目录文件为 `onepost/catalog.json`。二者由一次 Git 提交一起更新，不强制改写分支。更新同名文章需要保留上次的文件版本记录，换设备时使用加密同步。请勿在仓库中手动编辑这些文件。更改 slug 会另建文章。
- 清单上限 6 MiB。网页每批最多导出 50 篇。浏览器端的加密私稿同步仍采用 v1 整包格式，明文上限 12 MiB。图片使用完整 HTTPS 地址。
