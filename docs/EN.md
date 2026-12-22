# OnePost

Write a Markdown article once. Route the full text, a short summary, or a custom payload to different destinations. The editor runs locally. The CLI can write to folders, commit to GitHub, or use your own plugins.

## Quick start

Download the [repository ZIP](https://github.com/foXerw/onepost/archive/refs/heads/main.zip) and open `OnePost.html`. The editor currently uses Chinese labels. Choose destinations at the top, inspect the generated text with **看源码**, and select **导出分发包** to download a ZIP. Save your source and configuration separately. The browser never publishes to a remote service.

For the bundled CLI use Node.js 20.19 or later. Try the two-folder example offline.

```sh
node onepost.cjs examples/sites/article.md --config examples/sites/onepost.json --show
node onepost.cjs examples/sites/article.md --config examples/sites/onepost.json --publish
```

The [example](../examples/sites/onepost.json) writes a Markdown post and a JSON summary under `examples/sites/out/`. Paths are relative to the configuration file. Run it again to skip identical files. Keep the local `.onepost/` receipts to detect edits. Partial success is possible. Retry just one selected destination with `--only writing`.

Every post has YAML front matter with `title`, `date`, `slug`, `summary`, `targets` and optional `tags` and `meta`. Set `draft: false` explicitly before exporting or publishing. New sites can reuse Astro, Hugo, Jekyll, Hexo, Markdown or JSON formats. Override `path` and `fields` to match your own schema. Each mapping pairs an output key with an input name, for example `{"excerpt":"summary"}`.

For GitHub, adapt the [config template](../examples/sites/github.example.json) to your repository, branch and visibility. Authenticate locally with `gh`. Only `--publish` commits changes. A commit may trigger your own site’s CI. OnePost does not verify deployment.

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
