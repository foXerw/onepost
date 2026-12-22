# OnePost 插件开发指南

一个 JS 模块可以提供格式、发布器，或两者一起提供。分别以注册名称引用，站点标识符由使用者自定。这里演示的代码无需更改 OnePost 核心。

## 三分钟接入一种新格式

在自己的配置目录新建 `my-blog.mjs`。

```js
export default {
  apiVersion: 1,
  formats: {
    'short-post'({ article, options }) {
      return {
        path: 'news/' + article.slug + '.json',
        text: JSON.stringify({
          headline: article.title,
          teaser: article.summary,
          section: options.section
        }, null, 2) + '\n'
      }
    }
  }
}
```

同目录下的 `onepost.json` 如下。

```json
{
  "version": 1,
  "plugins": ["./my-blog.mjs"],
  "sites": {
    "news": {
      "format": {"type": "short-post", "section": "weekend"},
      "publish": {"type": "folder", "dir": "./out"}
    }
  }
}
```

把原稿的 `targets` 改为 `[news]`。执行时请将命令中的 CLI 路径指向解压后的工具。

```sh
node onepost.cjs article.md --config onepost.json --trust-plugins --show
node onepost.cjs article.md --config onepost.json --trust-plugins --publish
```

如果你只需要改目录、文件名和字段，直接在 [JSON 配置](CONFIG.md) 设置 `path` 与 `fields` 即可。

## API v1

默认导出对象，声明 `apiVersion: 1`。可选的 `name` 用于说明用途。`formats` 和 `publishers` 至少声明一个函数。名称使用小写字母开头，可带小写字母、数字和短横线，最多 48 字符。插件不能覆盖同类已有名称。

### 格式函数

`render({article, siteId, options})` 同步返回一个对象。应只做内容转换，不发请求或写磁盘。

| 属性 | 约定 |
| --- | --- |
| `article` | 只读原稿，含 `title, slug, date, summary, body, draft, tags, targets, meta`。可选字段有 `updated, categories, featured, cover, project, stage, link` |
| `siteId` | 当前站点的配置键 |
| `options` | 当前 `format` 中除 `type` 外的选项，只读 |
| `path` | 返回的相对文件路径，使用正斜线，限制 240 字符。禁止上级路径、隐藏路径、驱动器、设备名和反斜线 |
| `text` | 返回的 UTF-8 文本，1 到 1,000,000 字节。单次计划合计最多 16,000,000 字节 |
| `private` | 可选。为 true 时命令行只允许 folder 发布，ZIP 和本地导出仍包含该文件 |
| `preview` | 可选的 `{title, body, subtitle?}`，供集成方预览。未提供时可展示原始输出 |

只返回需要的字段。不要把整份原稿或配置直接序列化到公开文件。

### 发布器

`prepare({siteId, file, slug, baseDir, options})` 可以是异步函数。`file` 含格式函数返回的只读数据以及 `format` 和 `siteId`。`baseDir` 是配置文件所在目录，`options` 来自 `publish` 中除 `type` 外的字段。发布器参数只携带渲染后的文件和必要信息。

1. 在 `prepare` 阶段只读校验目标，必要时取得远程版本和权限。遇到问题要抛出不含敏感信息的异常。
2. 返回 `{key, commit}`。`key` 是稳定且不含令牌的目标资源标识，同批重复会被拒绝。内容一致时使用 `commit: null`。
3. 所有目标预检通过后，OnePost 按顺序调用 `await commit()`。成功返回可公开的状态文字，失败抛出异常。核心会继续处理其他已经通过预检的目标，最后以非零状态报告部分失败。
4. 插件自己解决幂等与并发更新。推荐使用稳定 slug、条件请求和服务端版本号。核心不会为外部 API 自动存储版本或执行回滚。

[完整示例](../examples/plugin/river.mjs) 适配一个示范 CMS 协议。GET 返回 404 或最新 JSON 与强 ETag。后续 PUT 使用 `If-None-Match: *` 或 `If-Match`。示例假设服务端的目标路径专供当前作者管理，版本检查只防止预检与提交之间的并发修改。请先在测试空间确认服务端真实契约。

[API 配置](../examples/plugin/api.example.json) 的示例地址无法用于真实发布。复制到同目录的 `api.local.json`，调整为可信 HTTPS 端点，通过环境变量提供凭据。永远不要把密钥写进配置、示例、日志、错误消息或导出文件。

### 加载方式与权限

- 只支持相对于配置目录的 `./`、`../` 模块，或已经安装的 `onepost-plugin-name`、`@scope/onepost-plugin-name`。本地文件后缀支持 `.mjs`、`.js`、`.cjs`。推荐 ESM 默认导出。
- 安装包须让 `createRequire(configPath).resolve(name)` 能定位入口。例如在包的 package.json 设置 `"type": "module"` 与 `"exports": "./index.js"`。工具不自动安装依赖。
- 每次通过 CLI 加载第三方插件都需要 `--config` 与 `--trust-plugins`，包括预览和列出格式。插件没有沙箱。模块顶层代码会在加载时执行，格式函数也能读取私人字段。只使用你已经审查的代码。
- 下游 Node 应用可以导入 `src/node.mjs` 的 `loadWorkspace(file,{trustPlugins:true})` 和 `run(source,workspace,{mode:'preview'})`。浏览器打包时可以将已审查的静态模块传入 `createRegistry().use(plugin)`，随应用重新构建。离线编辑器不开放动态 JS 加载。

## 验证插件

参考 [Node 集成测试](../test/node.test.mjs)。至少覆盖首次发布、内容相同、远程冲突、无效配置、批次中途失败及重试。测试使用模拟 API，切勿在测试中携带生产凭据。
