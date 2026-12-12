// Page tree -> HTML + CSS. Isomorphic: the build, the editor preview and the runtime all use it.
import { rectStyle, defaultRect } from './rect.js';
import { componentDef, withDefaults, esc, fontAssets, isExtension, fontFamily, TOKEN, pageModules } from './components.js';
import { walk, getComponent, getProp, setProp, effectiveTree, withOverrides, sortBreakpoints } from './node.js';
import { stripMarks } from './prefab.js';
import { slugify, sortItems, groupItems } from './items.js';
import { isGradient, solid } from './gradient.js';

export const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'node';
const kebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

// ---------- JSON binding: {{data/site.json:hero.title}}  {{item.name}}  {{index}} ----------
const BIND = /\{\{\s*([^{}]+?)\s*\}\}/g;
export const getPath = (o, path) =>
  path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean).reduce((v, k) => v?.[k], o);

// filters after a |, with an optional argument after a colon: {{item.date | date: short}}  {{item.tags | join: " / "}}
const dateStyle = a => (['full', 'long', 'medium', 'short'].includes(a) ? a : 'long');
// words of a text, Markdown or HTML (syntax, tags, URLs and code fences left out)
// words in text or Markdown (code blocks, tags, link targets and URLs left out). Intl.Segmenter finds the words of
// languages written without spaces (Chinese, Japanese, Thai); hyphenated words and contractions count once.
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
export const wordCount = v => {
  const t = String(v ?? '').replace(/```[^]*?```/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\]\([^)]*\)/g, ']').replace(/https?:\/\/\S+/g, ' ');
  if (!segmenter) return t.split(/[^\p{L}\p{N}'’-]+/u).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
  let n = 0, joined = false; // a word joined to the last by - or ' (well-known, don't) is the same word
  for (const s of segmenter.segment(t)) {
    if (s.isWordLike) { if (!joined) n++; joined = false; } else joined = n > 0 && /^[-'’]$/.test(s.segment);
  }
  return n;
};
export const FILTERS = {
  slug: v => slugify(v),
  html: v => v, // {{item.content | html}}: inserted as HTML in rich text (trusted data only)
  lower: v => String(v).toLowerCase(),
  upper: v => String(v).toUpperCase(),
  length: v => (Array.isArray(v) || typeof v === 'string' ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0),
  join: (v, a) => [v].flat().join(a ?? ', '),
  first: v => [v].flat()[0],
  last: v => [v].flat().at(-1),
  default: (v, a) => (v == null || v === '' ? a ?? '' : v),
  words: v => wordCount(v),
  // minutes to read at `a` words a minute (default 200), at least 1: {{item.body | readingTime}} min read
  readingTime: (v, a) => Math.max(1, Math.round(wordCount(v) / (+a > 0 ? +a : 200))),
  // a date in the page's language (ctx.lang), in UTC so the build and the browser agree
  date: (v, a, ctx) => { const t = Date.parse(v); return Number.isFinite(t) ? new Intl.DateTimeFormat(ctx.lang || 'en', { dateStyle: dateStyle(a), timeZone: 'UTC' }).format(t) : v; },
};
// html: the string is HTML (rich Text, HTML components): values are escaped unless the binding ends with | html, so
// data (a post title, a form entry, an API's answer) never becomes markup or script by accident. The site's own
// strings ({{t:…}}) are the author's text and stay as written.
export function bind(str, ctx, scope, html = false) {
  return str.replace(BIND, (m, full) => {
    const [expr, ...fs] = full.split('|').map(x => x.trim());
    const i = expr.indexOf(':');
    const file = i > 0 ? expr.slice(0, i).trim() : null; // t: = the language's strings (assets/locales/<lang>.json)
    let v = file ? getPath(file === 't' ? ctx.strings ?? {} : ctx.json[file], expr.slice(i + 1).trim()) : scope ? getPath(scope, expr) : undefined;
    for (const f of fs) {
      const j = f.indexOf(':'), name = (j < 0 ? f : f.slice(0, j)).trim(), arg = j < 0 ? undefined : f.slice(j + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
      if (!FILTERS[name]) return m; // unknown filter: left as written
      if (v === undefined && name !== 'default') break;
      v = FILTERS[name](v, arg, ctx);
    }
    // a field an item doesn't have shows nothing (not "{{item.excerpt}}"); without an item, or a file binding that
    // finds nothing, the binding is left as written
    if (v === undefined) return file || !scope ? m : '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return html && file !== 't' && !fs.includes('html') ? esc(s) : s;
  });
}
const resolveDeep = (v, ctx, scope, html) =>
  typeof v === 'string' ? bind(v, ctx, scope, html)
    : Array.isArray(v) ? v.map(x => resolveDeep(x, ctx, scope, html))
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveDeep(x, ctx, scope, html)]))
        : v;

