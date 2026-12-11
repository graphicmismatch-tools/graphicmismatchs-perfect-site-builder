# Node API and taking a site further

A gpsb site is plain HTML, CSS and ES modules, so any static host serves it. When a site outgrows that (accounts,
a database, server-rendered pages), you don't start over. Keep designing pages in the editor and reach them from code.

## Stable hooks

Your own CSS, scripts or server code should select elements by hooks the builder never changes:

- **Element ▸ Id**: an HTML id (`#signup`).
- **Style ▸ Class Name**: extra classes (`js-cart-count`).
- `data-gpsb="<object id>"`: every element has one, and an object keeps its id for good (prefab instances and
  Repeat copies share their source's id).

Generated classes come from object names (`hero-title`), and objects that share a name keep it and also get one
with their id (`card card-k3x9fa`). Renaming an object changes its class, so don't use generated classes as hooks for outside code. See
[Runtime API](runtime-api.md) for the browser side: `GPSB.node(id)`, `GPSB.els(id)`, events, and changing nodes.

## From Node

```sh
npm install --save-dev /path/to/gpsb   # or a git URL; the package is named gpsb
```

```js
import { build, audit, openSite } from 'gpsb';

await build('site', 'site/dist');                 // what `gpsb build` does: { pages, warnings, audit, out }
const { findings } = await audit('site');         // the Audit window's checks

const site = await openSite('site');              // the project as data (drafts left out; { drafts: true } keeps them)
site.pages();                                     // [{ name: 'blog/hello', url: 'blog/hello.html', file }]
const { html, css } = site.render('about');       // a page by name, URL or output file
```

`render(page, { json })` replaces JSON sources while it renders. Collection pages, Repeats and bindings then show that
data, so a server can render a page with fresh data on each request:

```js
// server.js: the built site, but blog posts come from your database on each request
import http from 'node:http';
import { openSite } from 'gpsb';
import { readPosts } from './db.js';

const site = await openSite('site');
http.createServer(async (req, res) => {
  const posts = await readPosts();
  const page = site.render(req.url.slice(1) || 'index', { json: { 'data/posts.json': { posts } } });
  if (!page) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(page.html);
}).listen(8080);
```

Each page also needs its CSS (`page.css`, linked as `<name>.css`) and the files a build copies (`assets/`, `gpsb/`,
`components/`, `behaviours/`, …). The usual setup: run `gpsb build` once per deploy and serve `dist/` as static files,
and use `render` only for the pages whose data changes. Pass `cssHref` to link a different stylesheet.

Also exported: `renderDocument(tree, ctx, { name, cssHref, scope })` and `makeCtx(opts)` from `lib/render.js`, the
renderer the build uses, for pages you assemble yourself; `loadProject(root)`; `create(root, template, theme)`;
`preview(root, out, { port, lan })`; `auditSite(...)`; `formatJSON(value)`, the format page files are saved in.

## Build into another project

- `gpsb build site --out ../server/public` writes the site into your server's static folder.
- **Keep in output** (Project Settings ▸ Publishing) lists files and folders a build never deletes there, such as your
  server's own files or a `.git/` folder ([Publishing](publishing.md#building)).
- [Build hooks](publishing.md#build-hooks) (`build.js`) change each page's HTML on the way out (`transformPage`) or
  write extra files when the build finishes (`afterBuild`).

## Data at runtime

A page can also fetch its data in the browser. **Repeat ▸ URL** loads a list from your API and renders its rows like the
build does, and `GPSB.setItems(id, items)` does it from a script ([Live data](content-and-data.md#live-data)). The
[Runtime API](runtime-api.md) reads and changes any object: `GPSB.node(id)`, `GPSB.applyNode`, `GPSB.invoke`.
