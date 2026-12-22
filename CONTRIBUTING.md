# 参与 OnePost

请用 Node.js 20.19 及以上版本。克隆仓库后运行 `npm ci` 和 `npm run check`。构建入口在 `src/build.mjs`，请修改源文件后一起提交生成的 `OnePost.html`、`onepost.cjs` 和许可清单。

- 原稿解析位于 `src/article.mjs`，插件注册与生成计划位于 `src/index.mjs`。
- 格式预设在 `src/formats/`。发布器位于 `src/publishers/`，命令行调度在 `src/node.mjs`。
- 编辑器位于 `src/web/`。浏览器和命令行共用内容转换逻辑。
- 第三方作者可以独立发布插件包，无需修改主仓库。请先阅读 [API v1](docs/PLUGINS.md)。

可选浏览器测试需要 Playwright 和 Chromium。使用独立的开发目录执行以下命令。

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node test/browser.cjs
node test/github-browser.cjs
```

可以用 `CHROMIUM` 环境变量指定已安装的浏览器。测试在隔离页面中读取本地构建。测试套件不访问真实博客、仓库或令牌。可在临时目录执行 `node onepost.cjs --help` 检查打包结果。

提交变更时，请说明目标站点的格式约定、复现步骤与测试结果。请用虚构的文章和无效示例域名，避免附带真实令牌、未发布稿件或可识别的私人记录。
