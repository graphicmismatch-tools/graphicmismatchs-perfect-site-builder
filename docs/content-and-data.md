# Content and data

## Text

The **Text** component holds the words: font, size, colour, weight, alignment (including vertical), line height,
letter spacing and wrapping. Set **Tag** to `h1`–`h6`, `p`, `span` or `label` so search engines and screen readers
understand the page. Text can contain inline HTML such as `<b>`, `<em>`, `<a href>` or `<br>`.

The Text field is a rich text editor: select words and use the toolbar (or Ctrl+B, Ctrl+I, Ctrl+U) for bold, italic,
underline and strikethrough, add or remove a link, pick a colour, or clear the formatting. Labels, buttons and text
blocks all use it. **</>** shows the HTML underneath, to edit it directly. A link can name a page (`about`) as well as a
URL or `#anchor`; page names become the page's address when the site is built. Pasted text comes in unformatted.
Text with scripts or event handlers opens as HTML, since the formatted view never runs them.

- **Fonts:** type any CSS font family (`Georgia, serif`), or drop a font file from `assets/` onto the Font field. Font
  files get an `@font-face` rule automatically. A list mixes both, for fallbacks:
  `fonts/Game.ttf, fonts/Mono.ttf, monospace` uses Mono for characters Game lacks. The Canvas's Font is the default
  for the whole page.
