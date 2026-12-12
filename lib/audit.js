// Accessibility and SEO audit of a project's pages. Isomorphic: the build prints the findings as warnings and the
// editor's Audit window lists them (each one selects the object it's about).
//
// auditSite({ pages, ctx, assets, project }) -> [{ page, id, name, level, rule, message }]
//   pages:  { name: tree } with prefabs expanded;  ctx: a render ctx (makeCtx: customs, behaviours, json, text, tokens,
//   pages, collections);  assets: [{ path, type, size }];  project: project.json (siteUrl, languages)
//   level:  'error' (broken for some visitors) | 'warning' (worth fixing) | 'info' (worth a look)
// Only base values are checked (not breakpoint or language overrides). Text holding {{bindings}} is taken as unknown
// content: it is neither reported as empty nor checked for wording.
import { componentDef, withDefaults, fontAssets, TOKEN } from './components.js';
import { getComponent, effectiveTree, sortBreakpoints, walk } from './node.js';
import { languagesOf, langKey } from './i18n.js';
import { unconnected, formIdOf, SERVICE } from './forms.js';
import { slugify } from './items.js';
import { publishedJSON, resolveRedirects } from './content.js';
import { getPath, slug as slugOf, collectionItems } from './render.js';

export const RULES = {
  'page-title': { level: 'warning', title: 'Page has no title' },
  'page-description': { level: 'warning', title: 'Page has no description' },
  'title-length': { level: 'info', title: 'Title is long' },
  'description-length': { level: 'info', title: 'Description is long' },
  'duplicate-title': { level: 'warning', title: 'Same title as another page' },
  'no-h1': { level: 'warning', title: 'No main heading (h1)' },
  'multiple-h1': { level: 'info', title: 'More than one h1' },
  'heading-skip': { level: 'warning', title: 'Heading level skipped' },
  'img-alt': { level: 'warning', title: 'Image without alt text' },
  'link-name': { level: 'error', title: 'Link has no text' },
  'link-text': { level: 'warning', title: 'Vague link text' },
  'link-empty': { level: 'warning', title: 'Link goes nowhere' },
  'broken-link': { level: 'error', title: 'Link to a page that does not exist' },
  'missing-anchor': { level: 'warning', title: 'Link to an anchor that does not exist' },
  'button-name': { level: 'error', title: 'Button has no text' },
  'field-label': { level: 'warning', title: 'Input field without a label' },
  'form-unconnected': { level: 'info', title: 'Form not set up yet' }, // a template's form, until its Form Id is entered
  'feed-site-url': { level: 'info', title: 'RSS feed needs the Site URL' }, // a note: a fresh blog has no address yet
  'form-id': { level: 'warning', title: 'Form Id is not an id' },
  'field-unnamed': { level: 'warning', title: 'Form field without a name' },
  'iframe-title': { level: 'warning', title: 'Embedded frame without a title' },
  contrast: { level: 'error', title: 'Text contrast too low' },
  'missing-asset': { level: 'error', title: 'File not found in assets' },
  'heavy-image': { level: 'warning', title: 'Large image file' },
  'heavy-page': { level: 'warning', title: 'Page loads a lot of data' },
  'collection-empty': { level: 'error', title: 'Collection page has no items' },
  'duplicate-slug': { level: 'error', title: 'Two items have the same slug' },
  'prefab-missing': { level: 'error', title: 'Spawns a prefab that does not exist' },
  'redirect-broken': { level: 'warning', title: 'Redirect that goes nowhere' },
  'binding-missing': { level: 'warning', title: 'Binding finds no field in some items' },
  'draft-unclear': { level: 'warning', title: 'Draft value is not true or false' },
  'invalid-nesting': { level: 'error', title: 'Element inside one that cannot hold it' },
  'text-overflow': { level: 'warning', title: 'Text does not fit its box' }, // editor only: needs the laid-out page
};
// interactive elements: one inside a link or button is invalid HTML, and browsers and screen readers handle it badly
const INTERACTIVE = new Set(['Link', 'Button', 'InputField', 'Dropdown', 'Toggle', 'Slider', 'NavigationMenu', 'SocialLinks', 'Accordion', 'IFrame', 'VideoEmbed', 'Map', 'Form', 'LanguageSwitcher', 'Pagination']);
const PHRASING = new Set(['p', 'span', 'label', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'button', 'strong', 'em', 'small']); // can't hold blocks

