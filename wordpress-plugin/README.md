# WordPress Plugins

| Plugin | Slug | Purpose |
| --- | --- | --- |
| [Cloudflare Pages Deploy Hook](cloudflare-pages-deploy-hook/README.md) | `cloudflare-pages-deploy-hook` | Triggers a Cloudflare Pages build when posts change |
| [Post Plus](post-plus/README.md) | `post-plus` | Browses posts and edits their content source in WordPress admin |

## Package commands

Two commands are available. Run them from the repository root; they require `zip`.

Package all plugins:

```sh
npm run package:plugin
```

Package one or more plugins by slug:

```sh
npm run package:plugin -- post-plus
npm run package:plugin -- cloudflare-pages-deploy-hook
```

Archives are written to `wordpress-plugin/dist/<slug>.zip`, replacing any previous build. Upload them in WordPress admin under **Plugins > Add New > Upload Plugin**.

## Add a plugin

Create `<slug>/<slug>.php` in this folder. The package commands pick it up without changes to `package.json`.

## Glossary

| Term | Meaning |
| --- | --- |
| Slug | The plugin's folder name, which is also its main PHP file name and zip name. WordPress uses it to recognize upgrades. |