// ---------- context ----------
// opts: { pages: [names], customs: {Card:{props,tag}}, behaviours: {Spin:{props}}, json: {path: data},
//         clips: {name: clip}, breakpoints: [{name, maxWidth}], editor: bool, base: '/project/',
//         assetVersions: {path: version} -> asset URLs get ?v=version (cache busting; served as immutable),
//         extensionVersions: {Name: version} (same, for extensions/<Name>.js),
//         inject: { head, bodyEnd } HTML added to every page (bodyEnd not in the editor's edit-mode preview),
//         prefix: '' | '../' | '/sub/' -> prepended to every site-relative URL (page nested in a folder, 404 page),
//         cleanUrls: bool -> page links are about/ instead of about.html, minify: bool -> compact HTML/CSS,
//         tokens: { colors, fonts, textStyles } design tokens (project.json),
//         collections: [page names that are templates] -> 'post/<slug>' links resolve to their item pages,
//         lang: the page's language (<html lang>, formatted values; default: PageMeta.language), feeds: [{ title, href }]
//         RSS links in <head>, langKey: 'lang:<code>' overrides to apply, langDir: 'fr/' (page links stay in it),
//         strings: {{t:…}} values,
//         languages: [{ code, name }], alternates: [{ code, name, href, abs?, current?, default? }] (lib/i18n.js) }
// URL of a page relative to the site root
export const pageUrl = (name, clean) => (!clean ? `${name}.html` : name === 'index' ? '' : `${name}/`);
// a collection item's URL relative to the site root (template page `page`, item `slug`)
export const itemUrl = (page, slugv, clean) => (clean ? `${page}/${slugv}/` : `${page}/${slugv}.html`);
export function makeCtx(opts = {}) {
  const pages = opts.pages ?? [], prefix = opts.prefix ?? '';
  // pages of the same language: langDir ('fr/') after the root prefix; assets are shared by every language
  const pre = prefix + (opts.langDir ?? ''), page = h => (pre + pageUrl(h, opts.cleanUrls)) || './', cols = opts.collections ?? [];
  const item = (h, a) => { const i = h.lastIndexOf('/'), p = h.slice(0, i), s = h.slice(i + 1); return i > 0 && s && cols.includes(p) ? pre + itemUrl(p, s, opts.cleanUrls) + (a != null ? `#${a}` : '') : null; };
  return {
    customs: {}, behaviours: {}, json: {}, clips: {}, ...opts, pages, prefix,
    asset: p => { const v = opts.assetVersions?.[p]; return prefix + 'assets/' + String(p).split('/').map(encodeURIComponent).join('/') + (v ? `?v=${v}` : ''); },
    // a file inside an installed npm package: package('leaflet/dist/leaflet.css')
    package: p => prefix + 'packages/' + String(p).split('/').map(s => encodeURIComponent(s).replace(/^%40/, '@')).join('/'),
    font: p => 'gpsb-' + slug(p),
    // page name, page#anchor, or anything else (URL, #anchor) unchanged
    // (script URLs such as javascript: become '#', so a bound link can't run code)
    href: h => { if (/^\s*(javascript|vbscript|data):/i.test(String(h))) return '#'; const [n, a] = String(h).split('#'); return pages.includes(h) ? page(h) : a != null && pages.includes(n) ? `${page(n)}#${a}` : item(n, a) ?? h; },
  };
}

const def = (c, ctx) => componentDef(c.type, ctx.customs, ctx.behaviours);
const isHTML = s => s?.rich || (s?.type === 'code' && s.lang === 'html'); // props written into the page as markup
export const propsOf = (c, ctx, scope) => {
  const d = def(c, ctx), p = withDefaults(d, c.props);
  for (const k of Object.keys(p)) p[k] = resolveDeep(p[k], ctx, scope, isHTML(d?.props?.[k]));
  return tokenize(d, p, ctx);
};
const tokenVars = v => v.replace(/\$([\w-]+)/g, 'var(--gpsb-color-$1)');
// colour props holding a design token ($name) -> the token's CSS variable (font tokens: see fontFamily); a gradient
// (or a gradient token) keeps its value with $tokens in its stops as variables, or becomes its first colour when the
// prop can't paint one (no `gradient: true`)
function tokenize(d, p, ctx) {
  for (const [k, s] of Object.entries(d?.props ?? {})) {
    if (s.type !== 'color') continue;
    let v = p[k];
    if (TOKEN.test(v ?? '') && isGradient(ctx.tokens?.colors?.[v.slice(1)])) v = ctx.tokens.colors[v.slice(1)];
    if (isGradient(v)) { v = tokenVars(v); p[k] = s.gradient ? v : solid(v); }
    else if (TOKEN.test(v ?? '')) p[k] = `var(--gpsb-color-${v.slice(1)})`;
  }
  return p;
}
// :root variables for the project's design tokens
function tokenCss(tokens, ctx) {
  // a gradient token's $name stops become the other tokens' variables, like a gradient prop's (tokenize)
  const v = [...Object.entries(tokens?.colors ?? {}).map(([n, c]) => [`--gpsb-color-${n}`, isGradient(c) ? tokenVars(c) : c]),
    ...Object.entries(tokens?.fonts ?? {}).map(([n, f]) => [`--gpsb-font-${n}`, fontFamily(f, ctx)])].filter(([n, x]) => /^--gpsb-[\w-]+$/.test(n) && x);
  return v.length ? block(':root', Object.fromEntries(v), ctx.minify) : '';
}

const layoutOf = (parent, ctx) => {
  for (const c of parent?.components ?? []) { const d = def(c, ctx); if (d?.childStyle) return [d, c]; }
  return null;
};