const HEAVY_IMAGE = 500 * 1024, HEAVY_PAGE = 3 * 1024 * 1024;
const VAGUE = new Set(['click here', 'here', 'click', 'read more', 'more', 'learn more', 'link', 'this', 'this link', 'go', 'details', 'more info']);
const dynamic = v => typeof v === 'string' && v.includes('{{');
const stripTags = s => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z]+;|&#\d+;/gi, 'x').replace(/\s+/g, ' ').trim();
const kb = n => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

// ---------- colours (WCAG 2 contrast) ----------
const NAMED = { white: [255, 255, 255, 1], black: [0, 0, 0, 1], transparent: [0, 0, 0, 0] };
// '#rgb' '#rgba' '#rrggbb' '#rrggbbaa' 'rgb()' 'rgba()' 'white' 'black' 'transparent' -> [r, g, b, a] or null (unknown)
export function parseColor(v, tokens) {
  if (typeof v !== 'string') return null;
  v = v.trim();
  if (TOKEN.test(v)) return parseColor(tokens?.colors?.[v.slice(1)], null); // design token ($accent)
  if (NAMED[v.toLowerCase()]) return NAMED[v.toLowerCase()];
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v);
  if (m) {
    let h = m[1];
    if (h.length < 6) h = [...h].map(c => c + c).join('');
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1);
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(v);
  if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]];
  return null;
}
const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1); // top composited on an opaque colour
const lum = c => { const [r, g, b] = c.slice(0, 3).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const hex = c => '#' + c.slice(0, 3).map(x => Math.round(x).toString(16).padStart(2, '0')).join('');

// ---------- the audit ----------
export function auditSite({ pages, ctx, assets = [], project = {} }) {
  const out = [], sizes = new Map(assets.map(a => [a.path, a])), tokens = ctx.tokens ?? project.tokens;
  const defOf = c => componentDef(c.type, ctx.customs, ctx.behaviours);
  const props = c => withDefaults(defOf(c), c.props);
  const titles = new Map(); // title -> [page]
  const anchors = {}; // page -> Set of ids (Element.id, Markdown heading slugs) ; null = unknown (HTML component)
  const pageLinks = []; // [{ page, node, href }] checked once every page's anchors are known

  // the page as each breakpoint and language shows it: their overrides can break what the base passes (a phone font
  // size, a translated label). Findings the base version doesn't have are reported with the variant's name.
  const bps = sortBreakpoints(ctx.breakpoints ?? project.breakpoints), langs = languagesOf(project).slice(1);
  const variants = root => {
    const has = k => JSON.stringify(root).includes(`"${k}":`), vs = [];
    bps.forEach((b, i) => { if (has(b.name)) vs.push({ label: b.name, tree: effectiveTree(root, bps.slice(0, i + 1).map(x => x.name)) }); });
    for (const L of langs) if (has(langKey(L.code))) vs.push({ label: L.name || L.code, tree: effectiveTree(root, [langKey(L.code)]) });
    return vs;
  };
  for (const [page, root] of Object.entries(pages)) {
    if (!root) continue;
    const base = auditPage(page, root, null), seen = new Set(base.map(f => `${f.id}|${f.rule}`));
    out.push(...base);
    for (const v of variants(root)) for (const f of auditPage(page, v.tree, v.label)) {
      const k = `${f.id}|${f.rule}`;
      if (!seen.has(k)) { seen.add(k); out.push({ ...f, variant: v.label, message: `${v.label}: ${f.message}` }); }
    }
  }
  function auditPage(page, root, variant) {
    const out = [];
    const add = (node, rule, message) => out.push({ page, id: node?.id ?? root.id, name: node?.name ?? root.name, level: RULES[rule].level, rule, message });
    const canvas = props(getComponent(root, 'Canvas') ?? { type: 'Canvas' });
    const meta = getComponent(root, 'PageMeta')?.props ?? {};
    const isTemplate = !!canvas.collection;

    // {{item.x}} bindings in `nodes` (not in an inner Repeat: that has its own items) that some items have no field for,
    // and draft fields that read neither true nor false
    const itemChecks = (owner, items, nodes, source) => {
      const uses = new Map(); // field -> node
      const scan = n => {
        for (const c of n.components ?? []) for (const m of JSON.stringify(c.props ?? {}).matchAll(/\{\{\s*item\.([\w-]+)([^}]*)\}\}/g)) if (!/\|\s*default\b/.test(m[2]) && !uses.has(m[1])) uses.set(m[1], n);
        if (!getComponent(n, 'Repeat')) (n.children ?? []).forEach(scan);
      };
      nodes.forEach(scan);
      for (const [f, n] of uses) {
        const lack = items.filter(it => it && typeof it === 'object' && (it[f] === undefined || it[f] === null));
        if (lack.length) add(n, 'binding-missing', `{{item.${f}}} finds no field in ${lack.length} of ${items.length} items of ${source}${lack.length < items.length ? ` (${lack.slice(0, 3).map(it => `"${it.title ?? it.name ?? it.slug ?? '?'}"`).join(', ')}${lack.length > 3 ? ', …' : ''})` : ''}: it shows nothing there. Add the field, or end the binding with | default: text.`);
      }
      const odd = items.filter(it => it && typeof it === 'object' && 'draft' in it && it.draft != null && typeof it.draft !== 'boolean');
      if (odd.length) add(owner, 'draft-unclear', `${odd.length} item(s) of ${source} have draft: ${odd.slice(0, 3).map(it => JSON.stringify(it.draft)).join(', ')}. Only true or false is clear; anything but false/no/empty is taken as a draft, so the item is not published.`);
    };

    // --- titles and descriptions ---
    const title = String(canvas.title ?? '').trim(), desc = String(canvas.description ?? '').trim();
    if (!title) add(root, 'page-title', `No title: browsers, search results and shared links show "${page}". Set Canvas › Title.`);
    else if (!dynamic(title) && !variant) {
      if (title.length > 60) add(root, 'title-length', `The title is ${title.length} characters; search results cut titles after about 60.`);
      titles.set(title, [...(titles.get(title) ?? []), page]);
    }
    if (!desc && !meta.noindex && page !== '404') add(root, 'page-description', 'No description: search engines and link previews make one up. Set Canvas › Description (about 150 characters).');
    else if (desc.length > 160 && !dynamic(desc)) add(root, 'description-length', `The description is ${desc.length} characters; search results cut it after about 160.`);

    // --- collection pages: items to build, each with its own address ---
    if (isTemplate && !variant && ctx.json?.[canvas.collection] !== undefined) { // a missing file is missing-asset
      const found = getPath(ctx.json[canvas.collection], canvas.collectionPath ?? '');
      const items = found == null ? null : Array.isArray(found) ? found : typeof found === 'object' ? Object.values(found) : null;
      if (!items) add(root, 'collection-empty', `Canvas › Collection Path "${canvas.collectionPath ?? ''}" finds no list in ${canvas.collection}, so no ${page}/… pages are built. ${canvas.collection.startsWith('content/') ? 'A Markdown folder is the list itself: leave Collection Path empty.' : 'Check the path (for example "posts").'}`);
      else if (!items.length) add(root, 'collection-empty', `${canvas.collection}${canvas.collectionPath ? ` › ${canvas.collectionPath}` : ''} is empty, so no ${page}/… pages are built.`);
      else if (!canvas.groupBy) {
        const seen = new Map();
        for (const [i, it] of items.entries()) { const s = slugOf(String(getPath(it, canvas.slugField || 'slug') ?? i)); seen.set(s, (seen.get(s) ?? 0) + 1); }
        const dup = [...seen].filter(([, n]) => n > 1).map(([s]) => s);
        if (dup.length) add(root, 'duplicate-slug', `Several items in ${canvas.collection} have the slug ${dup.map(s => `"${s}"`).join(', ')}: the later ones are published at ${page}/${dup[0]}-2 and so on, and links to ${page}/${dup[0]} reach only the first. Give each item its own ${canvas.slugField || 'slug'}.`);
      }
      if (items?.length && !canvas.groupBy) itemChecks(root, items, [root], canvas.collection);
    }
    // Repeats over a file: the same checks on the rows
    if (!variant) for (const [n] of walk(root)) {
      const r = getComponent(n, 'Repeat'), rp = r && props(r);
      if (!rp?.source || dynamic(rp.source) || rp.groupBy || ctx.json?.[rp.source] === undefined) continue;
      const found = getPath(ctx.json[rp.source], rp.path ?? '');
      const items = Array.isArray(found) ? found : found && typeof found === 'object' ? Object.values(found) : [];
      if (items.length) itemChecks(n, items, n.children ?? [], rp.source + (rp.path ? ` › ${rp.path}` : ''));
    }

    // --- walk the page in document order ---
    const ids = new Set(), linksBefore = pageLinks.length;
    let headings = [], used = new Map(); // asset path -> size, for the page weight
    const useAsset = (node, path, kind) => {
      if (!path || dynamic(path) || /^[a-z][\w+.-]*:|^\/\//i.test(path)) return; // bound or a URL
      const a = sizes.get(path);
      if (!a) { if (ctx.json?.[path] === undefined) add(node, 'missing-asset', `${kind} "${path}" is not in assets/.`); return; } // content/<name>: Markdown collections
      used.set(path, a.size ?? 0);
      if (a.type === 'image' && a.size > HEAVY_IMAGE && !/\.svg$/i.test(path)) add(node, 'heavy-image', `${path} is ${kb(a.size)}. Resize or compress it (most photos need less than 300 KB).`);
    };
    const markdownOf = p => (p.src ? ctx.text?.[p.src] ?? '' : p.text ?? '');

    const visit = (node, chain) => {
      chain = [...chain, node];
      const shown = !chain.some(n => n.active === false); // hidden objects (or hidden at this breakpoint) are not headings
      for (const c of node.components ?? []) {
        const d = defOf(c), p = props(c);
        // files the component points at
        for (const [k, s] of Object.entries(d?.props ?? {})) {
          const v = p[k];
          if (typeof v !== 'string' || !v) continue;
          if (s.type?.startsWith('asset:')) useAsset(node, v, k);
          else if (s.asset === 'font') for (const f of fontAssets(v)) useAsset(node, f, 'Font');
          if (s.type === 'href') pageLinks.push({ page, node, href: v, prop: `${c.type}.${k}` });
        }
        if (c.type === 'Element' && p.id) ids.add(p.id);
        if (c.type === 'HTML') ids.add(null); // raw HTML may hold any id
        if (shown && c.type === 'Text' && /^h[1-6]$/.test(p.tag)) headings.push({ node, level: +p.tag[1], text: stripTags(p.text) });
        if (c.type === 'Markdown') {
          let fence = false;
          for (const l of markdownOf(p).split('\n')) {
            if (/^\s*(```|~~~)/.test(l)) fence = !fence;
            const m = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
            if (m) { if (shown) headings.push({ node, level: m[1].length, text: m[2] }); ids.add(slugify(m[2])); }
          }
          for (const m of markdownOf(p).matchAll(/\]\(\s*([^)\s]+)/g)) pageLinks.push({ page, node, href: m[1], prop: 'Markdown link' });
        }
        if (c.type === 'NavigationMenu') for (const l of String(p.items ?? '').split('\n')) {
          const [label, link = ''] = l.split('|').map(s => s.trim());
          if (label && link) pageLinks.push({ page, node, href: link, prop: `menu item "${label}"` });
        }
        if (c.type === 'Image' && p.sprite && !p.alt && p.element === 'img' && !dynamic(p.sprite))
          add(node, 'img-alt', 'No alt text: screen readers and search engines skip it. Describe the image in Image › Alt, or set Element to background if it is only decoration.');
        if (c.type === 'InputField' && !String(p.placeholder ?? '').trim())
          add(node, 'field-label', 'Screen readers announce this field without a name. Set a Placeholder (it is also the field\'s label for assistive technology).');
        if (c.type === 'Form' && unconnected(p))
          add(node, 'form-unconnected', `Not set up yet: until Form › Form Id ${String(p.formId ?? '').trim() ? 'holds a form id' : 'is filled in'}, visitors who send it are told the form isn't set up, and nothing is sent. ${p.provider === 'mailto' ? 'Put your email address in Form Id.' : `Create a free form at ${p.provider} and paste its id into Form Id (or pick another Provider).`}`);
        else if (c.type === 'Form' && SERVICE[p.provider] && /[/:\s]/.test(formIdOf(p)))
          add(node, 'form-id', (other => (other ? `This looks like a ${other} form address: set Provider to ${other}.`
            : `Form › Form Id should be the ${p.provider} form's id only, e.g. xyzabcd (the part after ${SERVICE[p.provider]}), not "${formIdOf(p)}".`))(Object.keys(SERVICE).find(k => k !== p.provider && formIdOf({ provider: k, formId: p.formId }) !== String(p.formId ?? '').trim())));
        // spawning: the prefab an Instantiate event or a prefab field names must exist (checked when prefabs are known)
        if (ctx.prefabs) for (const [k, s] of Object.entries(d?.props ?? {})) {
          const v = p[k], miss = n => !Object.hasOwn(ctx.prefabs, n);
          if (s.type === 'prefab' && v && miss(v)) add(node, 'prefab-missing', `${c.type.replace(/^behaviour:/, '')} › ${k} names the prefab "${v}", which the project doesn't have.`);
          if (s.type === 'event' && Array.isArray(v)) for (const x of v) if (x?.call === 'instantiate' && (!x.arg || miss(x.arg)))
            add(node, 'prefab-missing', x.arg ? `${c.type} › ${k}: Prefab.Instantiate names "${x.arg}", which the project doesn't have.` : `${c.type} › ${k}: Prefab.Instantiate has no prefab picked.`);
        }
        // a control's value is sent under its name: without one the form sends nothing for it
        if (['InputField', 'Toggle', 'Dropdown', 'Slider'].includes(c.type) && !String(p.name ?? '').trim() && !(c.type === 'Toggle' && p.group)
          && chain.some(n => n !== node && (n.components ?? []).some(k => k.type === 'Form')))
          add(node, 'field-unnamed', `The form doesn't send this field: set ${c.type} › Name (for example email).`);
        if (c.type === 'IFrame' && p.src && !String(p.title ?? '').trim()) add(node, 'iframe-title', 'Set IFrame › Title so screen-reader users know what the frame holds.');
        if (c.type === 'Text') checkContrast(node, p, chain);
      }
      // nesting: interactive inside a link/button; children inside text whose tag holds only text
      if (node.active !== false && !chain.some(n => n.active === false)) {
        const inter = (node.components ?? []).find(c => INTERACTIVE.has(c.type)), outer = chain.slice(0, -1).findLast(n => getComponent(n, 'Link') || getComponent(n, 'Button'));
        if (inter && outer) add(node, 'invalid-nesting', `${node.name} (${inter.type}) is inside the ${getComponent(outer, 'Link') ? 'link' : 'button'} ${outer.name}. Links and buttons can't hold other interactive elements: move it out, or make ${outer.name} a plain object.`);
        const t = getComponent(node, 'Text'), tag = t && String(props(t).tag ?? 'div');
        if (t && PHRASING.has(tag) && (node.children ?? []).some(k => k.active !== false)) add(node, 'invalid-nesting', `${node.name} is a <${tag}> with objects inside it, which browsers move out of it. Set Text › Tag to div, or move the children to a parent object.`);
      }
      const link = getComponent(node, 'Link'), button = getComponent(node, 'Button');
      if (link || button) {
        const name = accessibleName(node);
        if (link) {
          const href = String(props(link).href ?? '').trim();
          if (!href) add(node, 'link-empty', 'Link › Href is empty, so the link does nothing. Set a page, URL or #anchor.');
          if (name === '') add(node, 'link-name', 'This link has no text, alt text or label, so screen readers read out its address. Add a Text, an Image alt, or an Icon label.');
          else if (name && VAGUE.has(name.toLowerCase().replace(/[.…!:>»→\s]+$/, ''))) add(node, 'link-text', `"${name}" doesn't say where the link goes. Use words that make sense on their own (e.g. "Read the pricing guide").`);
        } else if (name === '') add(node, 'button-name', 'This button has no text or label, so screen readers just say "button". Add a Text, an Image alt, or an Icon label.');
      }
      for (const k of node.children ?? []) visit(k, chain);
    };

    // text colour against the nearest painted background above it (null: unknown, e.g. an image or a gradient)
    function checkContrast(node, p, chain) {
      if (!stripTags(p.text) || dynamic(p.color) || chain.some(n => n.active === false)) return;
      const fg = parseColor(p.color, tokens);
      if (!fg || fg[3] === 0) return;
      let layers = [];
      for (let i = chain.length - 1; i >= 0; i--) {
        const bg = paintOf(chain[i]);
        if (bg === undefined) continue; // paints nothing
        if (bg === null) return; // an image, gradient or custom style: can't tell
        layers.push(bg);
        if (bg[3] >= 1) break;
      }
      let base = [255, 255, 255, 1]; // the browser's default page colour
      if (layers.at(-1)?.[3] >= 1) base = layers.pop();
      for (const l of layers.reverse()) base = over(l, base);
      const ratio = contrast(over(fg, base), base);
      const style = p.textStyle && tokens?.textStyles?.[p.textStyle];
      const size = +(style?.size ?? p.size) || 16, weight = String(style?.weight ?? p.weight);
      const large = size >= 24 || (size >= 18.66 && (weight === 'bold' || +weight >= 600));
      const need = large ? 3 : 4.5;
      if (ratio < need) add(node, 'contrast', `Contrast ${ratio.toFixed(2)}:1 between ${hex(over(fg, base))} and ${hex(base)}; ${large ? 'large' : 'body'} text needs ${need}:1 (WCAG AA). Darken or lighten one of them.`);
    }
    // what a node paints behind its children: [r,g,b,a], undefined (nothing), or null (unknown)
    function paintOf(n) {
      let paint;
      for (const c of n.components ?? []) {
        const p = props(c);
        if (c.type === 'Canvas') paint = parseColor(p.background, tokens) ?? null;
        else if (c.type === 'Image') paint = p.sprite ? null : parseColor(p.color, tokens) ?? null;
        else if (c.type === 'RawImage' || c.type === 'Video' || c.type === 'Shape' || c.type === 'SVG') paint = null;
        else if (c.type === 'Button' && p.transition === 'tint' && !getComponent(n, 'Image')?.props?.sprite) {
          const t = parseColor(p.interactable === false ? p.disabled : p.normal, tokens);
          paint = t ?? null;
        } else if (c.type === 'Style' && /background/i.test(String(p.css ?? '') + String(p.rules ?? ''))) paint = null;
      }
      return paint;
    }
    // text a screen reader would read for a link/button: '' = nothing, null = unknown (bound or custom content)
    function accessibleName(n) {
      let unknown = false;
      const parts = [];
      const go = x => {
        for (const c of x.components ?? []) {
          const p = props(c), d = defOf(c);
          if (c.type === 'Text') { if (dynamic(p.text)) unknown = true; parts.push(stripTags(p.text)); }
          else if (c.type === 'Image') parts.push(p.alt ?? '');
          else if (c.type === 'Icon') parts.push(p.label ?? '');
          else if (c.type === 'Element') parts.push(p.ariaLabel ?? '');
          else if (c.type === 'Markdown' || c.type === 'HTML' || d?.custom || d?.extension || c.type === 'SocialLinks' || c.type === 'VideoEmbed') unknown = true;
        }
        for (const k of x.children ?? []) go(k);
      };
      go(n);
      const s = parts.join(' ').replace(/\s+/g, ' ').trim();
      return s || (unknown ? null : '');
    }

    visit(root, []);

    // --- headings ---
    const h1 = headings.filter(h => h.level === 1);
    if (!h1.length && !isTemplate) add(root, 'no-h1', headings.length
      ? `The first heading is h${headings[0].level}. Give the page one h1 (Text › Tag) that says what it is about.`
      : 'No headings. Give the page one h1 (Text › Tag) that says what it is about; search engines and screen readers rely on it.');
    else if (!h1.length && isTemplate) add(root, 'no-h1', 'No h1 on this template: every item page will lack a main heading. Set the item title\'s Text › Tag to h1.');
    if (h1.length > 1) add(h1[1].node, 'multiple-h1', `${h1.length} h1 headings. One per page is clearest; use h2 for sections.`);
    for (let i = 1; i < headings.length; i++) {
      const a = headings[i - 1], b = headings[i];
      if (b.level > a.level + 1) add(b.node, 'heading-skip', `h${b.level}${b.text ? ` "${b.text.slice(0, 40)}"` : ''} follows h${a.level}: screen-reader users navigate by level. Use h${a.level + 1}.`);
    }

    // --- page weight ---
    const total = [...used.values()].reduce((a, b) => a + b, 0);
    if (total > HEAVY_PAGE && !variant) add(root, 'heavy-page', `The files this page uses add up to ${kb(total)}; it will load slowly on mobile networks.`);
    if (!variant) anchors[page] = ids;
    else pageLinks.length = linksBefore; // links are checked on the base version
    return out;
  }

  // --- links between pages (now that every page's anchors are known) ---
  const known = new Set(ctx.pages ?? Object.keys(pages)), cols = new Set(ctx.collections ?? []);
  for (const { page, node, href, prop } of pageLinks) {
    const add = (rule, message) => out.push({ page, id: node.id, name: node.name, level: RULES[rule].level, rule, message });
    if (!href || dynamic(href) || /^[a-z][\w+.-]*:|^\/\/|^\/|^\?/i.test(href)) continue; // URL, mailto:, site-root path
    const [target, anchor] = href.split('#'), p = target || page;
    if (target) {
      const i = target.lastIndexOf('/');
      const ok = known.has(target) || (i > 0 && cols.has(target.slice(0, i))) || /\.[a-z0-9]{1,5}$/i.test(target); // a page, a collection item, or a file (public/)
      if (!ok) { add('broken-link', `${prop} points at "${target}", which is not a page. Pages: ${[...known].slice(0, 8).join(', ')}${known.size > 8 ? '…' : ''}.`); continue; }
    }
    if (anchor && anchors[p] && !anchors[p].has(null) && !anchors[p].has(anchor))
      add('missing-anchor', `${prop} points at #${anchor}, but no object on ${p === page ? 'this page' : `"${p}"`} has that id (Element › Id).`);
  }

  // --- the same title on several pages ---
  for (const [t, ps] of titles) if (ps.length > 1) for (const page of ps)
    out.push({ page, id: pages[page].id, name: pages[page].name, level: RULES['duplicate-title'].level, rule: 'duplicate-title', message: `"${t}" is also the title of ${ps.filter(x => x !== page).join(', ')}. Give each page its own title.` });

  // --- project.json redirects: each must reach a page the site has, without going round in a loop ---
  if (project.redirects && Object.keys(project.redirects).length) {
    const json = publishedJSON(ctx.json ?? {}), built = new Set();
    for (const [name, tree] of Object.entries(pages)) {
      const items = collectionItems(tree, { ...ctx, json });
      if (!items) built.add(name); else for (const it of items) built.add(`${name}/${it.slug}`);
    }
    for (const p of resolveRedirects(project.redirects, n => built.has(n)).problems)
      out.push({ page: 'project.json', id: null, name: 'redirects', level: RULES['redirect-broken'].level, rule: 'redirect-broken', message: `The redirect from ${p.from} ${p.why}, so the build leaves it out. Edit or remove it in project.json › redirects.` });
  }

  // --- project.json spawnable: prefabs named only in code must exist ---
  if (ctx.prefabs && Array.isArray(project.spawnable)) for (const n of project.spawnable) if (!Object.hasOwn(ctx.prefabs, String(n)))
    out.push({ page: 'project.json', id: null, name: 'spawnable', level: RULES['prefab-missing'].level, rule: 'prefab-missing', message: `"${n}" in project.json › spawnable is not a prefab of the project.` });

  // --- RSS feeds link to their posts by full address: they need the Site URL ---
  let site = ''; try { site = new URL(project.siteUrl).href; } catch {}
  if (!site) for (const [page, tree] of Object.entries(pages)) {
    const cv = tree.components?.find(c => c.type === 'Canvas')?.props;
    if (cv?.feed && cv.collection) out.push({ page, id: tree.id, name: tree.name, level: RULES['feed-site-url'].level, rule: 'feed-site-url', message: "This page's RSS feed isn't built: a feed links to posts by their full address. Set the Site URL (Project Settings › Site URL, e.g. https://example.com/)." });
  }

  const order = { error: 0, warning: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