- **Text styles:** pick a project text style (Text ▸ Text Style) to set font, size, weight, line height and letter
  spacing in one go. See [Design tokens](prefabs-and-tokens.md#design-tokens).
- **Long text:** use Object ▸ Text Block, which wraps and grows downwards, or Markdown.

## Images

- **Image** draws a picture (its Sprite), or a plain colour when it has no sprite. Fit is fill, contain, cover or
  none, and Radius rounds the corners. A plain-colour Image is how you make panels, cards and dividers.
  - **Element: img** writes a real `<img>` tag: searchable, lazy-loaded, with **Alt** text. Use it for content images.
    Set Loading to `eager` for images that are visible straight away, such as a logo or hero picture.
  - **Element: background** uses a CSS background. Use it for decoration.
  - **Focus** is the focal point (0–1 across and down; 0.5, 0.5 is the centre). When Fit is cover and the picture
    is cut to fill its object, the focal point stays in view, at any screen size: put it on a face or a product.
  - **Lightbox**: a click shows the picture full screen.
- **Crop & Focus…** (under the Image's fields) opens the picture in a window: drag the frame to crop it, at a free or
  fixed aspect (1:1, 16:9, the picture's own, or the object's), and drag the dot to set the focal point. Applying a
  crop saves a cropped copy next to the original (`photo.crop-….png`), so visitors download only what shows; the
  original stays untouched, and opening the window again starts from it, so you can change or remove the crop
  (Reset, then Apply) at any time.
- **Raw Image** shows part of a texture (UV Rect), for sprite sheets.

Drag images into the Project panel to import them, then drag them onto the Scene to create an Image.

## Shapes and SVG

**Shape** (Object ▸ Shapes, or Add Component ▸ UI ▸ Shape) draws a vector shape that fills its object:
rectangle, ellipse, triangle, polygon (3–24 **Sides**), star (**Points**, **Inner Radius**), arrow (**Arrow Head**,
**Arrow Shaft**), line, or **path**: your own SVG path data in a 100 × 100 box, stretched to the object
(`M0,100 C20,0 80,0 100,100 Z` is a hill). The Inspector shows only the settings of the shape you picked.

- **Fill**, or a gradient from Fill to **Fill 2** (**Fill Type** linear, at an **Angle**, or radial). Colours can be
  design tokens (`$primary`), and all of them animate.
- **Stroke** and **Stroke Width** draw an outline (lines need one); **Dash** makes it dashed. Outlines keep their width
  in pixels however the shape is stretched. Rectangle and ellipse outlines sit inside the shape; the others are
  centred on its edge. **Radius** rounds a rectangle's corners. Add a **Shadow** component for a drop shadow.
- Rectangles and ellipses are plain CSS; the other shapes are inline SVG. Either way there's no image file to download.

**SVG** (Object ▸ Shapes ▸ SVG Image) puts an `.svg` file from your assets, or SVG code you paste into
**Code**, into the page itself, rather than as a picture. That lets you:

- recolour it: **Color** paints every filled part, **Stroke Color** every outline (leave them transparent to keep the
  file's own colours). Both can be tokens and both animate, which suits logos and illustrations that follow the theme;
- style its parts with a Style component's Rules (`& path:hover { fill: red; }`), and select them from scripts.

**Fit** contains, covers or stretches it in its object, and **Title** describes it for screen readers. Scripts, event
handlers and `javascript:` links are removed from the SVG, and its ids are renamed for each object, so the same file can
be used many times on a page. SVG files up to 512 KB are written into the pages at build time. To show an SVG as a
plain picture (cached once, not styleable), use an Image with the file as its Sprite, as before.

## Media and embeds

- **Video:** autoplay, loop, muted, controls, poster image and fit. Browsers only autoplay muted video.
- **Audio:** autoplay, loop, controls.
- **IFrame:** embed another page of your site or any URL (maps, players). Give it a Title for screen readers.
- Buttons and other events can play, pause or toggle media: see [Events](events.md).

## Links and buttons

- **Link** turns an object into an `<a>`. Its Href takes a page name (`about`), a URL, or `#anchor`. To make an
  anchor target, give an object an **Element** component with an Id. It has an **On Click ()** event list too: the
  events run on click, then the link is followed. With events and no Href it becomes a button that only runs them, so
  the buttons in templates and sections (an Image with a Link and a label) can open a menu, show a toast or spawn a
  prefab without changing kind.
- **Button** has colour or sprite transitions for hover and press, and an **On Click ()** event list.

## Forms

**Toggle**, **Toggle Group**, **Slider**, **Input Field** and **Dropdown** use the browser's own controls, so they work
with the keyboard, screen readers and autofill. What the visitor types or picks is passed to their events (On Value
Changed, On End Edit).

To send a form somewhere, add a **Form** component to a parent object, give each control a **Name**, and set a
Button's Type to `submit`. The form checks the fields, sends them to a form service (Formspree, Netlify Forms, Basin,
Getform) or your own endpoint without leaving the page, shows a message, and fires On Submit / On Success / On Error /
On Invalid. See [Forms](forms.md).

## Raw HTML and CSS

- **HTML** inserts any markup you write.
- **Style** adds CSS to one object: declarations, hover declarations, full rules (where `&` means this object) and
  extra class names. Its declarations override every other component's, and they stay in place when an animation, a
  script or a breakpoint restyles the object. Breakpoint overrides of any Style field work.
- **Element** sets the HTML tag (`section`, `nav`, `header`, `ul`, …), id, tooltip, role and ARIA attributes.

## Markdown

The **Markdown** component renders a `.md` file from `assets/`, or text typed into the Inspector. It supports headings
(with link anchors), bold, italic and strikethrough, nested lists, tables, code blocks, quotes, horizontal rules,
links and images. Links to page names go to
those pages, and relative images load from `assets/`. Raw HTML is escaped unless you tick **HTML**.

Object ▸ Markdown creates one that grows with its content.

## JSON data and bindings

Put JSON files in `assets/` (for example `assets/data/site.json`) and refer to them from any text field with a
**binding**:

```
{{data/site.json:hero.title}}
{{data/site.json:team[0].name}}
```

The part before `:` is the file path inside `assets/`, and the part after is a dot path into the JSON. Bindings are
filled in at build time, so the built site contains the real text. A field an item doesn't have shows nothing (add
`| default: text` for a fallback; the Audit lists bindings that find no field in some items). Outside an item, a
binding that finds nothing is left as written, so you can spot it.

A binding can end with **filters**, after a `|`, that change the value. Some take an argument after a colon:

| Filter | Does | Example |
|---|---|---|
| `date` | A date in the page's language (PageMeta ▸ Language): `long` (default), `full`, `medium`, `short`. | `{{item.date \| date}}` → March 1, 2026 |
| `slug` | URL-safe: lower case, accents removed, dashes. Use it to link to a tag page. | `tags/{{item \| slug}}` |
| `upper`, `lower` | Changes the case. | `{{item.code \| upper}}` |
| `join` | Joins a list, with `, ` or the given text (quote it to keep spaces). | `{{item.tags \| join: " · "}}` |
| `length` | How many items (or characters). | `{{item.items \| length}} posts` |
| `first`, `last` | One item of a list. | `{{item.photos \| first}}` |
| `default` | A fallback for a missing or empty value. | `{{item.subtitle \| default: New}}` |
| `words` | How many words a text has (Markdown and HTML syntax left out). | `{{item.body \| words}} words` |
| `html` | Inserts the value as HTML instead of text. Only for content you trust. | `{{item.summaryHtml \| html}}` |
| `readingTime` | Minutes to read it, at 200 words a minute (or the given number), at least 1. Words are found in any language, including ones written without spaces such as Chinese. | `{{item.body \| readingTime}} min read` |

Filters can be chained: `{{item.tags | first | upper}}`.

**Values are text.** A value goes into the page as text, even where the page takes HTML (a Text's rich text, an HTML
component): a post title like `<b>New</b>` shows those characters rather than bold text, and a `<script>` in an item, a
form entry or an API's answer never runs. Links that start with `javascript:` become `#`. To insert a value as HTML on
purpose, for HTML you wrote or trust, end the binding with `| html`: `{{item.summaryHtml | html}}`. Your site's own
strings (`{{t:…}}`) are inserted as written. A Markdown component with *Html* on lets raw HTML through from its whole
text, bound values included, so turn it on only for content you trust.

### Show If

Add **Show If** (Add Component ▸ Data) to show an object only when a value is there, usually a binding: a *Sale* badge
only on items on sale (`{{item.sale}}`), a link to the next post only when there is one (`{{nextLink}}`). **When** is
*set* (the default: not empty, not `false`, and not a binding that found nothing), *not set*, *equals* or *not equals*
the **To** value. A hidden object takes no space in its layout group.

### Repeat

A **Repeat** makes one copy of its children for each item in a JSON array:

1. Object ▸ Repeat. It comes with a vertical layout and an `Item` child.
2. Set Repeat ▸ Source to a JSON file and Path to the array inside it (for example `team`). Limit caps the count.
3. Design the child once. Inside it, `{{item.name}}`, `{{item.photo}}` and `{{index}}` refer to the current item.
   For an array of plain strings, use `{{item}}`.

Repeats can be nested: an inner Repeat with no Source reads `Path` from the current item (for example `item.tags`).

More Repeat settings:

- **Sort By**: an item field to order by. `-date` puts the newest first; `category,-date` sorts by category, then date.
- **Group By**: repeat over the distinct values of a field instead of over the items, for a tag list or a category
  menu. Each copy's item is a group: `{{item.name}}`, `{{item.slug}}`, `{{item.count}}`, and `item.items` (its items,
  for a nested Repeat). A list field such as `tags` puts an item in every one of its groups.
