# OnePost

Write a Markdown article once. Route the full text, a short summary, or a custom payload to different destinations. The editor runs locally and can commit directly to multiple GitHub repositories. The CLI can write to folders, commit to GitHub, or use your own plugins.

## Quick start

Open [OnePost online](https://foxerw.github.io/onepost/) to start without installing anything. For an offline copy, download the [repository ZIP](https://github.com/foXerw/onepost/archive/refs/heads/main.zip) and open `OnePost.html`. The editor currently uses Chinese labels. Choose destinations at the top, inspect the generated text with **看源码**, and select **导出 ZIP** to download a ZIP. Save your source before leaving. Site settings and file version receipts stay in browser storage.

### Optional GitHub App sign-in

Deploy the shared service on [Cloudflare](https://github.com/foXerw/picmoor/blob/main/auth/cloudflare/README.en.md) or with [Docker](https://github.com/foXerw/picmoor/blob/main/auth/README.en.md) for OnePost, LifeFolio and PicMoor. Grant OnePost access to each destination, sync repository and image repository you use. Choose **使用此账号** in the connection window. The server handles short-lived credentials and proxies repository traffic. Use a trusted deployment. Encrypted workspaces still require their passphrase. Public Pages and offline builds keep the token flow below.

### Publish from the browser

1. Choose **连接 GitHub** and enter a [fine-grained access token](https://github.com/settings/personal-access-tokens/new) limited to the target repositories with Contents read and write. The editor sends this token only to the GitHub API and keeps it in memory by default. Use a trusted copy of the HTML or a trusted HTTPS host.
2. Under **管理站点**, select **GitHub 仓库**, enter the repository URL or owner/name and use **检查仓库** to detect its default branch and visibility. Check the path, then save with **应用修改**. Repeat for each site.
3. Select sites, check their rendered output and uncheck **草稿** when ready. Select **发布文章**, review all destinations, then choose **一键发布**. This commits directly to each branch. Your own site builds and deploys the result.
4. If any preflight check fails, the entire batch stops before writing. If some commits fail, retry only those sites. Identical files are skipped. Editing existing files requires a matching local or synchronized version record. Site configuration backups and CLI receipts do not transfer these records. The LifeFolio private draft format is local only.

### Images

Paste or drop images, or use **插图**. Enable private sync to encrypt each draft attachment in the browser. Another device using the same private repository and passphrase downloads and verifies images as you open a draft. Each encrypted blob gets a random filename under `onepost-assets/`. Its index lives inside the encrypted workspace. Text edits reuse existing blobs.

Configure **图床** once per publishing device with an initialized public GitHub repository you own, [PicMoor](https://github.com/foXerw/picmoor), or an HTTPS multipart API. Review the thumbnails and destination, then click **一键发布**. The editor checks the sites, uploads only referenced images, replaces the links and publishes. The images become public even for private posts and may remain public if a later commit fails. Host settings and credentials stay on the device. [Image guide in Chinese](IMAGES.md).

### Hosted collections and CNBlogs

Select **添加站点** to bind a dedicated personal content repository (**托管库**) or a separate, private delivery repository (**博客园**). Both must be initialized, non-fork repositories. These destinations store selected articles in plaintext. Keep the encrypted workspace in a different repository.

- [Hosted subscriptions](HOSTING.md) commit the article and catalog together. From **托管库与订阅**, select all, any matching tags or individual slugs. Download a ZIP or the self-contained Node.js 20+ build script. You can notify up to eight configured websites using the `onepost-content-v1` repository dispatch event.
- [CNBlogs](CNBLOGS.md) requires a one-time installation of [this exact workflow](../src/integrations/cnblogs.yml) as `.github/workflows/onepost-cnblogs.yml` on the default branch. Configure `CNBLOGS_PAT` in the delivery repository’s Actions secrets. The CNBlogs workflow runs on GitHub. Non-public delivery is the default. Select the desired targets and confirm publication. The editor dispatches the job and reads receipts, including public review status on request. Each slug is created once. Edit existing posts in CNBlogs.

### Optional encrypted workspace

Create an initialized private repository owned by your personal account, separate from all blogs. Allow that repository and the selected blogs on each device's fine-grained token. In **连接 GitHub**, choose **在这台设备加密记住令牌** to remember a token locally and **同步到自己的 GitHub 私有仓库** to synchronize drafts, sites, file versions and publication history. Use a strong, unique passphrase of at least 12 characters. Start on the device that originally published your articles.

On another device enter the same repository and passphrase with its own token. Check **已同步** before switching devices. The optional 15-second idle sync never publishes an article. Simultaneous edits to the same manuscript produce a separate conflict copy. Site and receipt conflicts pause synchronization. Back up before resetting a device. The backup ZIP contains plaintext.

The encrypted workspace goes into `onepost.v1.json` and encrypted images into `onepost-assets/`. Tokens are never included. The device and remote archives use separate salts, PBKDF2-SHA256 (600,000 rounds), and AES-256-GCM. Keep the passphrase safe. There is no password recovery. [Detailed instructions in Chinese](SYNC.md).

### CLI

For the bundled CLI use Node.js 20.19 or later. Try the two-folder example offline.

```sh
node onepost.cjs examples/sites/article.md --config examples/sites/onepost.json --show
node onepost.cjs examples/sites/article.md --config examples/sites/onepost.json --publish
```

The [example](../examples/sites/onepost.json) writes a Markdown post and a JSON summary under `examples/sites/out/`. Paths are relative to the configuration file. Run it again to skip identical files. Keep the local `.onepost/` receipts to detect edits. Partial success is possible. Retry just one selected destination with `--only writing`.

Every post has YAML front matter with `title`, `date`, `slug`, `summary`, `targets` and optional `tags` and `meta`. Set `draft: false` explicitly before exporting or publishing. New sites can reuse Astro, Hugo, Jekyll, Hexo, Markdown or JSON formats. Override `path` and `fields` to match your own schema. Each mapping pairs an output key with an input name, for example `{"excerpt":"summary"}`.

For CLI publishing to GitHub, adapt the [config template](../examples/sites/github.example.json) to your repository, branch and visibility. Authenticate locally with `gh`. Only `--publish` commits changes. A commit may trigger your own site’s CI. OnePost does not verify deployment.

## Plugin API v1

A default export can provide one or both of the following functions, registered under your own keys.

- `formats[name]({ article, options, siteId })` is synchronous and returns `{ path, text }`. Output paths must be portable and relative. Use only fields intended for distribution. An optional `private: true` limits publishing to local folders, though exported ZIPs will still include the file.
- `publishers[name]({ file, options, slug, baseDir, siteId })` prepares a write without changing anything. Return `{ key, commit }`. Use a unique destination key. Use `commit: null` to skip, or an async function returning a status string. All targets are checked before any commit. Make each write idempotent and protect it against concurrent changes.

See the [working module](../examples/plugin/river.mjs), [folder configuration](../examples/plugin/onepost.json) and [example HTTP contract](../examples/plugin/api.example.json). To run the demo after reviewing its source, use the following command.

```sh
node onepost.cjs examples/plugin/article.md --config examples/plugin/onepost.json --trust-plugins --show
```

Use a relative module path or an installed `onepost-plugin-*` package. The CLI never downloads plugins automatically. Plugins run with your full Node.js permissions, even during previews. Check the code and its dependencies first. Never put tokens in articles or configuration. Pass secrets through the environment.

For development run `npm ci` followed by `npm run check`. [MIT license](../LICENSE).