// The pieces of a node's CSS in the order they apply (later ones win): its RectTransform, the parent's layout group
// (for children of one), then its components, `last` ones (Style) at the end. from = node.rect or the component.
function styleParts(node, parent, ctx, scope) {
  const parts = [];
  if (parent) {
    const lay = layoutOf(parent, ctx), inLayout = !!lay && !getComponent(node, 'LayoutElement')?.props?.ignoreLayout;
    parts.push({ from: node.rect, style: rectStyle(node.rect, inLayout) });
    if (inLayout) parts.push({ from: lay[1], parent: true, style: lay[0].childStyle(propsOf(lay[1], ctx, scope), node) });
  }
  const comps = [...(node.components ?? [])].sort((a, b) => !!def(a, ctx)?.last - !!def(b, ctx)?.last);
  for (const c of comps) { const d = def(c, ctx); if (d?.style) parts.push({ from: c, style: d.style(propsOf(c, ctx, scope), ctx, node) }); }
  return parts;
}

// CSS declarations for a node (rect + parent layout + components)
export function nodeStyle(node, parent, ctx, scope) {
  const s = {};
  for (const { style } of styleParts(node, parent, ctx, scope)) {
    const cs = { ...style };
    if (cs.filter && s.filter) cs.filter = `${s.filter} ${cs.filter}`; // Shadow + Outline stack
    Object.assign(s, cs);
  }
  if (node.active === false) s.display = 'none';
  return s;
}

// What fixes the number/bool property at `path` (rect.size.y, Text.size...) so that changing it changes nothing on the
// page: [{ type, parent }] (parent: the parent's layout group), [{ textStyle }], or null when it has an effect. Found by
// nudging the value: the declarations it changes in its own piece are all set again by later pieces (or, for a rect
// value inside a layout group, only matter outside one).
const TYPO = ['font', 'size', 'weight', 'italic', 'lineHeight', 'letterSpacing'];
export function drivenBy(node, parent, ctx, path) {
  const head = path.split('.')[0], m = /^(.+)\[(\d+)\]$/.exec(head);
  const own = n => (head === 'rect' ? n.rect : m ? n.components?.filter(c => c.type === m[1])[+m[2]] : getComponent(n, head));
  const tsName = head === 'Text' && own(node)?.props?.textStyle, field = path.split('.')[1]; // a text style sets it (font and weight too)
  if (tsName && TYPO.includes(field) && ![undefined, ''].includes(ctx.tokens?.textStyles?.[tsName]?.[field])) return [{ textStyle: tsName }];
  const c = head !== 'rect' && own(node), v = getProp(node, path) ?? (c ? def(c, ctx)?.props?.[path.split('.')[1]]?.default : undefined); // unset = default
  if (typeof v !== 'number' && typeof v !== 'boolean') return null;
  const nudged = structuredClone(node);
  setProp(nudged, path, typeof v === 'number' ? v + 13.7 : !v);
  const a = styleParts(node, parent, ctx), b = styleParts(nudged, parent, ctx);
  const ia = a.findIndex(p => p.from === own(node)), ib = b.findIndex(p => p.from === own(nudged));
  if (ia < 0 || ib < 0) return null;
  const sa = a[ia].style, sb = b[ib].style, keys = [...new Set([...Object.keys(sa), ...Object.keys(sb)])].filter(k => sa[k] !== sb[k]);
  if (!keys.length) {
    const lay = parent && head === 'rect' && a[ia + 1]?.parent ? a[ia + 1] : null;
    if (lay && JSON.stringify(rectStyle(node.rect)) !== JSON.stringify(rectStyle(nudged.rect))) return [{ type: lay.from.type, parent: true }];
    return null;
  }
  const by = new Map();
  for (const k of keys) {
    const j = a.findLastIndex(p => k in p.style);
    if (j <= ia) return null; // its own declaration is the one that applies
    by.set(a[j].from, { type: a[j].from.type, parent: !!a[j].parent });
  }
  return [...by.values()];
}

export function nodeAttrs(node, ctx, scope) {
  const a = {}, cls = [];
  for (const c of node.components ?? []) {
    const d = def(c, ctx);
    if (!d) continue;
    const p = propsOf(c, ctx, scope);
    if (d.attrs) for (const [k, v] of Object.entries(d.attrs(p, ctx))) k === 'class' ? cls.push(v) : (a[k] = v);
    if (d.custom) for (const [k, v] of Object.entries(p)) {
      const t = d.props[k]?.type ?? '';
      a[kebab(k)] = t.startsWith('asset:') ? (v ? ctx.asset(v) : '') : typeof v === 'string' ? v : JSON.stringify(v);
    }
  }
  return [a, cls];
}

// 'draft' | 'scheduled' | null for an item (default field names; as lib/content.js statusOf)
const unpublished = it => {
  if (!it || typeof it !== 'object') return null;
  const d = it.draft;
  if (d != null && d !== false && d !== 0 && !(typeof d === 'string' && /^\s*(false|no|off|0)?\s*$/i.test(d))) return 'draft';
  return it.publishAt && Date.parse(it.publishAt) > Date.now() ? 'scheduled' : null;
};

export function nodeTag(node, ctx, scope) {
  for (const c of node.components ?? []) {
    const d = def(c, ctx);
    const t = d?.tag?.(propsOf(c, ctx, scope));
    if (t) return t;
  }
  return 'div';
}

export const decl = s => Object.entries(s).map(([k, v]) => `${k}: ${v};`);
const block = (sel, s, min) => (min ? `${sel}{${Object.entries(s).map(([k, v]) => `${k}:${v}`).join(';')}}` : `${sel} {\n${decl(s).map(l => '  ' + l).join('\n')}\n}`);
const attrStr = a => Object.entries(a).map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${esc(v)}"`)).join('');