- **Page Size**: show this many items per page. The build writes the rest on further pages (`blog/2.html`,
  `blog/3.html`…; `page/2.html` for the home page). Add a **Pagination** object (Add Component ▸ Data ▸ Pagination)
  for the Previous / 1 2 3 / Next links. Only the first paged Repeat on a page is paged.

### Live data

A Repeat can show data that changes more often than you rebuild, such as products, events or comments from your own
API: set **Repeat ▸ URL** (for example `https://api.example.com/events` or `api/events.json`). The built page shows the
Source's items first, so visitors and search engines see content straight away. Then the page loads the URL and
replaces the rows. If the URL fails, the built rows stay. Path, Sort By, Group By and Limit apply to the loaded data.

The live rows are rendered exactly like built ones, with their bindings, styles, buttons and behaviours. The answer
must be JSON. A server on another domain must allow your site (CORS).

From a script, `GPSB.setItems(id, items)` does the same with any array:

```js
const res = await fetch('/api/cart');
GPSB.setItems(GPSB.find('Cart/Rows').id, (await res.json()).lines);
```

### Loading data at runtime

Scripts can load JSON or text after the page has loaded, for example data that changes more often than you rebuild:

```js
const site = await GPSB.assets.json('data/site.json');
```

See [Runtime API](runtime-api.md).

