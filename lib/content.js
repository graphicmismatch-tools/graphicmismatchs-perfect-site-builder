// Collections: arrays of items (posts, products, team members) inside JSON assets. Isomorphic: the build publishes them
// (drafts and scheduled items left out, tag pages, RSS), the editor's Content window edits them.
//
// A collection may have a schema next to it: assets/<file>.schema.json
//   { "path": "posts",                      where the array is inside the file ('' = the file is the array)
//     "fields": { "title": { "type": "string", "required": true }, "date": { "type": "date" }, "body": { "type": "markdown" },
//                 "cover": { "type": "image" }, "tags": { "type": "tags" }, "kind": { "type": "enum", "options": ["a", "b"] } },
//     "title": "title",                     field shown in lists and used by the RSS feed (default: title, name, …)
//     "summary": "excerpt", "date": "date", RSS description / date (defaults: description|summary|excerpt, date|publishAt)
//     "draft": "draft", "publishAt": "publishAt",   field names for drafts and scheduled publishing
//     "sort": "-date" }                     order the Content window shows (the file keeps its own order)
// Without one, fields and their types are inferred from the items.

export const SCHEMA_EXT = '.schema.json';
export const FIELD_TYPES = ['string', 'text', 'markdown', 'number', 'bool', 'date', 'datetime', 'image', 'asset', 'url', 'tags', 'enum', 'json'];

import { at, slugify, sortItems, groupItems } from './items.js';
export { slugify, sortItems, groupItems };
const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);

export const schemaFile = file => file.replace(/\.json$/i, SCHEMA_EXT);
// a translation (posts.fr.json, lib/i18n.js) shares the schema of the file it translates
export const schemaOf = (json, file) => {
  const own = json?.[schemaFile(file)], base = /\.[a-z]{2,3}(-[A-Za-z0-9]{2,8})*\.json$/.test(file) ? json?.[schemaFile(file.replace(/\.[^.]+\.json$/, '.json'))] : null;
  return isObj(own) ? own : isObj(base) ? base : null;
};
const names = s => ({ draft: s?.draft || 'draft', publishAt: s?.publishAt || 'publishAt' });

// every collection in the project's JSON assets: [{ file, path, items, schema }]. A schema's path wins; otherwise a file
// that is an array of objects, or each top-level key holding one.
export function findCollections(json) {
  const out = [];
  for (const [file, data] of Object.entries(json ?? {})) {
    if (file.endsWith(SCHEMA_EXT) || data == null) continue;
    const schema = schemaOf(json, file);
    if (schema && typeof schema.path === 'string') {
      const items = schema.path ? at(data, schema.path) : data;
      if (Array.isArray(items)) out.push({ file, path: schema.path, items, schema });
      continue;
    }
    const ok = a => Array.isArray(a) && a.every(isObj);
    if (ok(data) && data.length) out.push({ file, path: '', items: data, schema });
    else if (isObj(data)) for (const [k, v] of Object.entries(data)) if (ok(v) && v.length) out.push({ file, path: k, items: v, schema });
  }
  return out;
}
export const collectionLabel = c => (c.path ? `${c.file} › ${c.path}` : c.file);

// ---------- fields ----------
const IMG = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/, DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
export function inferType(name, values) {
  const vs = values.filter(v => v !== undefined && v !== null && v !== '');
  if (!vs.length) return /^(draft|published|featured|hidden)$/.test(name) ? 'bool' : /date|At$/.test(name) ? 'date' : 'string';
  if (vs.every(v => typeof v === 'boolean')) return 'bool';
  if (vs.every(v => typeof v === 'number')) return 'number';
  if (vs.every(v => Array.isArray(v) && v.every(x => typeof x === 'string'))) return 'tags';
  if (!vs.every(v => typeof v === 'string')) return 'json';
  if (vs.every(v => DATE.test(v))) return 'date';
  if (vs.every(v => DATETIME.test(v))) return 'datetime';
  if (vs.every(v => IMG.test(v) && !/^https?:/.test(v))) return 'image';
  if (vs.every(v => /^(https?:|mailto:)/.test(v))) return 'url';
  if (/^(body|content|text|markdown)$/i.test(name) || vs.some(v => v.includes('\n') || v.length > 160)) return 'markdown';
  return 'string';
}
// a field's type from its name alone (a field pages bind that no item has yet)
export const guessType = name => /(image|cover|photo|picture|thumb|avatar|logo|icon)s?$/i.test(name) ? 'image'
  : /^(tags|categories|keywords|labels)$/i.test(name) ? 'tags' : /(url|link|href|website)$/i.test(name) ? 'url'
    : /^(excerpt|summary|description|intro|bio|abstract)$/i.test(name) ? 'text' : inferType(name, []);