// ---------- page ----------
// Items of a collection page (Canvas.collection): [{ slug, item, index }] or null for a normal page. With groupBy, one
// per distinct value of that field (tags): item = { name, slug, count, items }.
export function collectionItems(root, ctx) {
  const c = getComponent(root, 'Canvas')?.props;
  if (!c?.collection) return null;
  let items = getPath(ctx.json[c.collection], c.collectionPath ?? '') ?? [];
  if (!Array.isArray(items)) items = Object.values(items);
  if (c.sortBy) items = sortItems(items, c.sortBy);
  if (c.groupBy) return groupItems(items, c.groupBy).map((g, index) => ({ slug: g.slug, item: g, index }));
  const used = new Set();
  return items.map((item, index) => {
    let s = slug(String(getPath(item, c.slugField || 'slug') ?? index)), b = s, k = 2;
    while (used.has(s)) s = `${b}-${k++}`;
    used.add(s);
    return { slug: s, item, index };
  });
}

// The bindings of item `i` of a collection page (items from collectionItems): {{item.*}}, {{index}}, the neighbours
// in the collection's order {{prev.*}} / {{next.*}} (absent at the ends) and {{prevLink}} / {{nextLink}}, hrefs to their
// pages ('post/<slug>', for Link.href; '' at the ends).
export function collectionScope(items, i, page) {
  const it = items[i], p = items[i - 1], n = items[i + 1];
  return { item: it.item, index: it.index, ...(p ? { prev: p.item } : {}), ...(n ? { next: n.item } : {}),
    prevLink: p ? `${page}/${p.slug}` : '', nextLink: n ? `${page}/${n.slug}` : '' };
}

// What a Repeat repeats over: its source (or the current item's array), sorted, grouped, cut to `limit`, and with
// `pageSize` the current page's share (scope.pagination.page, default 1). all: every item, before paging.
export function repeatItems(p, ctx, scope, all = false) {
  let v = (p.source ? getPath(ctx.json[p.source], p.path ?? '') : getPath(scope ?? {}, p.path ?? '')) ?? [];
  if (!Array.isArray(v)) v = Object.values(v);
  if (p.sortBy) v = sortItems(v, p.sortBy);
  if (p.groupBy) v = groupItems(v, p.groupBy);
  if (p.limit > 0) v = v.slice(0, p.limit);
  if (p.pageSize > 0 && !all) { const at = ((scope?.pagination?.page ?? 1) - 1) * p.pageSize; v = v.slice(at, at + p.pageSize); }
  return v;
}
// How many pages a page splits into: the first Repeat with a pageSize (outside other Repeats) decides. 1 = no paging.
export function pageCount(root, ctx, scope = null) {
  const find = n => { const r = getComponent(n, 'Repeat'); if (r) return propsOf(r, ctx, scope).pageSize > 0 ? r : null; for (const c of n.children ?? []) { const x = find(c); if (x) return x; } return null; };
  const r = find(root);
  if (!r) return 1;
  const p = propsOf(r, ctx, scope);
  return Math.max(1, Math.ceil(repeatItems(p, ctx, scope, true).length / p.pageSize));
}

// The page data's tree travels without what the runtime can fill back in: props and rect fields at their defaults,
// active: true, empty props. packTree for the page (a third smaller), unpackTree in the runtime (built-in and
// extension components; custom components and behaviours are kept whole).
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
export function packTree(n) {
  const out = { ...n }, dr = defaultRect();
  if (out.active === true) delete out.active;
  if (n.rect) out.rect = Object.fromEntries(Object.entries(n.rect).filter(([k, v]) => !same(v, dr[k])));
  if (n.components) out.components = n.components.map(c => {
    const d = !c.type.startsWith('component:') && componentDef(c.type);
    if (!d?.props) return c;
    const props = Object.fromEntries(Object.entries(c.props ?? {}).filter(([k, v]) => !(k in d.props) || !same(v, d.props[k].default)));
    return Object.keys(props).length ? { ...c, props } : { type: c.type };
  });
  if (n.children) out.children = n.children.map(packTree);
  return out;
}
export function unpackTree(n) {
  n.active ??= true;
  if (n.rect) n.rect = { ...defaultRect(), ...n.rect };
  for (const c of n.components ?? []) {
    const d = !c.type.startsWith('component:') && componentDef(c.type), p = c.props ?? {};
    if (d?.props) for (const [k, s] of Object.entries(d.props)) if (!(k in p)) p[k] = structuredClone(s.default);
    c.props = p;
  }
  for (const k of n.children ?? []) unpackTree(k);
  return n;
}

// Node data as the runtime holds it: props with defaults and bindings resolved (scope: the item), breakpoint and
// language overrides too. A Repeat's rows keep their {{item…}} bindings: the runtime fills them per row (nodeFor,
// setItems). In place; -> { Repeat id: its items }
export function resolveTree(tree, ctx, scope = null) {
  const repeats = {}, inRepeat = new Set();
  for (const [n, parent] of walk(tree)) {
    const rowScope = parent && (inRepeat.has(parent) || getComponent(parent, 'Repeat')) ? (inRepeat.add(n), null) : scope;
    for (const c of n.components ?? []) c.props = propsOf(c, ctx, rowScope);
    if (n.overrides) n.overrides = Object.fromEntries(Object.entries(n.overrides).map(([bp, o]) => [bp, Object.fromEntries(Object.entries(o).map(([path, v]) => {
      const [type, prop] = path.replace(/\[\d+\]/, '').split('.'); // 'Text.text' / 'Text[1].text': escaped like the prop itself
      return [path, resolveDeep(v, ctx, rowScope, isHTML(componentDef(type, ctx.customs, ctx.behaviours)?.props?.[prop]))];
    }))]));
    const rep = getComponent(n, 'Repeat')?.props;
    if (rep) repeats[n.id] = repeatItems(rep, ctx, rowScope);
  }
  return repeats;
}