## Collection pages

A collection page is a template that the build turns into many pages, one per item in a JSON array. It's how you
make a blog, a portfolio or product pages.

1. Create a page, for example `post`.
2. On its Canvas, set **Collection** to a JSON file, **Collection Path** to the array inside it, and **Slug Field**
   to the item field used in the URL (default `slug`).
3. Use `{{item.title}}`, `{{item.body}}` and so on in any field, including Markdown and images.
4. Pick which item to preview with the dropdown in the Scene toolbar.

The build writes `post/<slug>.html` for each item (or `post/<slug>/` with clean URLs) and adds them to the sitemap.
Link to one with `post/<slug>`, and build an index page with a Repeat over the same JSON.

Each item page can also link to its neighbours in the collection's order (the Canvas's **Sort By**):
`{{prev.title}}` and `{{next.title}}` (any field), and `{{prevLink}}` / `{{nextLink}}` to use as a Link's Href. The
first item has no `prev` and the last no `next`: put a **Show If** on those links so they only show when they lead
somewhere. With Sort By `-date` (newest first), `next` is the older post. The Blog template's posts show this, with a
reading time (`{{item.body | readingTime}} min read`).

### Markdown files as items

A collection can also be a folder of Markdown files, which is easier to write in your own editor and gives readable
diffs in Git. Put one file per item in `content/<name>/`:

```markdown
---
title: A walk along the river
date: 2026-03-30
tags: [Travel, Life]
cover: img/river.jpg
---

Photos and thoughts from a **Sunday morning**.
```

The block between the `---` lines (the *front matter*) gives the item's fields; the rest of the file is `{{item.body}}`
(show it with a Markdown object). `{{item.slug}}` is the file name (`a-walk-along-the-river`) unless the front matter
sets one. Set the Canvas's **Collection** (or a Repeat's **Source**) to `content/<name>`; the picker lists these
folders after your JSON files. Everything else works as for JSON: Sort By, Group By, tag pages, feeds, and
`draft: true` / `publishAt` to keep an item off the site.

Front matter supports:
- `key: value` lines. Text is kept exactly as written (`title: C# tips #1`, `version: 1.10`, `zip: 01234`). Plain
  numbers (`3`, `2.5`), `true`/`false` and `null` become those values. Quote text that contains `: ` or starts with a
  symbol: `title: "Note: read this"`.
- Lists written `[a, b]`, or as `- item` lines under the key.
- Nested fields on indented lines, and lists of them (`- name: Ann`).
- Block text: `summary: |` keeps the line breaks of the indented lines under it, `>` joins them into one paragraph.
- `#` comment lines, and comments after a value that is quoted, a number, `true`/`false` or `null`
  (`draft: true # not ready`). After plain text a `#` is part of the text, except in list items
  (`- Travel  # main` is `Travel`).

A file the builder can't read stops the build with the file, the line and the reason, rather than leaving the item off
the site. So do two files whose slugs give the same address (`Hello World.md` and `hello-world.md`). A `draft` that
isn't plainly false (`draft: yes`, `draft: maybe`) keeps the item off the site, and the Audit points it out.

Edit the items in **Window ▸ Content** like any collection: the body is the Markdown field at the bottom, and the slug
is the file name. Saving writes only the items you changed (`content/<name>/<slug>.md`); files you didn't touch stay
exactly as they are, and deleting an item deletes its file. In a changed file only the fields you changed are
rewritten: your comments, quoting, `>` / `|` text and lists in the other fields keep their lines. You can also edit the files in your own editor: the
editor reloads when one changes.

### Tag and category pages