// The item fields pages bind for a collection (file + path): {{item.x}} on its template pages (outside inner Repeats)
// and inside Repeats over it, and item.x as an inner Repeat's Path (a list: tags). -> [{ name, list }] in the order
// found; list: used as a list (a Repeat's Path, or | join / first / last / length)
export function boundFields(pages, file, path = '') {
  const out = new Map(), comp = (n, t) => n.components?.find(c => c.type === t)?.props;
  const use = (name, list) => out.set(name, { name, list: !!(list || out.get(name)?.list) });
  const scan = (n, top) => {
    for (const c of n.components ?? []) {
      if (c.type === 'Repeat') { const m = /^\s*item\.([\w-]+)/.exec(c.props?.path ?? ''); if (m && !c.props?.source) use(m[1], true); continue; } // its own rows: an inner scope
      for (const m of JSON.stringify(c.props ?? {}).matchAll(/\{\{\s*item\.([\w-]+)\s*(\|\s*(\w+))?/g)) use(m[1], /^(join|first|last|length)$/.test(m[3] ?? ''));
    }
    for (const k of n.children ?? []) if (comp(k, 'Repeat')) { if (top) visitRepeat(k); } else scan(k, top);
  };
  // an inner Repeat on a template: its Path may name a list field of the item; its rows are another scope
  const visitRepeat = k => { const r = comp(k, 'Repeat'); const m = !r.source && /^\s*item\.([\w-]+)/.exec(r.path ?? ''); if (m) use(m[1], true); visit(k); };
  const visit = n => { // a Repeat over this collection: its rows; any other node: look for one inside
    const r = comp(n, 'Repeat');
    if (r && r.source === file && (r.path ?? '') === path && !r.groupBy) return (n.children ?? []).forEach(k => scan(k, true));
    (n.children ?? []).forEach(visit);
  };
  for (const t of Object.values(pages ?? {})) {
    const cv = comp(t, 'Canvas');
    if (cv?.collection === file && (cv.collectionPath ?? '') === path && !cv.groupBy) scan(t, true); else visit(t);
  }
  return [...out.values()];
}
// [{ name, type, label?, help?, options?, required? }]: the schema's fields first, then any other field the items use
export function fieldsOf(items, schema) {
  const out = [], seen = new Set();
  for (const [name, f] of Object.entries(schema?.fields ?? {})) {
    seen.add(name);
    out.push({ ...f, name, type: FIELD_TYPES.includes(f?.type) ? f.type : 'string' });
  }
  const n = names(schema), more = [];
  for (const it of items) if (isObj(it)) for (const k of Object.keys(it)) if (!seen.has(k)) { seen.add(k); more.push(k); }
  for (const name of more) if (name !== n.draft && name !== n.publishAt) out.push({ name, type: inferType(name, items.map(i => i?.[name])) });
  return out;
}
// a schema written from what the items hold (the Content window's "Create Schema")
export const inferSchema = (c) => ({ path: c.path, fields: Object.fromEntries(fieldsOf(c.items, null).map(f => [f.name, { type: f.type }])) });

export function titleOf(item, schema) {
  if (!isObj(item)) return String(item ?? '');
  const k = schema?.title ?? ['title', 'name', 'heading', 'label', 'slug'].find(x => typeof item[x] === 'string' && item[x]);
  const v = k ? item[k] : Object.values(item).find(x => typeof x === 'string' && x && x.length < 120);
  return v == null || v === '' ? '(untitled)' : String(v);
}

// ---------- publishing: drafts and scheduled items ----------
// a draft field set to anything but false/no/off/0/empty is a draft: an unclear value keeps the item unpublished
export const isDraft = d => d != null && d !== false && d !== 0 && !(typeof d === 'string' && /^\s*(false|no|off|0)?\s*$/i.test(d));
// 'draft' | 'scheduled' | 'published'
export function statusOf(item, schema, now = Date.now()) {
  if (!isObj(item)) return 'published';
  const n = names(schema);
  if (isDraft(item[n.draft])) return 'draft';
  const t = item[n.publishAt] ? Date.parse(item[n.publishAt]) : NaN;
  return t > now ? 'scheduled' : 'published';
}
// What the published site sees: every JSON asset with draft and not-yet-due items taken out of its arrays (at any
// depth; per file, the schema's field names). Unchanged files are returned as they are.
export function publishedJSON(json, now = Date.now()) {
  const out = {};
  for (const [file, data] of Object.entries(json ?? {})) {
    const schema = schemaOf(json, file), hide = it => statusOf(it, schema, now) !== 'published';
    const walk = v => {
      if (Array.isArray(v)) {
        const kept = v.filter(x => !hide(x)).map(walk);
        return kept.length !== v.length || kept.some((x, i) => x !== v[i]) ? kept : v;
      }
      if (isObj(v)) {
        let c = false;
        const o = Object.fromEntries(Object.entries(v).map(([k, x]) => { const y = walk(x); if (y !== x) c = true; return [k, y]; }));
        return c ? o : v;
      }
      return v;
    };
    out[file] = file.endsWith(SCHEMA_EXT) ? data : walk(data);
  }
  return out;
}

// ---------- lists: sortItems, groupItems (lib/items.js) ----------

// ---------- redirects ----------
// project.json redirects { from: to } resolved: chains flattened (a -> b -> c: a -> c, keeping the last #anchor),
// loops and targets that aren't built (built(name): a page or page/slug the site has) reported.
// -> { map: { from: to }, problems: [{ from, to, why }] }. URLs (https:, //, mailto:) are taken as they are.
export function resolveRedirects(redirects, built) {
  const map = {}, problems = [], r = redirects && typeof redirects === 'object' ? redirects : {};
  const ext = t => /^([a-z][\w+.-]*:|\/\/)/i.test(t);
  for (const [from, to0] of Object.entries(r)) {
    if (typeof to0 !== 'string' || !to0) { problems.push({ from, to: to0, why: 'has no target' }); continue; }
    let to = to0;
    const seen = new Set([from]);
    while (!ext(to) && typeof r[to.split('#')[0]] === 'string' && !built(to.split('#')[0])) { // a target that moved on too
      const base = to.split('#')[0], next = r[base];
      if (seen.has(base)) { to = null; break; }
      seen.add(base);
      to = next.includes('#') || !to.includes('#') ? next : next + to.slice(to.indexOf('#'));
    }
    if (to == null) { problems.push({ from, to: to0, why: `goes round in a loop (${[...seen].join(' → ')})` }); continue; }
    if (!ext(to) && !built(to.split('#')[0])) { problems.push({ from, to, why: `points to ${to.split('#')[0]}, which the site doesn't have (deleted, or a draft or scheduled item)` }); continue; }
    map[from] = to;
  }
  return { map, problems };
}

// ---------- RSS ----------
const xml = s => String(s ?? '').replace(/[<>&'"]/g, c => `&#${c.charCodeAt(0)};`);
const rfc822 = d => { const t = Date.parse(d); return Number.isFinite(t) ? new Date(t).toUTCString() : ''; };
// RSS 2.0. channel: { title, link, description, language, self }; items: [{ title, link, description, date, categories }]
export function rssFeed(channel, items) {
  const it = items.map(i => [
    '    <item>',
    `      <title>${xml(i.title)}</title>`,
    `      <link>${xml(i.link)}</link>`,
    `      <guid isPermaLink="true">${xml(i.link)}</guid>`,
    i.description && `      <description>${xml(i.description)}</description>`,
    rfc822(i.date) && `      <pubDate>${rfc822(i.date)}</pubDate>`,
    ...(i.categories ?? []).map(c => `      <category>${xml(c)}</category>`),
    '    </item>'].filter(Boolean).join('\n'));
  const newest = items.map(i => Date.parse(i.date)).filter(Number.isFinite).sort((a, b) => b - a)[0];
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${xml(channel.title)}</title>
    <link>${xml(channel.link)}</link>
    <description>${xml(channel.description || channel.title)}</description>
${channel.language ? `    <language>${xml(channel.language)}</language>\n` : ''}${channel.self ? `    <atom:link href="${xml(channel.self)}" rel="self" type="application/rss+xml"/>\n` : ''}${newest ? `    <lastBuildDate>${new Date(newest).toUTCString()}</lastBuildDate>\n` : ''}${it.join('\n')}${it.length ? '\n' : ''}  </channel>
</rss>
`;
}
// the feed fields of an item (schema names, else the usual ones)
export function feedFields(item, schema) {
  const pick = (k, alts) => (k ? at(item, k) : alts.map(a => item?.[a]).find(v => v != null && v !== ''));
  return {
    title: titleOf(item, schema),
    description: pick(schema?.summary, ['description', 'summary', 'excerpt']) ?? '',
    date: pick(schema?.date, ['date', 'publishAt', 'published', 'created']) ?? '',
    categories: [pick(null, ['tags', 'categories', 'category']) ?? []].flat().filter(x => typeof x === 'string'),
  };
}

// ---------- Markdown files as collection items ----------
// content/<name>/*.md: each file is an item. Its front matter (between --- lines at the top) gives the fields, the rest
// is `body`, and `slug` defaults to the file name. The project's JSON data gets the collection as `content/<name>`, so
// collection pages, Repeats, drafts, scheduling and feeds treat it like a JSON array.
//
// Front matter is a YAML subset: `key: value` (text, quoted or not; numbers written plainly like 3 or 2.5; true/false;
// null), inline lists `[a, b]`, block lists (`- a` lines), nested maps (indented keys), lists of maps (`- name: x`),
// block text (`|` keeps line breaks, `>` folds them; `-` strips the final newline), `#` comment lines and comments
// after quoted text, true/false, null and numbers (`draft: true # not yet`). Unquoted text is kept exactly: `C# tips #1` stays whole, `1.10` and `01234` stay text. What it can't read is an error.
const scalar = v => {
  v = v.trim();
  // a `#` comment after a quoted text, true/false, null or a number is left out; after other text it is part of it
  const c = /^(.*?)\s+#.*$/.exec(v);
  if (c && (/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')$/.test(c[1]) || typeof scalar(c[1]) !== 'string')) return scalar(c[1]);
  if (/^"(?:[^"\\]|\\.)*"$/.test(v)) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  if (v === 'true' || v === 'false') return v === 'true';
  if (v === 'null' || v === '~' || v === '') return null;
  if (/^-?(0|[1-9]\d*)(\.\d*[1-9])?$/.test(v) && Number.isFinite(+v)) return +v; // only numbers that read back the same
  return v;
};
const splitList = s => { // a, "b, c", 'd'  (commas inside quotes kept)
  const out = []; let cur = '', q = '';
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = ''; } else if (ch === '"' || ch === "'") { q = ch; cur += ch; } else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map(x => scalar(listItem(x)));
};
// a list item: ` # …` after it is a comment (`- Travel  # main`), unless the item is quoted
const listItem = v => (/^\s*["']/.test(v) ? v : v.replace(/\s+#.*$/, ''));
const indentOf = l => l.length - l.trimStart().length;
function parseYaml(src) {
  const lines = src.split('\n').map((text, n) => ({ text, n: n + 2 })).filter(l => l.text.trim() && !/^\s*#/.test(l.text));
  let i = 0;
  const fail = (l, why) => { throw new Error(`front matter line ${l.n}: ${why}: "${l.text.trim()}"`); };
  if (lines.some(l => /^\t/.test(l.text))) fail(lines.find(l => /^\t/.test(l.text)), 'indent with spaces, not tabs');
  // `|` / `>` text: the raw lines (blank ones too) indented deeper than the key
  const blockText = (style, keyIndent, at) => {
    const raw = src.split('\n'), out = [];
    let k = at.n - 1; // index in raw (lines are numbered from 2: the --- line is 1)
    let ind = null;
    for (; k < raw.length; k++) {
      const l = raw[k];
      if (!l.trim()) { out.push(''); continue; }
      if (indentOf(l) <= keyIndent) break;
      ind ??= indentOf(l);
      out.push(l.slice(Math.min(ind, indentOf(l))));
    }
    while (i < lines.length && lines[i].n - 2 < k) i++; // skip what the block used
    while (out.length && out.at(-1) === '') out.pop();
    let t = style[0] === '|' ? out.join('\n') : out.reduce((acc, l) => (l === '' ? acc + '\n' : acc && !acc.endsWith('\n') ? acc + ' ' + l : acc + l), '');
    return style.includes('-') ? t : t + '\n';
  };
  const value = (v, l, keyIndent) => {
    const t = v.trim().replace(/^(\[.*\]|[|>][+-]?)\s+#.*$/, '$1'); // a comment after a list or a | / > marker
    if (/^[|>][+-]?$/.test(t)) return blockText(t, keyIndent, l);
    if (t.startsWith('[')) { if (!t.endsWith(']')) fail(l, 'a list must end with ]'); return splitList(t.slice(1, -1)); }
    if (t.startsWith('{')) fail(l, 'write nested fields on indented lines instead of { }');
    if (t.startsWith('&') || t.startsWith('*') || t.startsWith('!')) fail(l, 'anchors, aliases and tags are not supported');
    return scalar(t);
  };
  // a map or a list starting at lines[i], all at indent `ind`
  const block = ind => {
    const first = lines[i];
    if (/^\s*-(\s|$)/.test(first.text)) {
      const arr = [];
      while (i < lines.length && indentOf(lines[i].text) === ind && /^\s*-(\s|$)/.test(lines[i].text)) {
        const l = lines[i], rest = l.text.slice(ind + 1).replace(/^\s+/, ''), col = l.text.length - rest.length;
        if (/^[\w.-]+\s*:(\s|$)/.test(rest) && !/^["']/.test(rest)) { lines[i] = { ...l, text: ' '.repeat(col) + rest }; arr.push(block(col)); continue; } // - key: v
        i++;
        if (!rest.trim()) { arr.push(i < lines.length && indentOf(lines[i].text) > ind ? block(indentOf(lines[i].text)) : null); continue; }
        arr.push(value(listItem(rest), l, ind));
      }
      return arr;
    }
    const obj = {};
    while (i < lines.length && indentOf(lines[i].text) === ind) {
      const l = lines[i], kv = /^\s*([\w.-]+|"[^"]*"|'[^']*')\s*:(?:\s+(.*))?$/.exec(l.text);
      if (!kv) fail(l, /^\s*-/.test(l.text) ? 'a list item where a field was expected' : 'expected key: value');
      const k = kv[1].replace(/^["']|["']$/g, '');
      if (k in obj) fail(l, `"${k}" is set twice`);
      i++;
      if (kv[2] != null && kv[2].trim()) obj[k] = value(kv[2], l, ind);
      else if (i < lines.length && (indentOf(lines[i].text) > ind || (indentOf(lines[i].text) === ind && /^\s*-(\s|$)/.test(lines[i].text)))) obj[k] = block(indentOf(lines[i].text));
      else obj[k] = null;
    }
    return obj;
  };
  if (!lines.length) return {};
  if (indentOf(lines[0].text)) fail(lines[0], 'the first field must not be indented');
  const data = block(0);
  if (i < lines.length) fail(lines[i], 'unexpected indentation');
  if (Array.isArray(data)) fail(lines[0], 'front matter must be fields (key: value), not a list');
  return data;
}
export function parseFrontMatter(text) {
  const src = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = /^---[ \t]*\n([^]*?)\n?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(src);
  if (!m) { if (/^---[ \t]*\n/.test(src)) throw new Error('front matter: no closing --- line'); return { data: {}, body: src }; }
  return { data: parseYaml(m[1]), body: src.slice(m[0].length).replace(/^\n+/, '') };
}
// An item as a Markdown file: front matter for its fields (parseFrontMatter reads it back the same), then `body`.
// `slug` is left out when it is the file name. original: the file's current text: then only the fields that changed
// are rewritten; the others keep their lines as written (comments, quoting, > and | text, block lists), and so do
// comment lines and the body when it is unchanged.
export function toMarkdownFile(item, fileSlug, original) {
  if (original != null) { try { const r = patchMarkdownFile(item, fileSlug, original); if (r != null) return r; } catch { /* unreadable: write it fresh */ } }
  const lines = [];
  for (const [k, v] of Object.entries(item)) if (k !== 'body' && !(k === 'slug' && String(v) === fileSlug)) lines.push(...fieldLines(k, v));
  const body = item.body == null ? '' : String(item.body);
  return `---\n${lines.join('\n')}${lines.length ? '\n' : ''}---\n${body && !body.endsWith('\n') ? body + '\n' : body}`;
}
// one top-level field as front matter lines
function fieldLines(k0, v0) {
  const plain = s => /^[^\s"'[\]{}&*!|>#%@`,?:-][^:#]*$/.test(s) && !/\s$/.test(s) && scalar(s) === s && !s.includes(': ');
  const str = s => (s.includes('\n') ? null : plain(s) ? s : JSON.stringify(s));
  const lines = [];
  const put = (k, v, ind) => {
    const pad = ' '.repeat(ind), key = /^[\w.-]+$/.test(k) ? k : JSON.stringify(k);
    if (v === null || v === undefined) return lines.push(`${pad}${key}:`);
    if (typeof v === 'string') {
      if (str(v) != null) return lines.push(`${pad}${key}: ${str(v)}`);
      lines.push(`${pad}${key}: |${v.endsWith('\n') ? '' : '-'}`);
      for (const l of v.replace(/\n$/, '').split('\n')) lines.push(l ? `${pad}  ${l}` : '');
      return;
    }
    if (typeof v !== 'object') return lines.push(`${pad}${key}: ${v}`);
    if (Array.isArray(v)) {
      if (!v.length) return lines.push(`${pad}${key}: []`);
      const flat = v.every(x => x === null || typeof x !== 'object') && v.every(x => typeof x !== 'string' || str(x) != null);
      const inline = flat && `[${v.map(x => (typeof x === 'string' ? (plain(x) && !x.includes(',') ? x : JSON.stringify(x)) : String(x))).join(', ')}]`;
      if (inline && inline.length < 80) return lines.push(`${pad}${key}: ${inline}`);
      lines.push(`${pad}${key}:`);
      for (const x of v) {
        if (x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length) {
          const start = lines.length;
          for (const [k2, v2] of Object.entries(x)) put(k2, v2, ind + 4);
          lines[start] = `${pad}  - ${lines[start].slice(ind + 4)}`;
        } else if (typeof x === 'string' && str(x) != null) lines.push(`${pad}  - ${str(x)}`);
        else lines.push(`${pad}  - ${JSON.stringify(x)}`);
      }
      return;
    }
    if (!Object.keys(v).length) return lines.push(`${pad}${key}: null`);
    lines.push(`${pad}${key}:`);
    for (const [k2, v2] of Object.entries(v)) put(k2, v2, ind + 2);
  };
  put(k0, v0, 0);
  return lines;
}
// the front matter's top-level fields as blocks of lines ({ key, lines }; key null: a comment or blank line)
function fmBlocks(fm) {
  const blocks = [];
  for (const l of fm.split('\n')) {
    const k = /^(?:"((?:[^"\\]|\\.)*)"|([\w.-]+))\s*:(\s|$)/.exec(l);
    if (k) blocks.push({ key: k[1] != null ? JSON.parse(`"${k[1]}"`) : k[2], lines: [l] });
    else if ((/^\s/.test(l) || !l.trim() || /^-(\s|$)/.test(l)) && blocks.at(-1)?.key != null) blocks.at(-1).lines.push(l); // its value's lines
    else blocks.push({ key: null, lines: [l] });
  }
  for (const b of blocks) while (b.key != null && b.lines.length > 1 && !b.lines.at(-1).trim()) { b.lines.pop(); blocks.splice(blocks.indexOf(b) + 1, 0, { key: null, lines: [''] }); } // blank lines after a field are not part of it
  return blocks;
}
function patchMarkdownFile(item, fileSlug, original) {
  const m = /^---[ \t]*\n([^]*?)\n?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(original);
  if (!m) return null;
  const { data, body } = parseFrontMatter(original), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const want = Object.fromEntries(Object.entries(item).filter(([k, v]) => k !== 'body' && !(k === 'slug' && String(v) === fileSlug)));
  const blocks = fmBlocks(m[1]), out = [], done = new Set();
  for (const b of blocks) {
    if (b.key == null) { out.push(...b.lines); continue; }
    if (done.has(b.key)) continue; // a repeated key: the last one counted when read; written once
    done.add(b.key);
    if (!(b.key in want)) continue; // removed
    if (same(data[b.key], want[b.key])) { out.push(...blocks.filter(x => x.key === b.key).at(-1).lines); continue; }
    const nl = fieldLines(b.key, want[b.key]), c = b.lines.length === 1 && nl.length === 1 && /\s+(#.*)$/.exec(b.lines[0]);
    // a comment after the old value stays when the new one is not plain text (where # would become part of it)
    if (c && typeof scalar(nl[0].slice(nl[0].indexOf(':') + 1) + ' ' + c[1]) !== 'string') nl[0] += ' ' + c[1];
    out.push(...nl);
  }
  for (const [k, v] of Object.entries(want)) if (!done.has(k)) out.push(...fieldLines(k, v));
  const nb = item.body == null ? '' : String(item.body);
  const tail = nb === body ? original.slice(m[0].length) : nb && !nb.endsWith('\n') ? nb + '\n' : nb;
  return `---\n${out.join('\n')}${out.length ? '\n' : ''}---\n${tail}`;
}
// files: { 'posts/hello.md': text, … } (paths inside content/) -> { 'content/posts': [items] }, errors: [{ file, error }]
// fileOf (optional) gets { 'content/posts': { <slug>: 'hello.md' } }: the file each item came from (the editor saves to it)
export function markdownCollections(files, errors = [], fileOf = {}) {
  const out = {};
  for (const [f, text] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const i = f.lastIndexOf('/');
    if (i < 0) { errors.push({ file: `content/${f}`, error: 'put Markdown items in a folder: content/<collection>/<item>.md' }); continue; }
    try {
      const { data, body } = parseFrontMatter(text);
      const col = (out[`content/${f.slice(0, i)}`] ??= []), item = { slug: f.slice(i + 1).replace(/\.(md|markdown)$/i, ''), ...data, body };
      const twin = col.find(x => slugify(x.slug) === slugify(item.slug)); // compared as URLs: Hello World.md = hello-world.md
      if (twin) { errors.push({ file: `content/${f}`, error: `slug "${item.slug}" is already used by another file in content/${f.slice(0, i)}${String(twin.slug) === String(item.slug) ? '' : ` ("${twin.slug}": both get the URL …/${slugify(item.slug)})`}: each item needs its own` }); continue; }
      col.push(item);
      (fileOf[`content/${f.slice(0, i)}`] ??= {})[String(item.slug)] = f.slice(i + 1);
    } catch (e) { errors.push({ file: `content/${f}`, error: e.message }); }
  }
  return out;
}