// Prefabs a page can spawn: those its Prefab.Instantiate events and prefab-type props name, project.json `spawnable`
// (prefabs named only in code), and the prefabs those contain or spawn in turn. -> names ctx.prefabs has, sorted
export const prefabRefs = (root, ctx, nested = false) => {
  const out = new Set();
  for (const [n] of walk(root)) {
    if (nested && n.prefab) out.add(n.prefab); // an instance inside a stored prefab: expanded when spawned
    for (const c of n.components ?? []) {
      const d = def(c, ctx);
      // a behaviour whose schema the build doesn't read (its script isn't run at build time): a value that is a
      // prefab's name counts, so the page carries it
      if (c.type.startsWith('behaviour:') && !ctx.behaviours?.[c.type.slice(10)]) for (const v of Object.values(c.props ?? {})) if (typeof v === 'string' && Object.hasOwn(ctx.prefabs ?? {}, v)) out.add(v);
      for (const [k, s] of Object.entries(d?.props ?? {})) {
        const v = c.props?.[k];
        if (s.type === 'prefab' && typeof v === 'string' && v) out.add(v);
        if (s.type === 'event' && Array.isArray(v)) for (const x of v) if (x?.call === 'instantiate' && x.arg) out.add(String(x.arg));
      }
    }
  }
  return out;
};
export function spawnable(root, ctx) {
  const all = ctx.prefabs ?? {}, todo = [...prefabRefs(root, ctx), ...(Array.isArray(ctx.spawnable) ? ctx.spawnable : [])], seen = new Set();
  while (todo.length) {
    const n = String(todo.pop());
    if (seen.has(n) || !all[n]) continue;
    seen.add(n);
    todo.push(...prefabRefs(all[n], ctx, true));
  }
  return [...seen].sort();
}