Set the Canvas's **Group By** to a field (for example `tags`) and the page becomes one page per value instead: a
`tags` page with Group By `tags` writes `tags/travel.html`, `tags/photography.html`… Each page's item is the group:
`{{item.name}}`, `{{item.count}}`, and a Repeat with no Source and Path `item.items` lists its posts. Link to one from a
post with `tags/{{item | slug}}` inside a Repeat over `item.tags`.

**Sort By** on the Canvas orders the items (in groups and in the feed).

### RSS feed

Turn on **Feed** on a collection page's Canvas and the build writes an RSS feed of it, `post/feed.xml`, with the newest
50 items, and every page gets a `<link rel="alternate">` so feed readers find it. A feed needs absolute links, so set
the **Site URL** in Project Settings. **Feed Title** defaults to the project's name. Each entry's title, summary and
date come from the fields named in the collection's schema (below), or from `title`/`name`, `description`/`summary`/`excerpt`
and `date`.

## The Content window

**Window ▸ Content** edits your collections like a CMS: a list of items on the left, a form for the selected one on the
right. Changes show in the Scene at once, can be undone, and are saved with the project (to the JSON file).

- A **collection** is any JSON asset holding a list of objects (or an object with such lists, each one a collection).
  **⋯ ▸ New Collection…** creates one in `assets/data/`.
- **+ New**, **Duplicate**, **Delete** and **↑ / ↓** manage items (also Alt+↑/↓, Delete and Ctrl+D in the list). A new
  item gets a title, a slug, today's date and the fields your pages show (`{{item.cover}}`, `{{item.excerpt}}`…), and
  starts as a **draft**, with its Title field ready to type in. Until you save, its slug follows its title.
- **⤢ Maximize** gives the window the whole editor and a tall Body field for writing; **⤡ Restore** or Escape puts it
  back.
- In the Scene, rows of draft and scheduled items carry a **DRAFT** / **SCHEDULED** badge: they show while you edit
  and stay off the published site until they're published.
- The **slug** of a saved item is its address (`post/<slug>`), so editing the title never changes it. Editing the Slug
  field asks first: links to the item follow, and you can keep the old address working (a redirect, below).
- Fields your pages bind that no item has yet show in the form too, with a type guessed from the name (`cover`: image,
  `tags`: tags, `excerpt`: text).
- **Preview** opens the collection page on that item.
- **Add Field** adds a field to the selected item. Fields used by any item show for every item.

### Drafts and scheduled items

Each item has a **Draft** box and a **Publish At** date. Drafts and items whose publish date is still ahead are left
out of the published site: no page of their own, not in lists, tag pages or the feed, and not counted. The editor and
Play mode show them, so you can check them first. A scheduled item appears with the first build after its date, so
rebuild then (a scheduled CI build works well). They're stored in the item as `"draft": true` and `"publishAt"`.

### Field types and the schema

The form picks an input for each field from what its values look like: text, long text and Markdown, numbers,
true/false, dates, image paths, links, lists of words (tags) and anything else as JSON. To decide yourself, add a
schema next to the file: **⋯ ▸ Create Schema File** writes `assets/data/posts.schema.json` from what's there, which you
can then edit:

```json
{
  "path": "posts",
  "title": "title", "summary": "excerpt", "date": "date",
  "sort": "-date",
  "fields": {
    "title": { "type": "string", "required": true },
    "date": { "type": "date" },
    "cover": { "type": "image", "help": "1200×630" },
    "category": { "type": "enum", "options": ["News", "Guides"] },
    "tags": { "type": "tags" },
    "body": { "type": "markdown", "label": "Article" }
  }
}
```

Field types: `string`, `text`, `markdown`, `number`, `bool`, `date`, `datetime`, `image`, `asset`, `url`, `tags`,
`enum` (with `options`), `json`. Fields show in the schema's order, then any others the items have. `title`, `summary`
and `date` name the fields the list and the feed use; `sort` orders the list in the window (the file keeps its order);
`draft` and `publishAt` rename the draft and publish-date fields.
