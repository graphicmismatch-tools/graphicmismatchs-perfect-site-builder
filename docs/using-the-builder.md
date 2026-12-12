# Using the site builder

A walkthrough of gpsb as it works today: what the editor does and how to get from an empty project to a published
site. Each section is short and links to the full reference.

## What the editor is

gpsb is a visual static site generator modelled on Unity's uGUI. A page is a tree of **objects** (WebObjects), each
with a **RectTransform** (anchors, pivot, size) and **components** (Text, Image, Button, Repeat, Markdown…). The editor
shows the real page, rendered the same way the build renders it, and the build writes plain HTML, CSS and ES modules
that any static host serves.

```sh
gpsb                         # the Project Hub at http://127.0.0.1:4000
gpsb new my-site --template blog --theme editorial   # or New Project in the Hub, which shows each template
gpsb serve my-site           # open it in the editor
```

The editor's panels are the Toolbar, Hierarchy (the page tree), Scene / Web (the live page), Inspector (the selected
object's components), Project (your files), Content, Animation, Audit, Console and Generated Code. Panels can be docked
and saved as layouts. See [The editor](editor.md) for every panel, menu and shortcut.

## Pages

Each page is a file, `pages/<name>.json`, published as `<name>.html` (or `<name>/` with clean URLs). `index` is the
home page and `404` is the page shown for missing addresses.

- **New:** File ▸ Page ▸ New Page… (or the toolbar's page switcher). Pick a name and a layout: *Flowing* (sections
  stack down the page, which grows with its content) or *Free* (a fixed-size board you place objects on by hand). A `/`
  in the name makes a folder: `blog/hello` → `blog/hello.html`.
- **Rename, Duplicate, Set as Home, Delete:** in the same menu, the Hierarchy's page menu, or by right-clicking a page
  in the Project window's **Pages** folder. Renaming (or setting a new home) updates every link to the page: Button and
  Link targets, navigation menus, Markdown and text links. Deleting lists the links that point to the page and offers
  to retarget them.
- **Pages folder:** lists pages in folders, home first, the open page dotted, and collection pages with the number of
  pages they make (`post (12)`). Double-click to open; drag onto a folder to move a page there (links follow). Selecting
  a page shows its title, description, address and incoming links in the Inspector.
- **Per-page settings:** title and description are on the page's Canvas, and language, social image, canonical URL
  and `noindex` are on a Page Meta component. See [Publishing](publishing.md#per-page-settings).

## Building a page

Add objects from the **Object** menu (Text, Image, Button, Panel, layout groups, forms, widgets, shapes, data
objects) or from **Section from Library…** for ready-made sections. Select an object to edit it in the Inspector, or
double-click a text to type into it in the Scene. Lay things out with anchors, layout groups and Content Size Fitters
([Layout](layout.md)); the breakpoint buttons in the Scene toolbar make an edit apply only at tablet or phone widths.
Project-wide colours, fonts and text styles are design tokens ([Prefabs and design tokens](prefabs-and-tokens.md)).

A new object lands where you're looking: with nothing selected it goes into the section in view (never the header
or footer), under the section's text, and a new Button or Link joins the button row already there. It takes the
theme's colours and text styles, or copies a similar object next to it. Objects placed by a layout group are
reordered, not moved, when you drag them in the Scene. A click on a button selects the whole button; click again for
the part under the pointer. The Inspector starts a button with one Button section (label, Href, colours, On Click)
and folds layout components. A field another component sets is greyed and shows the value that applies and where it
comes from, such as *40 (text style h2)*. Hover it to see the stored value. Links and Buttons both have **On Click**
events. Edit has Cut, Copy and Paste. The Hierarchy folds long pages, and the Scene opens at Fit Width and remembers
its zoom for each breakpoint. See [The editor](editor.md).

To animate an object, pick a ready-made effect in the Animation tab: **Fade in**, **Slide up**, **Zoom in** (these play
when the object scrolls into view) or **Pulse** (plays on hover). Each is an ordinary clip you can edit; see
[Animation](animation.md). npm libraries come from the Package Manager, which starts with a Featured list; see
[Packages](packages.md).

**Play** runs the page in the Web view with its scripts, animations and links working. What the running page does is
never saved. Edits you make yourself while playing are live tryouts: **Stop** undoes them, and **Stop & Keep Edits**
keeps them as unsaved edits. Content window edits (posts, data) are kept either way, as one undo step, "Keep Content
edits from Play". See [The editor ▸ Scene](editor.md#scene--web).

## Prefabs

A prefab is a reusable object such as a header, a card or a call-to-action, saved as `prefabs/<Name>.prefab.json`.