// scope: { item, index } when rendering one item of a collection page
// parent: render `root` as a child of that node instead of as the page (a spawned prefab, GPSB.instantiate): every
// object gets its own class next to its name class (card card-x7k2), so its CSS can't clash with the page's
export function renderPage(root, ctx, scope = null, { parent: within = null } = {}) {
  if (ctx.langKey) root = effectiveTree(root, [ctx.langKey]); // a language's overrides (lib/i18n.js)
  const classes = new Map(), used = new Set(), rules = [], firstStyle = new Map(), heads = new Set();
  // A class is the object's name. Objects sharing a name all keep that class and get one with their id as well
  // (class="card card-x7k2"), which their generated CSS uses: adding, moving or renaming an object never takes a class
  // away from another, so your own CSS and scripts (.card) keep finding it.
  const nameCount = new Map(), shared = new Map(); // id -> the shared name class
  for (const [n] of walk(root)) { const b = slug(n.name); nameCount.set(b, (nameCount.get(b) ?? 0) + 1); }
  const className = n => {
    if (!classes.has(n.id)) {
      const base = slug(n.name);
      let c = within || nameCount.get(base) > 1 ? `${base}-${slug(n.id)}` : base, i = 2;
      while (used.has(c)) c = `${base}-${slug(n.id)}-${i++}`;
      used.add(c); classes.set(n.id, c);
      if (c !== base) shared.set(n.id, base);
    }
    return classes.get(n.id);
  };

  const nodeRules = (node, sel, scope) => (node.components ?? []).map(c => def(c, ctx)?.rules?.(propsOf(c, ctx, scope), sel, ctx, node)).filter(Boolean).join('\n');

  function renderNode(node, parent, scope, depth) {
    const cls = className(node), sel = '.' + cls;
    const style = nodeStyle(node, parent, ctx, scope);
    const [attrs, extraCls] = nodeAttrs(node, ctx, scope);
    const css = decl(style).join(' ');
    if (!firstStyle.has(node.id)) {
      firstStyle.set(node.id, css);
      rules.push(block(sel, style, ctx.minify));
      const r = nodeRules(node, sel, scope);
      if (r) rules.push(r);
    } else if (firstStyle.get(node.id) !== css) attrs.style = css; // repeated clone with bound styles
    // the editor marks a Repeat's rows whose item isn't on the published site (draft, or scheduled for later)
    if (ctx.editor && parent && scope?.item && getComponent(parent, 'Repeat')) { const st = unpublished(scope.item); if (st) attrs['data-gpsb-draft'] = st; }

    const tag = nodeTag(node, ctx, scope);
    const pad = ctx.minify ? '' : '  '.repeat(depth), nl = ctx.minify ? '' : '\n';
    let inner = '';
    for (const c of node.components ?? []) {
      const d = def(c, ctx);
      if (d?.inner) inner += d.inner(propsOf(c, ctx, scope), ctx, node, scope);
      if (d?.head) for (const x of [d.head(propsOf(c, ctx, scope), ctx)].flat()) if (x) heads.add(x);
    }
    let kids = '';
    const rep = getComponent(node, 'Repeat');
    if (rep) {
      const items = ctx.repeatItems?.[node.id] ?? repeatItems(propsOf(rep, ctx, scope), ctx, scope); // no source: an array in the current item
      items.forEach((item, index) => {
        for (const c of node.children ?? []) kids += renderNode(c, node, { ...scope, item, index, parent: scope }, depth + 1);
      });
    } else for (const c of node.children ?? []) kids += renderNode(c, node, scope, depth + 1);

    const allCls = [parent ? '' : 'gpsb-canvas', shared.get(node.id), cls, ...extraCls].filter(Boolean).join(' ');
    const open = `${pad}<${tag} class="${esc(allCls)}" data-gpsb="${esc(node.id)}"${attrStr(attrs)}>`;
    if (!inner && !kids) return `${open}</${tag}>${nl}`;
    return `${open}${inner}${kids ? nl + kids + pad : ''}</${tag}>${nl}`;
  }

  const body = renderNode(root, within, scope, within ? 0 : 1);

  // breakpoint overrides -> @media blocks holding only what changed vs the next-wider level
  const bps = sortBreakpoints(ctx.breakpoints), media = [];
  let prev = root;
  bps.forEach((b, i) => {
    const cur = effectiveTree(root, bps.slice(0, i + 1).map(x => x.name)), out = [];
    const visit = (a, ap, z, zp) => {
      if (a === z && ap === zp) return; // shared subtree, same parent: nothing changed below
      const sa = nodeStyle(a, ap, ctx), sz = nodeStyle(z, zp, ctx), diff = {};
      for (const k in sa) if (sa[k] !== sz[k]) diff[k] = sa[k];
      for (const k in sz) if (!(k in sa)) diff[k] = 'unset';
      if (Object.keys(diff).length && classes.has(a.id)) out.push(block('.' + classes.get(a.id), diff, ctx.minify)); // unrendered: empty Repeat
      // component rules (Style css/hover/rules, Button states...) that an override changed: re-emitted in this block
      if (classes.has(a.id)) { const sel = '.' + classes.get(a.id), r = nodeRules(a, sel); if (r && r !== nodeRules(z, sel)) out.push(r); }
      a.children?.forEach((c, j) => visit(c, a, z.children[j], z));
    };
    visit(cur, within, prev, within);
    if (out.length) media.push(ctx.minify ? `@media (max-width:${b.maxWidth}px){${out.join('')}}` : `@media (max-width: ${b.maxWidth}px) {\n${out.join('\n\n').replace(/^/gm, '  ')}\n}`);
    prev = cur;
  });

  // @font-face for every font asset referenced anywhere
  const fonts = new Set(Object.values(ctx.tokens?.fonts ?? {}).flatMap(fontAssets));
  for (const [n] of walk(root)) {
    for (const c of n.components ?? []) for (const v of Object.values(c.props ?? {})) fontAssets(v).forEach(f => fonts.add(f));
    for (const o of Object.values(n.overrides ?? {})) for (const v of Object.values(o)) fontAssets(v).forEach(f => fonts.add(f));
  }
  const faces = [...fonts].map(f => `@font-face {\n  font-family: "${ctx.font(f)}";\n  src: url("${ctx.asset(f)}");\n  font-display: swap;\n}`);

  if (within) { // a fragment: its markup and CSS (the page already has the tokens)
    const parts = [...faces, ...rules, ...media].filter(Boolean);
    return { body, css: parts.join('\n\n') + '\n' };
  }

  // runtime data: tree with defaults filled + global bindings resolved
  const tree = stripMarks(structuredClone(root)); // prefab bookkeeping stays out of the page
  const repeats = resolveTree(tree, ctx, scope);
  // prefabs the page can spawn (GPSB.instantiate), in their stored form with global bindings and the language resolved
  const spawn = spawnable(root, ctx), prefabs = {};
  for (const name of spawn) { const t = stripMarks(structuredClone(ctx.prefabs[name])); prefabs[name] = ctx.langKey ? effectiveTree(t, [ctx.langKey]) : t; resolveTree(prefabs[name], ctx, null); }
  const scanned = [root, ...Object.values(prefabs)], all = f => [...new Set(scanned.flatMap(t => [...walk(t)].flatMap(([n]) => (n.components ?? []).map(c => c.type))))].filter(f);
  const clipNames = new Set();
  for (const [n] of walk(tree)) for (const c of n.components ?? []) if (c.type === 'Animator') c.props.clips.forEach(x => clipNames.add(x));
  const clips = ctx.editor ? ctx.clips : Object.fromEntries([...clipNames].filter(k => ctx.clips[k]).map(k => [k, ctx.clips[k]]));
  // scripts the page and the prefabs it can spawn use
  const behaviours = all(t => t.startsWith('behaviour:')).map(t => t.slice(10)), customs = all(t => t.startsWith('component:')).map(t => t.slice(10));
  const customMeta = Object.fromEntries(customs.filter(c => ctx.customs[c]).map(c => [c, { tag: ctx.customs[c].tag, props: ctx.customs[c].props }]));
  // extension components the runtime has to import before it touches the page ({ Name: version })
  const exts = Object.fromEntries(all(isExtension).map(n => [n, ctx.extensionVersions?.[n] ?? '']));
  // tokens props re-resolved at runtime need: text styles, gradient colours (plain colours are CSS variables)
  // (all colours when the page animates or runs scripts: colour clips and tweens blend $tokens through their values, lib/anim.js)
  const moves = Object.keys(clips ?? {}).length || behaviours.length;
  const gradTokens = Object.fromEntries(Object.entries(ctx.tokens?.colors ?? {}).filter(([, v]) => moves || isGradient(v)));
  const rtTokens = { ...(ctx.tokens?.textStyles ? { textStyles: ctx.tokens.textStyles } : {}), ...(Object.keys(gradTokens).length ? { colors: gradTokens } : {}) };
  const data = { tree, clips, pages: ctx.pages, behaviours, customs: customMeta, breakpoints: bps, repeats, editor: !!ctx.editor,
    ...(Object.keys(exts).length ? { extensions: exts } : {}),
    ...(spawn.length ? { prefabs } : {}),
    ...(ctx.prefix ? { prefix: ctx.prefix } : {}), ...(ctx.cleanUrls ? { cleanUrls: true } : {}), // runtime URLs match the page's
    ...(ctx.collections?.length ? { collections: ctx.collections } : {}),
    ...(ctx.currentPage ? { currentPage: ctx.currentPage } : {}), // NavigationMenu marks its link when re-rendered
    ...(ctx.lang && ctx.lang !== 'en' ? { lang: ctx.lang } : {}), ...(ctx.langKey ? { langKey: ctx.langKey } : {}), ...(ctx.langDir ? { langDir: ctx.langDir } : {}),
    ...(Object.keys(rtTokens).length ? { tokens: rtTokens } : {}),
    ...(ctx.assetVersions ? { assetVersions: ctx.assetVersions } : {}) }; // the runtime builds the same asset URLs

  const parts = [tokenCss(ctx.tokens, ctx), ...faces, ...rules, ...media].filter(Boolean);
  const css = ctx.minify ? parts.map(p => p.trim()).join('\n') + '\n' : parts.join('\n\n') + '\n'; // raw Style rules are kept as written
  return { body, css, data, customs, behaviours, heads: [...heads] };
}

