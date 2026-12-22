<h1 align="center">OnePost</h1>
<p align="center"><strong>Write once, publish everywhere.</strong></p>
<p align="center">
  <a href="https://github.com/foXerw/onepost/archive/refs/heads/main.zip">下载离线版和源码</a> ·
  <a href="docs/PLUGINS.md">插件开发</a> ·
  <a href="docs/CONFIG.md">配置手册</a> ·
  <a href="docs/EN.md">English</a>
</p>

OnePost 是一个本地优先的 Markdown 一稿多发工具。同一份原稿可以在个人博客发布全文，在另一台服务器生成短讯，也可以通过插件交给自建 CMS。文章保留在你自己的目录里。

![OnePost 离线编辑器，左侧是 Markdown 原稿，右侧是当前站点的内容预览](docs/editor.png)

## 先试一篇文章

解压[项目 ZIP](https://github.com/foXerw/onepost/archive/refs/heads/main.zip)，用浏览器打开 `OnePost.html`。无需注册、安装依赖或连接网络。

1. 用内置示例试写，或点「打开原稿」载入 Markdown。普通 Markdown 会补上草稿模板。
2. 点「添加站点」，选择格式，设置输出路径和字段映射。例如把原稿的 `summary` 映射成博客要求的 `excerpt`。一个格式可以配置多个站点。
3. 勾选发布目标，切换站点查看内容和源码。确认后将 `draft` 设为 `false`，点「导出分发包」。ZIP 里的文件按站点分目录。
4. 离开前分别保存原稿和配置。下次通过「管理站点 → 导入配置」加载保存的 JSON。离线页面不会保存编辑历史或自动上传。

<details><summary>查看站点配置与手机界面</summary>

<img src="docs/add-site.png" alt="配置自定义站点" width="340"> <img src="docs/mobile.png" alt="移动端编辑器" width="340">

</details>

## 让两个博客共用一份 Markdown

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
| GitHub 上的博客 | 使用 [GitHub 示例](examples/sites/github.example.json) 设置仓库、分支及可见性，使用 GitHub CLI 授权 |
| 自建 API 或特殊文件格式 | 通过 [插件 API v1](docs/PLUGINS.md) 接入，可用本地 JS 文件或已安装的 npm 插件包 |
| 早期原型中的四个站点 | 使用[兼容配置](examples/legacy/onepost.json)，详见[迁移说明](docs/CONFIG.md#旧原型迁移) |

`format` 决定生成什么，`publish` 决定文件送到哪里。两者可以独立组合。项目根目录的示例只提供预览与导出，真实发布必须显式指定 `--config` 与 `--publish`。GitHub 提交成功后还需由站点自己的构建流程完成上线。

## 插件示例

[River 插件](examples/plugin/river.mjs) 同时演示自定义 JSON 格式和一个支持版本检查的 HTTP 发布器。下面的命令只预览卡片，不调用 API。

```sh
node onepost.cjs examples/plugin/article.md --config examples/plugin/onepost.json --trust-plugins --show
```

外部插件是在本机运行的 JS 代码，拥有当前用户的文件、网络和环境变量访问权限。请先审查插件及依赖，只向可信代码授予 `--trust-plugins`。浏览器版只处理内置格式和声明式配置，不执行导入的第三方脚本。

## 使用边界

- 一站一篇生成一个文本文件。支持标准 Markdown 和完整 HTTPS 图片地址，暂不上传本地图片。编辑器不模拟各站的主题和代码高亮。
- 发布前请检查全文、摘要、链接与源码。配置中的自定义字段只有显式映射才会进入内置模板。插件可以读取原稿，需另行审查。
- 预检先于写入。没有跨站事务，移除目标不会撤下旧文章，公开 Git 历史也可能保留旧内容。请保留配置目录下的 `.onepost/` 版本记录。
- 不要把令牌、私密草稿、整份分发包或真实站点配置提交到本仓库。

## 开发

```sh
npm ci
npm run check
```

开发命令会重建编辑器与 CLI 并运行测试。要运行浏览器检查，请看 [贡献指南](CONTRIBUTING.md)。项目采用 [MIT](LICENSE) 许可证。打包依赖见 [NOTICES.txt](NOTICES.txt)。