1. Right-click an object in the Hierarchy ▸ **Create Prefab…**. It becomes an *instance* (shown in blue).
2. Place more copies by dragging the prefab from the Project window, or with WebObject ▸ Add Prefab.
3. Change a field inside one instance to make an **override** (bold in the Inspector; right-click ▸ Revert to Prefab).
4. With an instance selected, the Inspector's prefab bar can **Open** the prefab to edit every copy, list its **Overrides (n)** to Apply or
   Revert each change (Apply is one undo step), **Apply** an
   instance's overrides to the prefab, **Revert** them, or **Unpack** the instance into plain objects.

**Spawning:** while the page runs, a **Prefab.Instantiate** event or `GPSB.instantiate(prefab, options)` adds a copy
of a prefab, and **Node.Destroy** or `GPSB.destroy(target)` removes it. A page carries the prefabs its events and
scripts name. Prefabs that only your code names need **Can be spawned from scripts** ticked in the Inspector, which adds
them to `"spawnable"` in `project.json`. That list brings the runtime to every page. Spawned copies are never saved. See
[Spawning prefabs](runtime-api.md#spawning-prefabs).

Prefabs named `Header` and `Footer` are placed at the top and bottom of every new flowing page. Prefabs can nest, and
the build expands them, so the output has no trace of them. More in
[Prefabs and design tokens](prefabs-and-tokens.md).

## Data: bindings and Repeat

Any text field can hold a **binding** to JSON in `assets/`:

```
{{data/site.json:hero.title}}            a value from a file
{{item.title}}  {{item.date | date}}     the current item (in a Repeat or a collection page), with a filter
```

Bindings are filled in at build time, so the built HTML holds the real text. Filters (`date`, `slug`, `join`,
`default`, `readingTime`, `upper`…) follow a `|` and can be chained. Values are inserted as text (never as HTML or
script) unless you end the binding with `| html` for content you trust. **Show If** shows an object only when a value
is set, or equal to a value.

A **Repeat** (WebObject ▸ Repeat) makes one copy of its children per item in an array:

1. Set **Source** to a JSON file (or a `content/<name>` folder) and **Path** to the array inside it.
2. Design the `Item` child once with `{{item.…}}` and `{{index}}`.
3. Optionally set **Sort By** (`-date` for newest first), **Limit**, **Group By** (one copy per distinct value, such as
   a tag list), or **Page Size** with a **Pagination** object (writes `blog/2.html`, `blog/3.html`…).
4. Nest a Repeat with no Source and a Path like `item.tags` to loop inside an item.
5. **URL** makes it live: the built rows show first, then the page fetches your API and re-renders them.
   `GPSB.setItems(id, items)` does the same from a script.

See [Content and data](content-and-data.md#json-data-and-bindings).

## Collections and Markdown posts

A **collection page** is a template the build turns into one page per item, for blogs, portfolios and product pages.
On the page's Canvas set **Collection** (a JSON file or a `content/<name>` folder), **Collection Path** (for JSON) and
**Slug Field** (default `slug`). The build writes `post/<slug>.html` for each item and adds it to the sitemap. The Scene
toolbar picks which item to preview. Each item page can also use `{{prev.…}}`, `{{next.…}}`, `{{prevLink}}` and
`{{nextLink}}`. Canvas **Group By** makes tag or category pages (`tags/travel.html`), and **Feed** writes an RSS feed
(set the Site URL in Project Settings).

**Markdown posts:** put one file per item in `content/<name>/`. The front matter gives the fields and the rest of the
file is `{{item.body}}` (show it with a Markdown object). The file name is the slug unless the front matter sets one.

```markdown
---
title: A walk along the river
date: 2026-03-30
tags: [Travel, Life]
---

Photos and thoughts from a **Sunday morning**.
```

A file that can't be read, or two files that give the same address, stop the build with the file and line.

**The Content window** (Window ▸ Content) edits any collection, JSON or Markdown, like a CMS. It has an item list, a
form for each item (field types come from the values or from a `<file>.schema.json`), **+ New**, Duplicate, Delete,
reorder, **Preview** and **⤢ Maximize**, for writing in a tall Body field. Things to know:

- New items start as **drafts**, with the fields your pages bind already in the form. An unsaved item's slug follows
  its title.
- Once an item is saved, its slug is its address. Only editing the **Slug** field changes it. That asks first: links
  to the item follow, and it can add a redirect from the old address.
- **Draft** and **Publish At** keep an item off the published site (pages, lists, tag pages, feed) until it's ready.
  The editor still shows it, with a
  **DRAFT** or **SCHEDULED** badge in the Scene. A `draft:` value that isn't clearly false keeps the item a draft, and the Audit flags it.
- Saving Markdown items rewrites only the changed files, and only the changed fields in them, so your comments and
  formatting stay.

See [Collection pages](content-and-data.md#collection-pages) and [The Content window](content-and-data.md#the-content-window).

## Redirects

When you rename a page or change an item's slug, the dialog can keep the old address working. It adds an entry to
`project.json`:

```json
"redirects": { "old-about": "about", "post/old": "post/new" }
```

The build writes a small page at each old address that sends visitors and search engines on to the new one. The page
is `noindex`, and it has a canonical link when the Site URL is set. You can edit the list by hand. An entry whose old
address is a page again is ignored. Chains collapse to one hop: with `a → b` and `b → c`, `a` goes straight to `c`. Some
redirects are skipped, each with a build warning and a `redirect-broken` audit finding: one whose target the site
doesn't build (a deleted page, or a draft or scheduled item) and one that loops. The slug dialog offers a redirect
only for published items. For host-level rules, use `public/_redirects`, which is copied to the site root as
it is. See [Publishing](publishing.md#special-files).

## The audit

The audit checks every page for accessibility and SEO problems:

- missing titles and descriptions
- heading order, or no visible h1 (hidden objects don't count as headings)
- images without alt text
- links and buttons without text
- inputs without labels
- low contrast
- broken page and `#anchor` links
- missing or heavy files
- interactive elements inside links
- collection paths that find no items, and duplicate slugs
- bindings some items lack, and unclear drafts
- text that overflows its box

It also checks each breakpoint (the project's own, or the default tablet and phone ones) and each language, and labels
findings that only appear there ("Phone: …").

- **In the editor:** Window ▸ Audit lists errors, warnings and notes and updates as you edit. Click one to select the
  object and see the field to fix.
- **On the command line:** `gpsb audit my-site` prints every finding and exits with code 1 if any is an error, for CI.
- **In the build:** every build prints the errors and a summary. Unreadable Markdown files and duplicate addresses
  stop the build. Every other finding only warns.

The templates audit clean. A template's form that isn't connected yet, and a feed without a Site URL, are notes, not
errors.

See [The editor ▸ Audit](editor.md#audit) and [Checking your site](publishing.md#checking-your-site).

## Preview and build

```sh
gpsb build my-site                 # -> my-site/dist (Build Site / Ctrl+B in the editor saves first)
gpsb build my-site --out ../public
gpsb preview my-site               # http://127.0.0.1:4100, served like a host; rebuilds and reloads on save
gpsb preview my-site --lan         # also on your network; open the printed link (it holds an access key) on a phone
```

In the editor, **Build Site** saves and builds, and the status bar then offers **Open site** and **Show folder**.
File ▸ **Open Built Site** builds the site and opens it at `/preview/`.

The build writes `<page>.html` and `<page>.css` for each page, plus collection, tag, paginated and redirect pages, the
sitemap and feeds. It also copies assets, scripts, the used npm packages and the gpsb runtime (`gpsb/`), and copies
`public/` last. A page that is plain HTML and CSS ships no runtime at all: no `gpsb/runtime.js` and no page data. A
page needs the runtime if it has scripts, events, interactive widgets, live data, animation or a screen-scaled Canvas.
Such a page loads only the runtime modules its components need; Markdown, widgets, shapes and the animator are
optional. If your own scripts use `GPSB` on every page, set `"runtime": "always"` in `project.json`. No runtime
doesn't mean no JavaScript: a page with nothing else that needs the runtime loads only small standalone scripts:
`gpsb/forms.js` for a [Form](forms.md), `gpsb/menu.js` for a Navigation Menu. A Form needs its provider's form ID or
endpoint URL before it sends anything (see [Forms](forms.md)). Asset URLs carry a content hash. The build won't write
into a folder that holds your sources or that isn't a previous build. **Keep in output** lists files it never deletes
there, such as `.git/` or `CNAME`. `build.js` hooks can change each page's HTML or add files. See
[Publishing](publishing.md).

## The render API

gpsb is also a Node package (`import … from 'gpsb'`), so a server or script can use the same renderer:

```js
import { build, audit, openSite } from 'gpsb';

await build('site', 'site/dist');              // { pages, warnings, audit, out }
const { findings } = await audit('site');      // the audit's findings

const site = await openSite('site');           // drafts left out; openSite('site', { drafts: true }) keeps them
site.pages();                                  // [{ name, url, file }]
const page = site.render('about');             // { html, css } by page name, URL or output file; null if none
site.render('blog', { json: { 'data/posts.json': { posts } } });  // render with replaced JSON sources
```

Passing `json` to `render` lets a server render collection pages, Repeats and bindings with fresh data on each
request, while the rest of the site stays static. Also exported: `preview`, `create`, `loadProject`,
`renderDocument`, `renderPage`, `makeCtx`, `pageUrl`, `itemUrl`, `auditSite` and `formatJSON`. For outside CSS and
code, select elements by an Element Id, a Style Class Name or `data-gpsb="<object id>"`, not by generated classes. See
[Node API](node-api.md) and, for the browser side, [Runtime API](runtime-api.md).