// The runtime's modules, preloaded in parallel instead of discovered one import at a time: the ones every page loads
// (its static imports and behaviours.js), then the optional ones a page loads only when its components need them
// (pageModules in components.js). test/core.test.js checks both lists against the imports.
export const RUNTIME_CORE = ['runtime', 'render', 'node', 'components', 'forms', 'rect', 'prefab', 'items', 'gradient', 'behaviours', 'frame'];
export const RUNTIME_OPTIONAL = ['markdown', 'widgets', 'menu', 'shapes', 'animator', 'anim'];
export const RUNTIME_MODULES = [...RUNTIME_CORE, ...RUNTIME_OPTIONAL];
// the optional modules a page tree needs
export const modulesOf = root => {
  const comps = [...walk(root)].flatMap(([n]) => n.components ?? []);
  return pageModules(new Set(comps.map(c => c.type)), comps.some(c => c.type === 'Image' && c.props?.lightbox));
};

// Does the published page need the runtime (gpsb/runtime.js and its page data)? Not when everything on it is plain
// HTML and CSS: no component with browser code (init, state, methods: sliders, menus, forms, carousels…), no events,
// behaviours, custom or extension components, live data (Repeat.url), Animator or screen-scaled Canvas, no breakpoint
// change CSS can't make (text, attributes, tags), and no custom code or HTML with a script or a mention of GPSB.
// project.json "runtime": "always" keeps it on every page (for your own scripts that use GPSB).
export function needsRuntime(root, ctx) {
  if (ctx.runtime === 'always') return true;
  if (Array.isArray(ctx.spawnable) && ctx.spawnable.length) return true; // prefabs listed for code to spawn: that code needs GPSB
  const uses = t => typeof t === 'string' && /\bGPSB\b|<script/i.test(t); // code we can't see into may use GPSB
  if (uses(ctx.inject?.head) || uses(ctx.inject?.bodyEnd)) return true;
  for (const [n] of walk(root)) {
    for (const c of n.components ?? []) {
      if (c.type.startsWith('behaviour:') || c.type.startsWith('component:') || isExtension(c.type)) return true;
      const d = def(c, ctx), p = withDefaults(d, c.props);
      if (!d) return true; // unknown here: keep the runtime to be safe
      // state and methods are only reached by events, behaviours or scripts, which keep the runtime anyway; init is
      // the component's own script, unless def.script(props) says this use works without it, or the component has a
      // small script of its own (standalone)
      if (d.init && !d.standalone && (d.script ? d.script(p) : true)) return true;
      if (Object.entries(d.props ?? {}).some(([k, sc]) => sc.type === 'event' && Array.isArray(p[k]) && p[k].length)) return true;
      if ((c.type === 'Repeat' && p.url) || c.type === 'Animator' || (c.type === 'CanvasScaler' && p.mode === 'scale-with-screen')) return true;
      if ((c.type === 'HTML' || c.type === 'PageMeta') && Object.values(p).some(uses)) return true;
    }
  }
  // breakpoint overrides: the build's @media CSS covers style; a different text, attribute or tag needs the runtime
  const bps = sortBreakpoints(ctx.breakpoints), has = n => n.overrides && bps.some(b => n.overrides[b.name]);
  for (const [n, parent] of walk(root)) {
    if (!has(n)) continue;
    const look = x => JSON.stringify([nodeTag(x, ctx), nodeAttrs(x, ctx), (x.components ?? []).map(c => def(c, ctx)?.inner?.(propsOf(c, ctx), ctx, x) ?? '')]);
    const base = look(n);
    for (let i = 0; i < bps.length; i++) if (look(withOverrides(n, bps.slice(0, i + 1).map(b => b.name))) !== base) return true;
    void parent;
  }
  return false;
}

// Full HTML document. cssHref: external stylesheet (build) or null to inline (editor).
// import map addresses must be URLs or start with /, ./ or ../ ('packages/x' would count as a bare specifier)
const mapAddress = u => (/^(\/|\.{1,2}\/|[a-z][\w+.-]*:)/i.test(u) ? u : './' + u);
export function renderDocument(root, ctx, { name = 'index', cssHref = `${name}.css`, scope = null } = {}) {
  if (ctx.langKey) root = withOverrides(root, [ctx.langKey]); // the language's title, description, PageMeta
  const pm = getComponent(root, 'PageMeta'), meta = pm ? propsOf(pm, ctx) : {};
  ctx = { ...ctx, lang: ctx.lang || meta.language || 'en' }; // dates and other formatted values
  const rt = ctx.editor || needsRuntime(root, ctx); // a plain HTML + CSS page ships no script at all
  if (!rt) ctx = { ...ctx, noRuntime: true }; // components write what their standalone script needs (Form: data-gpsb-form)
  const r = renderPage(root, ctx, scope);
  // without the runtime: the small scripts of components that have one (forms.js)
  const alone = rt ? [] : [...new Set([...walk(root)].flatMap(([n]) => (n.components ?? []).map(c => def(c, ctx)?.standalone).filter(Boolean)))].sort();
  const canvas = getComponent(root, 'Canvas')?.props ?? {};
  const title = canvas.title || name;
  const abs = u => { try { return meta.url ? new URL(u, meta.url).href : u; } catch { return u; } };
  const json = JSON.stringify({ ...r.data, tree: packTree(r.data.tree) }).replace(/</g, '\\u003c'), mods = modulesOf({ children: [r.data.tree, ...Object.values(r.data.prefabs ?? {})] }); // spawnable prefabs' components too
  const nl = ctx.minify ? '' : '\n', ind = ctx.minify ? '' : '  ';
  // npm packages (ctx.importMap: specifier -> path inside packages/): after <base> (its URLs resolve against it) and
  // before any module script, so `import 'x'` works
  const imports = Object.entries(ctx.importMap ?? {});
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(bind(title, ctx, scope))}</title>`,
    canvas.description && `<meta name="description" content="${esc(bind(canvas.description, ctx, scope))}">`,
    ctx.base && `<base href="${esc(ctx.base)}">`,
    imports.length && `<script type="importmap">${JSON.stringify({ imports: Object.fromEntries(imports.map(([k, v]) => [k, mapAddress(ctx.package(v))])) }).replace(/</g, '\\u003c')}</script>`,
    meta.url && `<link rel="canonical" href="${esc(meta.url)}">`,
    meta.favicon && `<link rel="icon" href="${esc(ctx.asset(meta.favicon))}">`,
    pm && `<meta property="og:title" content="${esc(bind(title, ctx, scope))}">`,
    pm && canvas.description && `<meta property="og:description" content="${esc(bind(canvas.description, ctx, scope))}">`,
    meta.socialImage && `<meta property="og:image" content="${esc(abs(ctx.asset(meta.socialImage)))}">`,
    meta.url && `<meta property="og:url" content="${esc(meta.url)}">`,
    meta.noindex && '<meta name="robots" content="noindex">',
    ...(ctx.alternates ?? []).filter(a => a.abs).flatMap(a => [a.code, ...(a.default ? ['x-default'] : [])].map(c => `<link rel="alternate" hreflang="${esc(c)}" href="${esc(a.abs)}">`)), // the page in each language
    ...(ctx.feeds ?? []).map(f => `<link rel="alternate" type="application/rss+xml" title="${esc(f.title)}" href="${esc(ctx.prefix + f.href)}">`),
    `<link rel="stylesheet" href="${ctx.prefix}gpsb/base.css">`,
    ...(ctx.editor || !rt ? [] : [...RUNTIME_CORE, ...mods].map(m => `<link rel="modulepreload" href="${ctx.prefix}gpsb/${m}.js">`)),
    cssHref ? `<link rel="stylesheet" href="${cssHref}">` : `<style>\n${r.css}</style>`,
    ...r.heads,              // extension components' head()
    ctx.inject?.head,        // project-wide custom code
    meta.head,               // this page's custom code
  ].filter(Boolean).map(l => ind + l).join(nl);
  const scripts = [
    rt && `<script type="application/json" id="gpsb-data"${ctx.editor ? '' : ` data-modules="${mods.join(' ')}"`}>${json}</script>`,
    rt && `<script type="module" src="${ctx.prefix}gpsb/runtime.js"></script>`,
    ...alone.map(m => `<script type="module" src="${ctx.prefix}gpsb/${m}.js"></script>`),
    ...r.customs.map(c => `<script type="module" src="${ctx.prefix}components/${encodeURIComponent(c)}.js"></script>`),
    !ctx.editor && ctx.inject?.bodyEnd,
  ].filter(Boolean).map(l => ind + l).join(nl);
  // modules: the gpsb/ files the page loads (the build ships only what some page needs)
  return { modules: rt ? [...RUNTIME_CORE, ...mods] : alone, html: `<!doctype html>${nl}<html lang="${esc(ctx.lang)}">${nl}<head>${nl}${head}${nl}</head>${nl}<body>${nl}${r.body}${scripts}${nl}</body>${nl}</html>\n`, css: r.css };
}
