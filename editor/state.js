// Editor state store. Every panel imports this; see CONTRACT.md "Editor".
import { findNode, walk, setProp as setPath, getProp, newNode, newId, clone, getComponent, sortBreakpoints, withOverrides, setOverride, clearOverride, isOverridden as overridden, componentPath, nodeAtPath, formatJSON } from '/lib/node.js';
import { componentDef, withDefaults, builtins, registerComponent, unregisterComponent, extensionNames } from '/lib/components.js';
import { renderDocument, makeCtx, collectionItems, collectionScope } from '/lib/render.js';
import * as iconSet from '/lib/icons.js';
import { toMarkdownFile, slugify } from '/lib/content.js';
import { setIcons } from '/lib/widgets.js';
import { sectionById, missingTokens, applyTheme, startPage } from '/lib/sections.js';
import { languagesOf, languageOptions, langKey, isLangKey } from '/lib/i18n.js';
import { expandPrefabs, collapsePrefabs, overrideKey, bakeInstance, unpackInstance, OWN } from '/lib/prefab.js';

export const S = {
  P: null,                 // { project, pages, components, behaviours, clips, json, assets } from /api/project
  page: 'index',
  selection: [],           // node ids, last = active
  tool: 'rect',            // hand | move | rotate | scale | rect   (Q W E R T)
  resolution: [1920, 1080],
  playing: false,
  behaviourMeta: {},       // Name -> { props, methods } (imported from behaviours/Name.js)
  anim: { clip: null, time: 0, recording: false, playing: false, animatorId: null },
  breakpoint: null,        // breakpoint name being edited (null = base): edits become overrides, like prefab overrides
  collectionItem: 0,       // which item a collection (template) page previews
  prefabEdit: null,        // { name, tree } while a prefab is open on its own (tree = a stage canvas holding it)
  dirty: new Set(),        // project-relative files with unsaved changes
  previewWin: null,        // Scene iframe contentWindow once loaded (window.GPSB inside it)
  hooks: {
    setProp: null,         // (id, path, value) => true if handled (animation record mode)
    animState: null,       // (id, path) => null | { value, keyed } (inspector tint / displayed value)
  },
};

// ---------- events ----------
// load | structure | props(ids) | selection | tool | page | anim | assets | log(entry) | play | resolution | saved | preview-ready | breakpoint | file(path changed on disk)
const subs = {};
export const on = (ev, fn) => ((subs[ev] ??= []).push(fn), () => (subs[ev] = subs[ev].filter(f => f !== fn)));
export const emit = (ev, ...a) => subs[ev]?.forEach(f => { try { f(...a); } catch (e) { console.error(e); if (ev !== 'log') log(`${ev} handler: ${e.message}`, 'error'); } });

export function log(msg, level = 'info', extra = {}) { emit('log', { msg: String(msg), level, time: new Date(), ...extra }); }

// ---------- lookups ----------
export const root = () => S.prefabEdit?.tree ?? S.P?.pages[S.page];
export const node = id => (root() && id ? findNode(root(), id)?.node ?? null : null);
export const parentOf = id => (root() && id ? findNode(root(), id)?.parent ?? null : null);
export const selected = () => S.selection.map(node).filter(Boolean);
export const active = () => node(S.selection.at(-1));
export const def = type => componentDef(type, S.P?.components, S.behaviourMeta);
export const propsOf = c => withDefaults(def(c.type), c.props);
// Untransformed CSS px size of a node's parent (for reanchor / gizmos). Root or no preview -> resolution.
export function parentSize(id) {
  const p = parentOf(id), el = p && S.previewWin?.GPSB?.el(p.id);
  return el ? [el.offsetWidth, el.offsetHeight] : [...S.resolution];
}
export const assetUrl = p => '/project/assets/' + String(p).split('/').map(encodeURIComponent).join('/');
export { getProp, walk, clone, newId, builtins, getComponent, collapsePrefabs, componentPath };

// ---------- undo / edits ----------
const undoStack = [], redoStack = []; // entries: { label, snap }
let lastEdit = { label: '', t: 0 };
// readable step name: node ids in an edit label become node names ('Set Text.text a1b2c3' -> 'Set Text.text · Title')
const nice = label => label.split(' ').map(t => { const names = t.split(',').map(id => node(id)?.name); return names.every(Boolean) ? '· ' + names.join(', ') : t; }).join(' ');
// JSON assets edited in the Content window join the snapshots once touched (the rest of the project data never does)
const touchedJSON = new Set();
// prefabs changed from an instance (Apply) join them too, so Apply can be undone
const touchedPrefabs = new Set();
const snap = () => JSON.stringify({ page: S.page, prefab: S.prefabEdit?.name, tree: root(), clips: S.P.clips,
  json: Object.fromEntries([...touchedJSON].map(f => [f, S.P.json[f] ?? null])),
  prefabs: Object.fromEntries([...touchedPrefabs].map(n => [n, S.P.prefabs[n] ? collapsePrefabs(S.P.prefabs[n]) : null])) });
function restore(json) {
  const s = JSON.parse(json), pageChanged = s.page !== S.page || s.prefab !== S.prefabEdit?.name;
  S.page = s.page; S.P.clips = s.clips;
  let prefabsChanged = false;
  for (const [n, v] of Object.entries(s.prefabs ?? {})) {
    if (JSON.stringify(S.P.prefabs[n] ? collapsePrefabs(S.P.prefabs[n]) : null) === JSON.stringify(v)) continue;
    if (v) S.P.prefabs[n] = v; else delete S.P.prefabs[n];
    S.dirty.add(`prefabs/${n}.prefab.json`); prefabsChanged = true;
  }
  if (s.prefab) { S.prefabEdit = { name: s.prefab, tree: s.tree }; S.P.prefabs[s.prefab] = s.tree.children[0]; }
  else { S.prefabEdit = null; S.P.pages[s.page] = s.tree; }
  S.dirty.add(fileOfRoot());
  for (const k of Object.keys(s.clips)) S.dirty.add(`animations/${k}.anim.json`);
  for (const [f, v] of Object.entries(s.json ?? {})) if (JSON.stringify(S.P.json[f] ?? null) !== JSON.stringify(v)) { S.P.json[f] = v; S.dirty.add(dataKey(f)); }
  if (prefabsChanged) { refreshInstances(); emit('assets'); }
  S.selection = S.selection.filter(id => node(id));
  if (pageChanged) emit('page');
  emit('structure'); emit('anim'); emit('selection'); emit('content', 'undo');
}
export function undo() {
  if (!undoStack.length) return;
  const e = undoStack.pop(); redoStack.push({ ...e, snap: snap() }); restore(e.snap);
  if (S.playing) { playMark = Math.min(playMark, undoStack.length); emit('play-edit'); } // undoing past Play start: those stay undone
}
export function redo() {
  if (!redoStack.length) return;
  const e = redoStack.pop(); undoStack.push({ ...e, snap: snap() }); restore(e.snap);
  if (S.playing) emit('play-edit');
}
// Edit > Undo History: labels, newest first; jump(-n) undoes n steps, jump(n) redoes n
export const history = () => ({ undo: undoStack.map(e => e.label).reverse(), redo: redoStack.map(e => e.label).reverse() });
export function jump(n) { for (let i = 0; i < Math.abs(n); i++) n < 0 ? undo() : redo(); }

// file holding what root() shows: the page, or the prefab open on its own
const fileOfRoot = () => (S.prefabEdit ? `prefabs/${S.prefabEdit.name}.prefab.json` : `pages/${S.page}.json`);

// Wrap every mutation. kind: 'structure' (preview rebuild) | 'props' (patch nodes `ids`) | 'anim'.
// merge: consecutive edits with the same label within 1s share one undo step (drags, typing).
export function edit(label, fn, { kind = 'structure', ids = [], merge = false, files, content } = {}) {
  const now = performance.now();
  // labels with '#' are unique per gesture (e.g. 'size#12'): merge regardless of pauses
  if (!(merge && lastEdit.label === label && (label.includes('#') || now - lastEdit.t < 1000))) { undoStack.push({ label: nice(label.replace(/#\d+$/, '')), snap: snap(), ...(content ? { content } : {}) }); if (undoStack.length > 200) { undoStack.shift(); if (playMark > 0) playMark--; } }
  redoStack.length = 0;
  lastEdit = { label, t: now };
  fn();
  for (const f of files ?? [fileOfRoot()]) S.dirty.add(f);
  emit(kind, ids);
  if (S.playing) emit('play-edit'); // the toolbar's Stop & Keep Edits shows how many
}

// Change a JSON asset (the Content window): fn(data) mutates it in place, or returns a replacement. One undo step
// (merge: typing in one field), saved with the project, and the preview re-renders with it.
// the dirty-file key of a JSON source: assets/<file>, or content/<name> for a Markdown collection (a folder of .md files)
export const isMarkdown = file => S.P.content?.[file] !== undefined;
const dataKey = file => (isMarkdown(file) ? file : `assets/${file}`);
export function editContent(file, label, fn, { merge = false } = {}) {
  touchedJSON.add(file); // before the snapshot, so undo has the data as it was
  edit(label, () => { const r = fn(S.P.json[file]); if (r !== undefined) S.P.json[file] = r; }, { files: [dataKey(file)], merge, content: [file] });
  emit('content');
}

// Central property setter (Inspector, Scene gizmos, ...). Record mode may intercept it; while a breakpoint is being
// edited the value is stored as an override of that breakpoint instead of the base value.
export function setProp(id, path, value, opts = {}) {
  if (S.hooks.setProp?.(id, path, value)) return;
  const n = node(id), inst = instanceRoot(id), bp = path !== 'name' ? S.breakpoint : null;
  // inside a prefab instance: the change is applied and remembered as an override of that instance
  // (the instance root's name/active/rect and its breakpoint overrides belong to the instance itself)
  if (inst && !(n === inst && (OWN.test(path) || bp))) {
    return edit(opts.label ?? `Override ${path} ${id}`, () => {
      const o = (inst.prefabOverrides ??= {});
      if (bp) {
        setOverride(n, bp, path, value);
        const pre = overrideKey(inst.id, n.id, '', bp); // re-record this node's overrides for bp
        for (const k of Object.keys(o)) if (k.startsWith(pre)) delete o[k];
        for (const [p, v] of Object.entries(n.overrides?.[bp] ?? {})) o[pre + p] = clone(v);
      } else {
        setPath(n, path, value);
        const key = overrideKey(inst.id, n.id, path);
        for (const k of Object.keys(o)) if (k.startsWith(key + '.')) delete o[k];
        o[key] = clone(value);
      }
    }, { kind: 'props', ids: [id], merge: true, ...opts });
  }
  if (S.breakpoint && path !== 'name') {
    const bp = S.breakpoint;
    return edit(opts.label ?? `Override ${path} ${id}`, () => setOverride(node(id), bp, path, value), { kind: 'props', ids: [id], merge: true, ...opts });
  }
  edit(opts.label ?? `Set ${path} ${id}`, () => setPath(node(id), path, value), { kind: 'props', ids: [id], merge: true, ...opts });
}

// ---------- fit to children (Inspector button on Width / Height, Canvas Height) ----------
// Smallest size along `axis` (0 = x, 1 = y) that encloses the node's children as rendered in the preview. Children
// anchored at the centre or the far edge move when the node grows, so each one's constraint accounts for its anchor;
// children that stretch with the node are skipped (they follow it). The near edge stays where it is.
function fitExtent(el, axis) {
  const W = el.ownerDocument.defaultView, cs = W.getComputedStyle(el), cur = axis ? el.clientHeight : el.clientWidth;
  const padEnd = parseFloat(axis ? cs.paddingBottom : cs.paddingRight) || 0;
  let P = null;
  const need = v => { P = Math.max(P ?? 0, v); };
  for (const c of el.children) {
    const id = c.dataset?.gpsb, ccs = id && W.getComputedStyle(c);
    if (!id || ccs.display === 'none') continue;
    const start = axis ? c.offsetTop : c.offsetLeft, len = axis ? c.offsetHeight : c.offsetWidth;
    if (ccs.position !== 'absolute') { need(start + len + padEnd); continue; } // in a layout group: flows from the start
    const rt = view(id)?.rect;
    if (!rt) continue;
    const a0 = rt.anchorMin[axis], a1 = rt.anchorMax[axis];
    if (a0 !== a1) continue;
    const off = start - a0 * cur; // offset from its anchor point
    if (a0 < 1) need((off + len) / (1 - a0));
    if (a0 > 0 && off < 0) need(-off / a0);
  }
  return P;
}
export function fitToChildren(ids, axes = [0, 1]) {
  const W = S.previewWin?.GPSB;
  if (!W) return;
  const label = `Fit to children #${performance.now()}`;
  let done = 0;
  for (const id of [ids].flat()) {
    const n = node(id), el = W.el(id);
    if (!n || !el) continue;
    if (n === root()) { // the page: Canvas Height = how far the content reaches
      const P = fitExtent(el, 1);
      if (P != null) { setProp(id, 'Canvas.height', Math.ceil(P), { label }); done++; }
      continue;
    }
    const rt = clone(view(id).rect), Pp = parentSize(id), size = [...rt.size], pos = [...rt.pos];
    for (const i of axes) {
      const P = fitExtent(el, i);
      if (P == null) continue;
      const s = Math.round((P - (rt.anchorMax[i] - rt.anchorMin[i]) * Pp[i]) * 100) / 100;
      pos[i] = Math.round((pos[i] + rt.pivot[i] * (s - size[i])) * 100) / 100; // keep the near edge in place
      size[i] = s;
    }
    if (size.some((v, i) => v !== rt.size[i])) { setProp(id, 'rect.size', size, { label }); setProp(id, 'rect.pos', pos, { label }); done++; }
  }
  if (!done) log('Nothing to fit: no visible children that position from the start or centre on that axis', 'warn');
}

// ---------- responsive breakpoints ----------
export const breakpoints = () => sortBreakpoints(S.P?.project.breakpoints);
// breakpoints applied while editing S.breakpoint: it and every wider one (widest first)
// (a language, 'lang:<code>', is edited like a breakpoint: its own overrides, on the base layout)
export const editNames = () => { if (isLangKey(S.breakpoint)) return [S.breakpoint]; const b = breakpoints(), i = b.findIndex(x => x.name === S.breakpoint); return i < 0 ? [] : b.slice(0, i + 1).map(x => x.name); };
// node as seen at the edited breakpoint (read values from this, write with setProp)
export const view = id => { const n = node(id); return n && withOverrides(n, editNames()); };
export const isOverridden = (id, path, bp = S.breakpoint) => !!bp && overridden(node(id) ?? {}, bp, path);
export function revertOverride(id, path, bp = S.breakpoint) {
  if (bp) edit(`Revert ${path ?? 'all'} ${id}`, () => clearOverride(node(id), bp, path), { kind: 'props', ids: [id] });
}
export function setBreakpoint(name) {
  S.breakpoint = breakpoints().some(b => b.name === name) || languages().slice(1).some(l => langKey(l.code) === name) ? name : null;
  emit('breakpoint');
  if (isLangKey(name) || isLangKey(S.prevEdit)) emit('structure'); // the preview shows that language
  S.prevEdit = S.breakpoint;
}

// ---------- languages (lib/i18n.js) ----------
export const languages = () => languagesOf(S.P?.project);
// Make `code` the default language: on every page and prefab, its translations become the base values and the former
// base values become the former default's translations. Not undoable (it spans every file): the caller confirms.
export function makeDefaultLanguage(code) {
  const ls = languages(), old = ls[0]?.code, to = langKey(code), back = langKey(old);
  if (!old || old === code) return;
  for (const [t, f] of trees()) for (const [n] of walk(t)) {
    const o = n.overrides?.[to];
    if (!o) continue;
    const prev = {};
    for (const [p, v] of Object.entries(o)) { prev[p] = clone(getProp(n, p)); setPath(n, p, clone(v)); }
    delete n.overrides[to];
    n.overrides[back] = prev;
    S.dirty.add(f);
  }
  if (S.breakpoint === to) S.breakpoint = null;
  setLanguages([ls.find(l => l.code === code), ...ls.filter(l => l.code !== code)]);
}
// the language being edited ('' = the default one)
export const editLanguage = () => (isLangKey(S.breakpoint) ? S.breakpoint.slice(5) : '');
// list: [{ code, name, from? }] (from: the code before a rename: its translations follow)
export function setLanguages(list) {
  for (const l of list) if (l.from && l.from !== l.code) for (const [t, f] of trees()) for (const [n] of walk(t))
    if (n.overrides?.[langKey(l.from)]) { n.overrides[langKey(l.code)] = n.overrides[langKey(l.from)]; delete n.overrides[langKey(l.from)]; S.dirty.add(f); }
  setProjectSetting('languages', list.length ? list.map(({ code, name }) => ({ code, name })) : undefined);
  if (isLangKey(S.breakpoint) && !languages().slice(1).some(l => langKey(l.code) === S.breakpoint)) S.breakpoint = null;
  emit('breakpoint'); emit('structure');
}
// replace the list ([{name, maxWidth}]); renamed entries carry `from` so overrides follow them
export function setBreakpoints(list) {
  for (const b of list) if (b.from && b.from !== b.name) for (const [page, tree] of Object.entries(S.P.pages)) for (const [n] of walk(tree))
    if (n.overrides?.[b.from]) { n.overrides[b.name] = n.overrides[b.from]; delete n.overrides[b.from]; S.dirty.add(`pages/${page}.json`); }
  S.P.project.breakpoints = list.map(({ name, maxWidth }) => ({ name, maxWidth: +maxWidth }));
  S.dirty.add('project.json');
  if (S.breakpoint && !breakpoints().some(b => b.name === S.breakpoint)) S.breakpoint = null;
  emit('breakpoint'); emit('structure');
}

// ---------- project settings (project.json) ----------
// path like 'siteUrl' or 'inject.head'; undefined removes the key (and an emptied parent object)
export function setProjectSetting(path, value) {
  const keys = path.split('.'), last = keys.pop(), o = keys.reduce((a, k) => (a[k] ??= {}), S.P.project);
  if (value === undefined) delete o[last]; else o[last] = value;
  if (keys.length && !Object.keys(o).length) delete S.P.project[keys[0]];
  S.dirty.add('project.json');
  emit('project'); emit('structure'); // custom head code is part of the preview
}

setIcons(iconSet); // built-in icons in the preview (published pages get them inlined by the build)

// ---------- selection / tools ----------
export function select(ids, additive = false) {
  ids = [ids].flat().filter(Boolean);
  S.selection = additive ? [...S.selection.filter(i => !ids.includes(i)), ...ids.filter(i => !S.selection.includes(i))] : ids;
  emit('selection');
}
export function setTool(t) { S.tool = t; emit('tool'); }

// ---------- node operations ----------
const rect = (o = {}) => ({ anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5], pivot: [0.5, 0.5], pos: [0, 0], size: [100, 100], rotation: 0, scale: [1, 1], zIndex: 0, ...o });
const stretch = { anchorMin: [0, 0], anchorMax: [1, 1], size: [0, 0] };
// Scrollbar > Sliding Area > Handle (the Scrollbar positions the handle along the sliding area)
function scrollbar(name, vertical, r) {
  const handle = Object.assign(newNode('Handle', [{ type: 'Image', props: { color: '#00000059' } }]), { rect: rect(stretch) });
  const area = Object.assign(newNode('Sliding Area'), { rect: rect(stretch) });
  area.children.push(handle);
  const bar = Object.assign(newNode(name, [{ type: 'Image', props: { color: '#0000001a' } }, { type: 'Scrollbar', props: { handle: handle.id, direction: vertical ? 'bottomToTop' : 'leftToRight', value: vertical ? 1 : 0 } }]), { rect: r });
  bar.children.push(area);
  return bar;
}
// Object menu. Each returns a node.
export const PRESETS = {
  'Create Empty': () => newNode('WebObject'),
  Panel: () => Object.assign(newNode('Panel', [{ type: 'Image', props: { color: '#ffffffc0' } }]), { rect: rect(stretch) }),
  Image: () => newNode('Image', [{ type: 'Image', props: { element: 'img' } }]),
  'Raw Image': () => newNode('Raw Image', [{ type: 'RawImage', props: {} }]),
  Text: () => Object.assign(newNode('Text', [{ type: 'Text', props: {} }, { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }]), { rect: rect({ size: [240, 30] }) }), // grows with its text
  // the theme's primary colour and button text style when the project has them; as wide as its label, in any layout
  Button: () => {
    const t = S.P.project.tokens ?? {}, color = (k, f) => (t.colors?.[k] ? '$' + k : f), ts = t.textStyles?.button ? { textStyle: 'button' } : { size: 15, weight: 600 };
    const b = Object.assign(newNode('Button', [{ type: 'Image', props: { color: color('primary', '#3b5bfd'), radius: 8 } }, { type: 'Button', props: { transition: 'none' } },
      { type: 'HorizontalLayoutGroup', props: { padding: [22, 22, 0, 0], childAlignment: 'middle-center' } }, { type: 'ContentSizeFitter', props: { horizontal: 'preferred' } },
      { type: 'Style', props: { css: 'transition: filter .15s; cursor: pointer;', hover: 'filter: brightness(1.08);' } }]), { rect: rect({ size: [120, 44] }) });
    b.children.push(Object.assign(newNode('Label', [{ type: 'Text', props: { text: 'Button', ...ts, color: color('onPrimary', '#ffffff'), align: 'center', valign: 'middle', wrap: false } },
      { type: 'ContentSizeFitter', props: { horizontal: 'preferred' } }]), { rect: rect({ size: [60, 20] }) }));
    return b;
  },
  Link: () => Object.assign(newNode('Link', [{ type: 'Text', props: { text: 'Link', color: '#2060ff' } }, { type: 'Link', props: {} }]), { rect: rect({ size: [160, 30] }) }),
  Toggle: () => Object.assign(newNode('Toggle', [{ type: 'Toggle', props: {} }]), { rect: rect({ size: [20, 20] }) }),
  Slider: () => Object.assign(newNode('Slider', [{ type: 'Slider', props: {} }]), { rect: rect({ size: [160, 20] }) }),
  'Input Field': () => Object.assign(newNode('Input Field', [{ type: 'InputField', props: {} }]), { rect: rect({ size: [160, 30] }) }),
  Dropdown: () => Object.assign(newNode('Dropdown', [{ type: 'Dropdown', props: {} }]), { rect: rect({ size: [160, 30] }) }),
  Video: () => Object.assign(newNode('Video', [{ type: 'Video', props: {} }]), { rect: rect({ size: [320, 180] }) }),
  Audio: () => Object.assign(newNode('Audio', [{ type: 'Audio', props: {} }]), { rect: rect({ size: [300, 54] }) }),
  IFrame: () => Object.assign(newNode('IFrame', [{ type: 'IFrame', props: {} }]), { rect: rect({ size: [400, 300] }) }),
  'Horizontal Layout': () => Object.assign(newNode('Horizontal Layout', [{ type: 'HorizontalLayoutGroup', props: { spacing: 8 } }]), { rect: rect({ size: [400, 100] }) }),
  'Vertical Layout': () => Object.assign(newNode('Vertical Layout', [{ type: 'VerticalLayoutGroup', props: { spacing: 8 } }]), { rect: rect({ size: [200, 400] }) }),
  'Grid Layout': () => Object.assign(newNode('Grid Layout', [{ type: 'GridLayoutGroup', props: { spacing: [8, 8] } }]), { rect: rect({ size: [400, 400] }) }),
  // Unity's layout: Scroll View > Viewport (scrolls) > Content, plus a Scrollbar outside the viewport
  'Scroll View': () => {
    const s = Object.assign(newNode('Scroll View', [{ type: 'Image', props: { color: '#ffffff80' } }]), { rect: rect({ size: [300, 300] }) });
    const bar = scrollbar('Scrollbar Vertical', true, rect({ anchorMin: [1, 0], anchorMax: [1, 1], pivot: [1, 0], size: [20, 0] }));
    const view = Object.assign(newNode('Viewport', [{ type: 'ScrollRect', props: { verticalScrollbar: bar.id, nativeScrollbars: 'hidden' } }]),
      { rect: rect({ anchorMin: [0, 0], anchorMax: [1, 1], pivot: [0, 0], size: [-20, 0] }) });
    view.children.push(Object.assign(newNode('Content', [{ type: 'VerticalLayoutGroup', props: { spacing: 8, padding: [8, 8, 8, 8], controlWidth: true, expandWidth: true } }, { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }]), { rect: rect({ anchorMin: [0, 0], anchorMax: [1, 0], pivot: [0.5, 0], size: [0, 300] }) }));
    s.children.push(view, bar);
    return s;
  },
  Scrollbar: () => scrollbar('Scrollbar', false, rect({ size: [160, 20] })),
  // flowing content: stacks vertically and grows with what's inside (pages, articles, docs)
  Section: () => Object.assign(newNode('Section', [{ type: 'Element', props: { tag: 'section' } },
    { type: 'VerticalLayoutGroup', props: { padding: [32, 32, 64, 64], spacing: 16, childAlignment: 'upper-center', controlWidth: true, expandWidth: true } },
    { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }]), { rect: rect({ anchorMin: [0, 0], anchorMax: [1, 0], pivot: [0.5, 0], size: [0, 200] }) }),
  'Content Column': () => Object.assign(newNode('Content Column', [
    { type: 'VerticalLayoutGroup', props: { spacing: 16, controlWidth: true, expandWidth: true } },
    { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }, { type: 'LayoutElement', props: { maxWidth: 720 } }]), { rect: rect({ size: [720, 200] }) }),
  Markdown: () => Object.assign(newNode('Markdown', [{ type: 'Markdown', props: {} }, { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }]), { rect: rect({ size: [600, 200] }) }),
  'Text Block': () => Object.assign(newNode('Text Block', [{ type: 'Text', props: { text: 'Text that wraps and grows with its content.', tag: 'p', size: 18, lineHeight: 1.5 } },
    { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }]), { rect: rect({ size: [600, 30] }) }),
  Repeat: () => {
    const r = Object.assign(newNode('Repeat', [{ type: 'Repeat', props: {} }, { type: 'VerticalLayoutGroup', props: { spacing: 8 } }]), { rect: rect({ size: [300, 400] }) });
    r.children.push(Object.assign(newNode('Item', [{ type: 'Text', props: { text: '{{index}}: {{item}}' } }]), { rect: rect({ size: [300, 30] }) }));
    return r;
  },
  // built-in widgets (lib/widgets.js) and a ready-to-use contact form: Object > Widgets
  Icon: () => Object.assign(newNode('Icon', [{ type: 'Icon', props: {} }]), { rect: rect({ size: [32, 32] }) }),
  Divider: () => Object.assign(newNode('Divider', [{ type: 'Divider', props: {} }]), { rect: rect({ size: [400, 16] }) }),
  Marquee: () => Object.assign(newNode('Marquee', [{ type: 'Marquee', props: {} }]), { rect: rect({ anchorMin: [0, 0.5], anchorMax: [1, 0.5], size: [0, 48] }) }),
  Countdown: () => Object.assign(newNode('Countdown', [{ type: 'Countdown', props: { until: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 16) } }]), { rect: rect({ size: [360, 80] }) }),
  'Navigation Menu': () => Object.assign(newNode('Navigation Menu', [{ type: 'NavigationMenu', props: {} }]), { rect: rect({ size: [480, 48] }) }),
  'Social Links': () => Object.assign(newNode('Social Links', [{ type: 'SocialLinks', props: {} }]), { rect: rect({ size: [200, 32] }) }),
  Carousel: () => {
    const c = Object.assign(newNode('Carousel', [{ type: 'Carousel', props: {} }]), { rect: rect({ size: [640, 360] }) });
    ['#3366ff', '#e5534b', '#2e9e6b'].forEach((color, i) => {
      const s = newNode(`Slide ${i + 1}`, [{ type: 'Image', props: { color } }]);
      s.children.push(Object.assign(newNode('Text', [{ type: 'Text', props: { text: `Slide ${i + 1}`, size: 40, weight: 'bold', color: '#ffffff', align: 'center', valign: 'middle' } }]), { rect: rect(stretch) }));
      c.children.push(s);
    });
    return c;
  },
  Tabs: () => {
    const t = Object.assign(newNode('Tabs', [{ type: 'Tabs', props: {} }]), { rect: rect({ size: [560, 300] }) });
    for (const name of ['Overview', 'Details', 'Reviews']) {
      const pn = newNode(name);
      pn.children.push(Object.assign(newNode('Text', [{ type: 'Text', props: { text: `${name}: put this tab's content here.`, size: 16, lineHeight: 1.5 } }]), { rect: rect({ ...stretch, size: [-32, -32] }) }));
      t.children.push(pn);
    }
    return t;
  },
  Accordion: () => Object.assign(newNode('Accordion', [{ type: 'Accordion', props: {} }, { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }]), { rect: rect({ size: [600, 200] }) }),
  Modal: () => {
    const m = Object.assign(newNode('Modal', [{ type: 'Image', props: { color: '#ffffff', radius: 12 } }, { type: 'Modal', props: {} }]), { rect: rect({ size: [440, 240] }) });
    m.children.push(Object.assign(newNode('Text', [{ type: 'Text', props: { text: 'Hello! Open me with Modal.open from a button\'s On Click.', size: 18, lineHeight: 1.4, align: 'center', valign: 'middle' } }]), { rect: rect({ ...stretch, size: [-64, -64] }) }));
    return m;
  },
  Gallery: () => Object.assign(newNode('Gallery', [{ type: 'Gallery', props: {} }]), { rect: rect({ size: [600, 400] }) }),
  'Video Embed': () => Object.assign(newNode('Video Embed', [{ type: 'VideoEmbed', props: {} }]), { rect: rect({ size: [640, 360] }) }),
  Map: () => Object.assign(newNode('Map', [{ type: 'Map', props: {} }]), { rect: rect({ size: [600, 360] }) }),
  'Contact Form': () => {
    const f = Object.assign(newNode('Contact Form', [{ type: 'Form', props: { provider: 'formspree' } },
      { type: 'VerticalLayoutGroup', props: { spacing: 12, controlWidth: true, expandWidth: true } }, { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }]), { rect: rect({ size: [420, 300] }) });
    const field = (name, props, h = 40) => Object.assign(newNode(name, [{ type: 'Image', props: { color: '#f3f4f6', radius: 6 } }, { type: 'InputField', props: { required: true, ...props } }]), { rect: rect({ size: [420, h] }) });
    const msg = Object.assign(newNode('Message', [{ type: 'Text', props: { text: '', size: 14, color: '#555555' } }]), { rect: rect({ size: [420, 20] }) });
    const send = Object.assign(newNode('Send', [{ type: 'Image', props: { color: '#3366ff', radius: 6 } }, { type: 'Button', props: { type: 'submit', normal: '#3366ff', highlighted: '#4d7aff', pressed: '#2952cc' } }]), { rect: rect({ size: [420, 44] }) });
    send.children.push(Object.assign(newNode('Text', [{ type: 'Text', props: { text: 'Send', size: 16, weight: '600', color: '#ffffff', align: 'center', valign: 'middle' } }]), { rect: rect(stretch) }));
    f.children.push(field('name', { placeholder: 'Your name', autocomplete: 'name' }), field('email', { placeholder: 'Email address', contentType: 'email', autocomplete: 'email' }),
      field('message', { placeholder: 'Message', lineType: 'multi' }, 120), send, msg);
    f.components[0].props.message = msg.id;
    return f;
  },
  // vector shapes (lib/shapes.js): Object > Shapes
  ...Object.fromEntries([['Rectangle', 'rectangle', [160, 100], { radius: 8 }], ['Ellipse', 'ellipse', [120, 120]], ['Triangle', 'triangle', [120, 104]], ['Polygon', 'polygon', [120, 120]],
    ['Star', 'star', [120, 120], { fill: '#ffb400' }], ['Arrow', 'arrow', [160, 80]], ['Line', 'line', [200, 20], { strokeWidth: 3, stroke: '#1a1a1a' }]]
    .map(([name, shape, size, props = {}]) => [name, () => Object.assign(newNode(name, [{ type: 'Shape', props: { shape, ...props } }]), { rect: rect({ size }) })])),
  'SVG Image': () => Object.assign(newNode('SVG', [{ type: 'SVG', props: {} }]), { rect: rect({ size: [120, 120] }) }),
};
// presets shown in a submenu instead of the top level of the Object menu
export const PRESET_GROUPS = { Shapes: ['Rectangle', 'Ellipse', 'Triangle', 'Polygon', 'Star', 'Arrow', 'Line', 'SVG Image'], Widgets: ['Icon', 'Divider', 'Marquee', 'Countdown', 'Navigation Menu', 'Social Links', 'Carousel', 'Tabs', 'Accordion', 'Modal', 'Gallery', 'Video Embed', 'Map', 'Contact Form'] };

// a section from the library (lib/sections.js) after the selected section of the page, or at its end. Sections use
// the design tokens: missing ones are added from the Clean theme.
export function insertSection(id) {
  const def = sectionById(id), r = root();
  if (!def || !r || S.prefabEdit) return;
  const miss = missingTokens(S.P.project.tokens);
  if (miss.length) { setProjectSetting('tokens', applyTheme(S.P.project.tokens, 'clean', true)); log(`Added the design tokens sections use (${miss.join(', ')}). Pick a theme in Project Settings ▸ Design Tokens.`); }
  if (!r.components.some(c => /LayoutGroup$/.test(c.type))) log('Sections are made for flowing pages (File ▸ New Flowing Page): on this page it is placed at the top; add a Vertical Layout Group to the Canvas to stack them.', 'warn');
  let top = active();
  while (top && parentOf(top.id) && parentOf(top.id) !== r) top = parentOf(top.id);
  const at = top && top !== r ? r.children.indexOf(top) + 1 : r.children.length;
  const n = def.make({ site: S.P.project.name });
  addNode(n, r.id, at);
  select(n.id);
  return n;
}

// ---------- prefabs ----------
// the outermost instance a node belongs to (or the node itself if it is an instance root), else null
export function instanceRoot(id) { const n = node(id); return !n ? null : n._inst ? node(n._inst) : n.prefab ? n : null; }
export const isPrefabOverridden = (id, path) => {
  const inst = instanceRoot(id), o = inst?.prefabOverrides;
  if (!o) return false;
  const key = overrideKey(inst.id, id, path, S.breakpoint && path !== 'name' ? S.breakpoint : null);
  return Object.keys(o).some(k => k === key || k.startsWith(key + '.') || key.startsWith(k + '.'));
};
// structural edits (children, components) are only possible in the prefab itself or after unpacking
export function structureLocked(id, own = false) {
  const n = node(id), inst = n && (n._inst ? node(n._inst) : own && n.prefab ? n : null);
  if (inst) log(`"${n.name}" is part of the prefab "${inst._pf}" (instance "${inst.name}"): open the prefab to change its structure, or unpack the instance`, 'warn');
  return !!inst;
}
// re-materialise every instance (after a prefab changed); keeps instance overrides
export function refreshInstances() {
  for (const t of Object.values(S.P.pages)) expandPrefabs(t, S.P.prefabs);
  if (S.prefabEdit) expandPrefabs(S.prefabEdit.tree, S.P.prefabs, [S.prefabEdit.name]);
}
const prefabName = n => n.replace(/[^\w -]/g, '').trim();
export function createPrefab(id, name) {
  const n = node(id);
  name = prefabName(name ?? n?.name ?? '');
  if (!n || n === root() || structureLocked(id)) return;
  if (!name || S.P.prefabs[name]) return log(`Prefab name "${name}" is empty or taken`, 'warn');
  const src = collapsePrefabs(n), ids = new Map([...walk(n)].map(([x]) => [x.id, x === n ? n.id : `${n.id}-${x.id}`]));
  S.P.prefabs[name] = src;
  edit('Create Prefab ' + name, () => {
    for (const k of Object.keys(n)) if (!['id', 'name', 'active', 'rect', 'overrides'].includes(k)) delete n[k];
    n.prefab = name;
    expandPrefabs(root(), S.P.prefabs);
    // references from elsewhere on the page to nodes now inside the instance follow their new ids
    const fix = o => { for (const k in o) { const v = o[k]; if (typeof v === 'string') { if (ids.has(v) && v !== n.id) o[k] = ids.get(v); } else if (v && typeof v === 'object') fix(v); } };
    for (const [x] of walk(root())) if (!x._inst && x !== n) fix(x.components);
  }, { files: [fileOfRoot(), `prefabs/${name}.prefab.json`] });
  emit('assets');
  log(`Created prefab ${name}`);
  return name;
}
// a new instance: the prefab root's rect and breakpoint overrides are its starting values
const prefabRef = name => { const src = S.P.prefabs[name]; return { id: newId(), name, active: true, rect: clone(src.rect ?? rect()), ...(src.overrides ? { overrides: clone(src.overrides) } : {}), prefab: name, components: [], children: [] }; };
export const PAGE_PREFABS = ['Header', 'Footer']; // a new flowing page starts with these prefabs, when the project has them
export function instantiate(name, parentId = root().id) {
  const src = S.P.prefabs[name];
  if (!src || structureLocked(parentId, true)) return;
  if (S.prefabEdit?.name === name) return log('A prefab cannot contain itself', 'warn');
  const n = prefabRef(name);
  addNode(n, parentId);
  expandPrefabs(root(), S.P.prefabs, S.prefabEdit ? [S.prefabEdit.name] : []);
  emit('structure');
  return n;
}
export function revertInstance(id) {
  const inst = instanceRoot(id);
  if (inst) edit('Revert Prefab Overrides', () => { delete inst.prefabOverrides; expandPrefabs(root(), S.P.prefabs); });
}
export function revertPrefabOverride(id, path) {
  const inst = instanceRoot(id), o = inst?.prefabOverrides;
  if (!o) return;
  const key = overrideKey(inst.id, id, path, S.breakpoint && path !== 'name' ? S.breakpoint : null);
  edit(`Revert ${path}`, () => { for (const k of Object.keys(o)) if (k === key || k.startsWith(key + '.') || key.startsWith(k + '.')) delete o[k]; expandPrefabs(root(), S.P.prefabs); });
}
// the overrides of an instance as a list: { key, node (id), name (node name), path, bp, value }
export function instanceOverrides(id) {
  const inst = instanceRoot(id);
  return Object.entries(inst?.prefabOverrides ?? {}).map(([key, value]) => {
    const [suffix, ...rest] = key.split('|'), bp = rest[0]?.startsWith('@') ? rest.shift().slice(1) : null, nid = suffix ? `${inst.id}-${suffix}` : inst.id;
    return { key, node: nid, name: node(nid)?.name ?? '(removed)', path: rest.join('|'), bp, value };
  });
}
// does this node (or, with deep, anything under it) carry an instance override?
export function hasOverrides(id, deep = false) {
  const inst = instanceRoot(id), o = inst?.prefabOverrides;
  if (!o) return false;
  const suffix = id === inst.id ? '' : id.slice(inst.id.length + 1);
  return Object.keys(o).some(k => { const s = k.split('|')[0]; return s === suffix || (deep && (suffix === '' || s.startsWith(suffix + '-'))); });
}
export function revertOverrideKey(id, key) {
  const inst = instanceRoot(id), o = inst?.prefabOverrides;
  if (!o || !(key in o)) return;
  edit('Revert Override', () => { delete o[key]; if (!Object.keys(o).length) delete inst.prefabOverrides; expandPrefabs(root(), S.P.prefabs); });
}
// Apply to Prefab: all of an instance's overrides (keys omitted) or just some. One undo step: the prefab is in the snapshot
export function applyInstance(id, keys) {
  const inst = instanceRoot(id), src = inst && S.P.prefabs[inst.prefab];
  if (!src) return;
  const name = inst.prefab, all = inst.prefabOverrides ?? {};
  keys = keys ?? Object.keys(all);
  let baked;
  if (keys.length === Object.keys(all).length) baked = bakeInstance(clone(inst), src);
  else { // an instance with only those overrides, baked
    const tmp = collapsePrefabs(inst);
    tmp.prefabOverrides = Object.fromEntries(keys.filter(k => k in all).map(k => [k, clone(all[k])]));
    baked = bakeInstance(expandPrefabs(tmp, S.P.prefabs), src);
  }
  touchedPrefabs.add(name); // before the snapshot
  edit('Apply to Prefab ' + name, () => {
    S.P.prefabs[name] = baked;
    for (const k of keys) delete all[k];
    if (!Object.keys(all).length) delete inst.prefabOverrides;
    refreshInstances();
  }, { files: [fileOfRoot(), `prefabs/${name}.prefab.json`] });
  emit('assets');
  log(keys.length === 1 ? `Applied one change of "${inst.name}" to prefab ${name}` : `Applied "${inst.name}" to prefab ${name}: every instance updated`);
}
export function unpack(id) {
  const inst = instanceRoot(id);
  if (inst) edit('Unpack Prefab', () => unpackInstance(inst));
}
// every tree that can hold instances (pages + prefabs), with the file it is saved in
const trees = () => [...Object.entries(S.P.pages).map(([n, t]) => [t, `pages/${n}.json`]), ...Object.entries(S.P.prefabs).map(([n, t]) => [t, `prefabs/${n}.prefab.json`])];
export const prefabUses = name => trees().reduce((k, [t]) => k + [...walk(t)].filter(([x]) => x.prefab === name).length, 0);
export function renamePrefab(from, to) {
  if (!S.P.prefabs[from] || S.P.prefabs[to] || !prefabName(to) || prefabName(to) !== to) return log(`Can't rename prefab to "${to}"`, 'warn');
  S.P.prefabs[to] = S.P.prefabs[from]; delete S.P.prefabs[from];
  for (const [t, f] of trees()) for (const [x] of walk(t)) if (x.prefab === from || x._pf === from) {
    if (x.prefab === from) x.prefab = to;
    if (x._pf === from) x._pf = to;
    S.dirty.add(f);
  }
  if (S.prefabEdit?.name === from) S.prefabEdit.name = to;
  S.dirty.add(`prefabs/${from}.prefab.json`); S.dirty.add(`prefabs/${to}.prefab.json`); // old file is removed on save
  emit('assets'); emit('structure');
  log(`Renamed prefab ${from} -> ${to}`);
}
export function deletePrefab(name) {
  if (S.prefabEdit?.name === name) closePrefab();
  delete S.P.prefabs[name];
  S.dirty.add(`prefabs/${name}.prefab.json`);
  refreshInstances();
  emit('assets'); emit('structure');
}

// open a prefab on its own; edits update every instance when it is closed
export function openPrefab(name) {
  if (!S.P.prefabs[name]) return;
  const stage = newNode('Prefab Stage', [{ type: 'Canvas', props: { title: name, background: '#00000000' } }, { type: 'CanvasScaler', props: {} }]);
  stage.children.push(S.P.prefabs[name]);
  expandPrefabs(stage, S.P.prefabs, [name]);
  S.prefabEdit = { name, tree: stage };
  S.selection = [S.P.prefabs[name].id];
  emit('page'); emit('structure'); emit('selection');
}
export function closePrefab() {
  if (!S.prefabEdit) return;
  S.prefabEdit = null;
  refreshInstances();
  S.selection = [];
  emit('page'); emit('structure'); emit('selection');
}

// open prefab: only its root is saved, so everything goes inside it
const stageRoot = () => S.prefabEdit && S.P.prefabs[S.prefabEdit.name];
export function addNode(n, parentId = root().id, index) {
  if (stageRoot() && parentId === root().id) parentId = stageRoot().id;
  if (structureLocked(parentId, true)) return;
  edit('Create ' + n.name, () => { const p = node(parentId) ?? root(); index == null ? p.children.push(n) : p.children.splice(index, 0, n); });
  select(n.id);
  return n;
}
// Objects whose element holds its own content (text, a control, media): a new object made while one is selected goes
// next to it, not inside it (no <div> inside a <button> or inside a paragraph). Create Empty Child still nests.
const LEAF = new Set(['Text', 'Button', 'Link', 'InputField', 'Dropdown', 'Toggle', 'Slider', 'Markdown', 'Video', 'Audio', 'IFrame', 'HTML', 'Icon', 'Shape', 'SVG', 'RawImage', 'VideoEmbed', 'Map', 'NavigationMenu', 'SocialLinks', 'Countdown', 'Divider', 'Accordion', 'Gallery']);
export const isLeaf = n => !!n?.components?.some(c => LEAF.has(c.type));
const hasLayout = n => !!n?.components?.some(c => def(c.type)?.childStyle);
// preset: a PRESETS name or a node. parentId: where it was asked for (usually the selection).
// A page of stacked sections (a laid-out canvas): with nothing selected, a new object goes into the section in view
// (not the header, nav or footer; else the last section before the footer) instead of after the footer.
const BAR = /^(header|footer|nav)$/;
const isBar = n => BAR.test(getComponent(n, 'Element')?.props?.tag ?? '') || /^(header|footer|nav(igation)?( bar)?|top bar|site header|site footer)$/i.test(n.name ?? '');
function placeFor() {
  const r = root(), kids = r.children;
  if (stageRoot() || !hasLayout(r) || !kids.length) return null;
  const seen = node(S.hooks.inView?.()), foot = kids.findIndex(c => isBar(c) && /footer/i.test((getComponent(c, 'Element')?.props?.tag ?? '') + c.name));
  if (seen && !isBar(seen) && !isLeaf(seen)) return { parent: contentOf(seen).id };
  const body = kids.slice(0, foot < 0 ? kids.length : foot).filter(c => !isBar(c) && !isLeaf(c)).at(-1);
  return body ? { parent: contentOf(body).id } : foot >= 0 ? { parent: r.id, at: foot } : null;
}
// where a section's content flows: the layout group in it (the section included) holding the most texts, images and
// buttons directly, e.g. a hero's copy column rather than the hero, which only stacks that column and its picture.
// A new object lands after the last line of it, not under the picture at the section's edge. A tie keeps the outer one.
function contentOf(sec) {
  const content = c => !c.children?.length && (isLeaf(c) || c.components?.some(x => x.type === 'Image')) || isLeaf(c);
  let best = hasLayout(sec) ? sec : null, most = best ? sec.children.filter(content).length : 0;
  for (const [x] of walk(sec)) {
    if (x === sec || x._inst || !hasLayout(x)) continue;
    const k = x.children.filter(content).length;
    if (k > most) { best = x; most = k; } // walk is depth-first: a tie keeps the outer one
  }
  return best ?? sec;
}
// the theme's colours and text styles for new objects, and the look of a sibling made the same way
function themed(n, p) {
  const t = S.P.project.tokens ?? {}, col = k => (t.colors?.[k] ? '$' + k : null), ts = k => (t.textStyles?.[k] ? k : null);
  const text = getComponent(n, 'Text')?.props, img = n.components?.[0]?.type === 'Image' && n.components[0].props;
  if (text && n.components[0].type === 'Text' && !n.children?.length) {
    if (ts('body') && !text.textStyle) { text.textStyle = 'body'; delete text.size; delete text.lineHeight; }
    if (col('text') && !text.color) text.color = col('text');
  }
  if (img && n.name === 'Panel' && col('surface')) img.color = col('surface');
  // a sibling made of the same components: copy its look (colours, text style, font, size, corners)
  const kinds = x => (x.components ?? []).map(c => c.type).join();
  const twin = p?.children?.findLast?.(c => c !== n && kinds(c) === kinds(n));
  if (twin) {
    const LOOK = ['color', 'textStyle', 'font', 'size', 'weight', 'lineHeight', 'letterSpacing', 'radius', 'align'];
    n.components.forEach((c, i) => { const o = twin.components[i]?.props ?? {}; for (const k of LOOK) if (o[k] !== undefined) c.props[k] = clone(o[k]); });
    const lab = n.children?.[0], tl = twin.children?.[0];
    if (lab && tl && kinds(lab) === kinds(tl)) lab.components.forEach((c, i) => { const o = tl.components[i]?.props ?? {}; for (const k of LOOK) if (o[k] !== undefined) c.props[k] = clone(o[k]); });
  }
  return n;
}
export function create(preset, parentId, { nest = false } = {}) {
  const n = typeof preset === 'string' ? PRESETS[preset]() : preset;
  let p = node(parentId) ?? root(), at;
  const auto = parentId == null && !nest && placeFor();
  if (auto) { p = node(auto.parent); at = auto.at; }
  // a new Button or Link joins the row of buttons already there (a hero's call-to-action row), not alone under it
  if (auto && (preset === 'Button' || preset === 'Link')) {
    const row = p.children.find(c => !c._inst && getComponent(c, 'HorizontalLayoutGroup') && c.children.some(x => getComponent(x, 'Button') || getComponent(x, 'Link')));
    if (row) { p = row; at = undefined; }
  }
  if (!nest) while (p !== root() && isLeaf(p) && parentOf(p.id)) { const q = parentOf(p.id); at = q.children.indexOf(p) + 1; p = q; }
  // in a free (non-layout) parent, don't stack on top of a sibling at the same spot: step down and right
  if (!hasLayout(p) && n.rect) {
    const same = r => r && JSON.stringify([r.anchorMin, r.anchorMax, r.pos]) === JSON.stringify([n.rect.anchorMin, n.rect.anchorMax, n.rect.pos]);
    for (let i = 0; i < 50 && p.children.some(c => same(c.rect)); i++) n.rect.pos = [n.rect.pos[0] + 24, n.rect.pos[1] + 24];
  }
  if (typeof preset === 'string') themed(n, p);
  const made = addNode(n, p.id, at);
  if (made) emit('reveal', made.id);
  return made;
}

export function deleteNodes(ids = S.selection) {
  ids = ids.filter(id => id !== root().id && id !== stageRoot()?.id && !(node(id)?._inst && structureLocked(id)));
  if (!ids.length) return;
  edit('Delete', () => { for (const id of ids) { const p = parentOf(id); if (p) p.children = p.children.filter(c => c.id !== id); } });
  select([]);
}

// Copy of a subtree with fresh ids; references between its own nodes (event targets, node props) follow the copies.
export function cloneTree(n) {
  const c = clone(n), ids = new Map();
  for (const [x] of walk(c)) { // prefab content keeps its <instance>-<prefab id> shape under the new instance id
    const id = x._inst && ids.has(x._inst) ? ids.get(x._inst) + x.id.slice(x._inst.length) : newId();
    ids.set(x.id, id); x.id = id;
    if (x._inst) x._inst = ids.get(x._inst) ?? x._inst;
  }
  const fix = o => {
    for (const k in o) { const v = o[k]; if (typeof v === 'string') { if (ids.has(v)) o[k] = ids.get(v); } else if (v && typeof v === 'object') fix(v); }
  };
  for (const [x] of walk(c)) { fix(x.components); if (x.overrides) fix(x.overrides); }
  return c;
}
export function duplicate(ids = S.selection) {
  const out = [];
  edit('Duplicate', () => {
    for (const id of ids) {
      const p = parentOf(id); if (!p || ids.some(o => o !== id && findNode(node(o), id))) continue; // inside another duplicated node
      if (node(id)._inst && structureLocked(id)) continue;
      const c = cloneTree(node(id));
      p.children.splice(p.children.findIndex(x => x.id === id) + 1, 0, c);
      out.push(c.id);
    }
  });
  select(out);
}

export function reparent(id, newParentId, index) {
  if (stageRoot() && (id === stageRoot().id || newParentId === root().id)) return;
  if (id === root().id || structureLocked(id) || structureLocked(newParentId, true)) return;
  const target = node(newParentId);
  for (const [n] of walk(node(id))) if (n === target) return; // no cycles
  edit('Reparent', () => {
    const p = parentOf(id), n = node(id);
    const old = p.children.indexOf(n);
    p.children.splice(old, 1);
    if (p === target && index != null && index > old) index--;
    index == null ? target.children.push(n) : target.children.splice(index, 0, n);
  });
}

// ---------- one-click animation effects ----------
// A clip, its keys and an Animator that plays it, in one undo step. Entrances play once when the object scrolls into
// view; Pulse plays on hover.
const OUT = [0.16, 1, 0.3, 1];
export const EFFECTS = {
  'Fade in': { playOn: 'visible', alpha: true, length: 0.6, tracks: () => [] },
  'Slide up': { playOn: 'visible', alpha: true, length: 0.7, tracks: n => [{ path: '', prop: 'rect.pos', keys: [{ t: 0, v: [n.rect.pos[0], n.rect.pos[1] + 40], ease: OUT }, { t: 0.7, v: [...n.rect.pos] }] }] },
  'Zoom in': { playOn: 'visible', alpha: true, length: 0.5, tracks: () => [{ path: '', prop: 'rect.scale', keys: [{ t: 0, v: [0.9, 0.9], ease: OUT }, { t: 0.5, v: [1, 1] }] }] },
  'Pulse': { playOn: 'hover', length: 0.45, tracks: () => [{ path: '', prop: 'rect.scale', keys: [{ t: 0, v: [1, 1], ease: 'ease-out' }, { t: 0.15, v: [1.06, 1.06], ease: 'ease-in-out' }, { t: 0.45, v: [1, 1] }] }] },
};
export function addEffect(id, effect) {
  const n = node(id), fx = EFFECTS[effect];
  if (!n || !fx || n === root() || structureLocked(id)) return null;
  let name = `${n.name} ${effect}`.replace(/[^\w\- ]+/g, '').trim();
  for (let i = 1, b = name; S.P.clips[name]; i++) name = `${b} ${i}`;
  const tracks = fx.tracks(n);
  if (fx.alpha) tracks.unshift({ path: '', prop: 'CanvasGroup.alpha', keys: [{ t: 0, v: 0, ease: 'ease-out' }, { t: Math.min(0.6, fx.length), v: 1 }] });
  let note = '';
  edit(`Add Effect ${effect}`, () => {
    S.P.clips[name] = { name, length: fx.length, loop: false, fps: 60, tracks, events: [] };
    if (fx.alpha && !getComponent(n, 'CanvasGroup')) n.components.push({ type: 'CanvasGroup', props: withDefaults(def('CanvasGroup'), {}) });
    let a = getComponent(n, 'Animator');
    if (!a) n.components.push(a = { type: 'Animator', props: withDefaults(def('Animator'), {}) });
    a.props ??= {};
    if (a.props.clips?.length) note = ` (the Animator plays its first clip, ${a.props.clips[0]}: move ${name} to the top of its Clips to use it)`;
    else a.props.playOn = fx.playOn;
    a.props.clips = [...(a.props.clips ?? []), name];
  }, { files: [fileOfRoot(), `animations/${name}.anim.json`] });
  Object.assign(S.anim, { animatorId: n.id, clip: name, time: 0 });
  emit('anim');
  log(`Added the ${effect} effect to ${n.name}: it plays ${fx.playOn === 'hover' ? 'on hover' : 'when it scrolls into view'}${note}`);
  return name;
}

export function addComponent(id, type) {
  const d = def(type);
  if (!d) return log(`Unknown component ${type}`, 'error');
  const n = node(id);
  if (structureLocked(id, true)) return;
  if (getComponent(n, type) && !type.startsWith('behaviour:')) return log(`${n.name} already has ${type}`, 'warn');
  // a Button on an object with nothing to show gets a label, as Object > Button has
  const label = type === 'Button' && !n.children.length && !getComponent(n, 'Text') && PRESETS.Button().children[0];
  edit('Add ' + type, () => { n.components.push({ type, props: withDefaults(d, {}) }); if (label) n.children.push(label); });
}
export function removeComponent(id, i) { if (structureLocked(id, true)) return; changeComponents(id, 'Remove component', c => c.splice(i, 1)); }
export function moveComponent(id, i, to) { if (structureLocked(id, true)) return; changeComponents(id, 'Move component', c => c.splice(to, 0, c.splice(i, 1)[0])); }

// Remove/reorder components and keep `<Type>[n].prop` paths (overrides, animation tracks) on the same component:
// removing Spin[0] turns Spin[1].speed into Spin.speed. Overrides of a removed component are dropped; its tracks are
// dropped only when another component would take over their path (otherwise they stay, shown as missing).
function changeComponents(id, label, change) {
  const n = node(id), files = [`pages/${S.page}.json`];
  const before = n.components.map((c, i) => [c, componentPath(n, i)]);
  edit(label, () => {
    change(n.components);
    const map = new Map(before.map(([c, p]) => { const i = n.components.indexOf(c); return [p, i < 0 ? null : componentPath(n, i)]; }));
    const taken = new Set([...map.values()].filter(Boolean));
    const head = prop => prop.split('.')[0].replace(/\[0\]$/, '');
    const re = prop => { const h = head(prop); return !map.has(h) ? prop : map.get(h) && map.get(h) + prop.slice(prop.indexOf('.')); };
    for (const [bp, o] of Object.entries(n.overrides ?? {}))
      n.overrides[bp] = Object.fromEntries(Object.entries(o).flatMap(([k, v]) => (re(k) ? [[re(k), v]] : [])));
    const seen = new Set();
    for (const [a] of walk(root())) for (const name of getComponent(a, 'Animator')?.props?.clips ?? []) {
      const clip = S.P.clips[name];
      if (!clip) continue;
      let hit = false;
      clip.tracks = clip.tracks.filter(tr => {
        if (seen.has(tr) || nodeAtPath(a, tr.path) !== n || re(tr.prop) === tr.prop) return true;
        seen.add(tr); hit = true;
        const p = re(tr.prop);
        if (p) { tr.prop = p; return true; }
        return !taken.has(head(tr.prop));
      });
      if (hit) files.push(`animations/${name}.anim.json`);
    }
  }, { files });
  if (files.length > 1) emit('anim');
}

// ---------- pages ----------
export function setPage(name) { if (!S.P.pages[name]) return; S.collectionItem = 0; if (S.prefabEdit) { S.prefabEdit = null; refreshInstances(); } S.page = name; S.selection = []; emit('page'); emit('structure'); emit('selection'); }
// template: 'blank' (free layout) | 'flow' (sections stack vertically and the page grows with its content)
export function newPage(name, template = 'flow') {
  if (!validPageName(name)) return log(`"${name}" is not a valid page name: letters, digits, - and _, with / for folders`, 'error');
  if (S.P.pages[name] || S.P.errors?.some(e => e.file === `pages/${name}.json`)) return log(`Page ${name} exists`, 'warn');
  const canvas = startPage(name.split('/').pop(), template === 'blank');
  if (template !== 'blank') {
    const [top, bottom] = PAGE_PREFABS.map(n => (S.P.prefabs?.[n] ? [prefabRef(n)] : []));
    canvas.children = [...top, ...canvas.children, ...bottom];
    expandPrefabs(canvas, S.P.prefabs);
  }
  S.P.pages[name] = canvas; S.dirty.add(`pages/${name}.json`);
  setPage(name);
}

export const validPageName = name => /^[\w-]+(\/[\w-]+)*$/.test(name);
// Point links at page `from` to `to` everywhere: href props (and their breakpoint / language overrides), Navigation
// Menu items, Markdown and rich-text links. `from/<slug>` (a collection item) follows too. Returns how many changed.
// whole: the entire link becomes `to` (a deleted page's links: `post/x#a` -> `index`). dry: change nothing, return
// the links found instead: [{ page, id, name, href }] (page = the page or prefab file they are on).
export function retargetPageLinks(from, to, { whole = false, dry = false } = {}) {
  const re = new RegExp(`^${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|#|/)`), found = [];
  const fix = v => (typeof v === 'string' && re.test(v) ? (whole ? to : v.replace(re, to)) : v);
  const inText = (t, open, close) => t.replace(new RegExp(`(${open})([^${close}]*)`, 'g'), (m, o, h) => o + fix(h));
  let changed = 0;
  for (const [t, file] of trees()) {
    let hit = false, n;
    const set = (o, k, v) => {
      if (v === o[k]) return;
      if (dry) return void found.push({ page: file.replace(/^(pages|prefabs)\//, '').replace(/(\.prefab)?\.json$/, ''), id: n.id, name: n.name, href: o[k] });
      o[k] = v; hit = true; changed++;
    };
    for ([n] of walk(t)) {
      if (dry && n._inst && file.startsWith('pages/')) continue; // a prefab's content: listed once, under the prefab
      for (const c of n.components ?? []) {
        const d = def(c.type), p = c.props ?? {};
        for (const [k, sc] of Object.entries(d?.props ?? {})) {
          if (typeof p[k] !== 'string') continue;
          if (sc.type === 'href') set(p, k, fix(p[k]));
          for (const o of Object.values(n.overrides ?? {})) for (const ok of Object.keys(o)) if (sc.type === 'href' && ok.endsWith(`${c.type}.${k}`)) set(o, ok, fix(o[ok]));
        }
        if (c.type === 'NavigationMenu' && typeof p.items === 'string' && dry) { for (const l of p.items.split('\n')) if (l.includes('|') && re.test(l.slice(l.indexOf('|') + 1).trim())) set({ items: l.trim() }, 'items', null); }
        else if (c.type === 'NavigationMenu' && typeof p.items === 'string') set(p, 'items', p.items.split('\n').map(l => { const i = l.indexOf('|'); return i < 0 ? l : `${l.slice(0, i + 1)} ${fix(l.slice(i + 1).trim())}`; }).join('\n'));
        if (c.type === 'Markdown' && typeof p.text === 'string') set(p, 'text', inText(p.text, '\\]\\(\\s*', ')\\s'));
        if (c.type === 'Text' && typeof p.text === 'string') set(p, 'text', inText(p.text, 'href="', '"'));
      }
    }
    if (hit) S.dirty.add(file);
  }
  return dry ? found : changed;
}
// Rename a page (pages/a.json -> pages/b.json, nested names allowed) and update the links to it. Not undoable: the
// undo history is cleared, as it holds snapshots under the old name.
// project.json redirects { old: new } (page names or page/<slug>): the build writes a forwarding page at each old
// address. Chains collapse (a -> b, then b -> c: a -> c), and an address that is real again stops forwarding.
export function addRedirect(from, to) {
  const r = { ...(S.P.project.redirects ?? {}) };
  for (const k of Object.keys(r)) if (r[k] === from) r[k] = to;
  delete r[to];
  if (from !== to) r[from] = to;
  setProjectSetting('redirects', Object.keys(r).length ? r : undefined);
}
export { slugify };
export function renamePage(from, to, { redirect = false } = {}) {
  if (!S.P.pages[from] || from === to) return false;
  if (!validPageName(to)) return log(`"${to}" is not a valid page name: letters, digits, - and _, with / for folders`, 'error'), false;
  if (S.P.pages[to]) return log(`A page named ${to} exists`, 'error'), false;
  if (S.prefabEdit) closePrefab();
  S.P.pages[to] = S.P.pages[from]; delete S.P.pages[from];
  S.dirty.add(`pages/${from}.json`); S.dirty.add(`pages/${to}.json`); // the old file is deleted on save
  const n = retargetPageLinks(from, to);
  if (redirect) addRedirect(from, to);
  else if (Object.values(S.P.project.redirects ?? {}).includes(from)) setProjectSetting('redirects', Object.fromEntries(Object.entries(S.P.project.redirects).map(([k, v]) => [k, v === from ? to : v])));
  undoStack.length = redoStack.length = 0;
  if (S.page === from) S.page = to;
  emit('page'); emit('structure'); emit('selection');
  log(`Renamed page ${from} to ${to}${n ? `; updated ${n} link(s)` : ''}. Save to write the files.`);
  return true;
}
export function duplicatePage(name, to) {
  if (!S.P.pages[name] || S.P.pages[to] || !validPageName(to)) return false;
  const t = cloneTree(S.P.pages[name]), c = getComponent(t, 'Canvas');
  if (c?.props?.title) c.props.title = `${c.props.title} (copy)`;
  S.P.pages[to] = t; S.dirty.add(`pages/${to}.json`);
  setPage(to);
  return true;
}

// ---------- preview / generated code ----------
// asset versions from size + mtime: preview URLs change when a file changes, and are otherwise cached for good
const ver = f => f.size.toString(36) + Math.floor(f.mtime ?? 0).toString(36);
const assetVersions = () => Object.fromEntries((S.P.assets ?? []).map(a => [a.path, ver(a)]));
const extensionVersions = () => Object.fromEntries(Object.entries(S.P.extensions ?? {}).map(([n, e]) => [n, ver(e)]));
const collections = () => Object.keys(S.P.pages).filter(n => getComponent(S.P.pages[n], 'Canvas')?.props?.collection);
export const ctx = extra => makeCtx({ importMap: S.P.importMap, pages: Object.keys(S.P.pages), collections: collections(), customs: S.P.components, behaviours: S.behaviourMeta, json: S.P.json, text: S.P.text, clips: S.P.clips, breakpoints: breakpoints(), assetVersions: assetVersions(), extensionVersions: extensionVersions(), inject: S.P.project.inject, tokens: S.P.project.tokens, prefabs: S.P.prefabs, spawnable: S.P.project.spawnable, ...extra });
// editor=true: behaviours/animators don't auto-run (Scene). Play mode passes editor=false.
// Absolute <base>: Chrome's srcdoc preload scanner resolves a relative one against the editor URL.
// collection (template) pages preview one item: [{ slug, item, index }] / the previewed one's scope
export const pageItems = () => (S.P && root() ? collectionItems(root(), ctx()) : null);
const previewScope = () => { const it = pageItems(); return it?.length ? collectionScope(it, Math.min(S.collectionItem, it.length - 1), S.page) : null; };
export function setCollectionItem(i) { S.collectionItem = i; emit('structure'); }
export const previewHTML = (editor = !S.playing) =>
  renderDocument(root(), ctx({ editor, base: location.origin + '/project/', currentPage: S.page, ...languageOptions(S.P.project, S.P.json, editLanguage() || undefined) }), { name: S.page, cssHref: null, scope: previewScope() }).html;
export const generatedCode = () => renderDocument(root(), ctx({ currentPage: S.page }), { name: S.page, scope: previewScope() }); // { html, css } as built (the build versions assets by content hash)

// Play mode. Stop undoes the edits you made while playing (as Unity does), so trying things out leaves the project
// as it was; Edit › Redo brings them back. keep: Stop & Keep Edits leaves them in place (unsaved, undoable as usual).
// The undo steps above playMark were made while playing. Content window edits (posts, data files) are kept, as
// Unity keeps asset edits: Stop puts their data back after undoing.
let playMark = 0;
export const playEditCount = () => (S.playing ? undoStack.slice(playMark).filter(e => !e.content).length : 0);
export function setPlaying(on, { keep = false } = {}) {
  const stopping = !on && S.playing, n = stopping && !keep ? playEditCount() : 0;
  if (on && !S.playing) playMark = undoStack.length;
  lastEdit = { label: '', t: 0 }; // an edit never merges across Play start or Stop
  if (stopping && !keep && undoStack.length > playMark) {
    const files = new Set(undoStack.slice(playMark).filter(e => e.content).flatMap(e => e.content));
    const kept = [...files].map(f => [f, JSON.stringify(S.P.json[f] ?? null)]);
    while (undoStack.length > playMark) undo();
    // put the kept data back as one undo step of its own (Undo takes it back out), and into the Redo snapshots, so
    // redoing the page edits doesn't bring back the data as it was before
    const back = kept.filter(([f, v]) => JSON.stringify(S.P.json[f] ?? null) !== v);
    if (back.length) {
      undoStack.push({ label: 'Keep Content edits from Play', snap: snap(), content: back.map(([f]) => f) });
      for (const [f, v] of back) { S.P.json[f] = JSON.parse(v); S.dirty.add(dataKey(f)); }
      for (const e of redoStack) {
        const o = JSON.parse(e.snap);
        if (o.json && back.some(([f]) => f in o.json)) { for (const [f, v] of back) if (f in o.json) o.json[f] = JSON.parse(v); e.snap = JSON.stringify(o); }
      }
      emit('content', 'undo');
    }
  }
  S.playing = on;
  if (n) log(`Stopped: ${n} edit${n > 1 ? 's' : ''} made in Play mode undone. Edit › Redo brings ${n > 1 ? 'them' : 'it'} back; Stop & Keep Edits keeps them next time.`);
  else if (stopping && keep) log('Stopped: the edits made in Play mode are kept (not saved yet).');
  emit('play');
}

// ---------- files / server ----------
const H = { 'x-gpsb': '1' }; // required by the server for every non-GET request (+ x-gpsb-project once loaded)
const ok = r => (r.ok ? r.json() : r.text().then(t => Promise.reject(new Error(t))));
export const api = {
  get: p => fetch('/api/file?path=' + encodeURIComponent(p)).then(r => (r.ok ? r.text() : Promise.reject(new Error(r.statusText)))),
  put: (p, body) => fetch('/api/file?path=' + encodeURIComponent(p), { method: 'PUT', body, headers: H }).then(ok),
  del: p => fetch('/api/file?path=' + encodeURIComponent(p), { method: 'DELETE', headers: H }).then(ok),
  rename: (from, to) => fetch(`/api/rename?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { method: 'POST', headers: H }).then(ok),
  build: () => fetch('/api/build', { method: 'POST', headers: H }).then(ok),
  post: (p, body) => fetch(p, { method: 'POST', body: JSON.stringify(body), headers: { ...H, 'content-type': 'application/json' } }).then(ok),
};

// Markdown collection items as they were read (content/<name> -> items): items left as they were keep their file byte
// for byte; changed ones are rewritten (toMarkdownFile), new ones get <slug>.md, deleted ones' files are removed.
const contentBase = {}, slugRenames = {}; // content/<name> -> { newSlug: slug its file has }
export const noteSlugRename = (key, from, to) => { const r = (slugRenames[key] ??= {}); r[to] = r[from] ?? from; delete r[from]; };
const rememberContent = keys => { for (const k of keys) contentBase[k] = clone(S.P.json[k] ?? []); };
async function saveMarkdown(key) {
  const items = S.P.json[key] ?? [], base = new Map((contentBase[key] ?? []).map(it => [String(it.slug), JSON.stringify(it)]));
  const files = S.P.contentFiles?.[key] ?? {}, keep = new Set(), used = new Set(), names = {};
  for (const it of items) {
    const slug = String(it.slug ?? ''), name = files[slug] ?? `${slugify(slug || it.title || 'item') || 'item'}.md`;
    if (used.has(name)) throw new Error(`two items would be saved as ${key}/${name}: give each its own slug`);
    used.add(name); names[slug] = name;
    if (files[slug] && base.get(slug) === JSON.stringify(it)) { keep.add(name); continue; }
    const from = files[slug] ?? files[slugRenames[key]?.[slug]]; // its file (before a slug change): only changed fields are rewritten
    const original = from ? await api.get(`${key}/${from}`).catch(() => null) : null;
    await api.put(`${key}/${name}`, toMarkdownFile(it, name.replace(/\.(md|markdown)$/i, ''), original));
    keep.add(name);
  }
  for (const f of Object.values(files)) if (!keep.has(f)) await api.del(`${key}/${f}`);
  (S.P.contentFiles ??= {})[key] = names;
  delete slugRenames[key];
  rememberContent([key]);
}
export async function save() {
  const files = [...S.dirty];
  const content = f => {
    const tree = f.startsWith('pages/') ? S.P.pages[f.slice(6, -5)] : f.startsWith('prefabs/') ? S.P.prefabs[f.slice(8, -12)] : undefined;
    const body = f === 'project.json' ? S.P.project : tree ? collapsePrefabs(tree) // instances are saved as references
      : f.startsWith('animations/') ? S.P.clips[f.slice(11, -10)]
        : f.startsWith('assets/') && f.endsWith('.json') ? S.P.json[f.slice(7)] ?? undefined : undefined; // Content window edits
    return body === undefined ? undefined : formatJSON(body);
  };
  let ok = 0;
  for (const f of files) {
    if (isMarkdown(f)) {
      const before = JSON.stringify(S.P.json[f]);
      try { await saveMarkdown(f); ok++; if (JSON.stringify(S.P.json[f]) === before) S.dirty.delete(f); }
      catch (e) { log(`Save ${f} failed: ${e.message}`, 'error'); }
      continue;
    }
    const text = content(f);
    try {
      if (text === undefined) await api.del(f); else await api.put(f, text);
      ok++;
      if (content(f) === text) S.dirty.delete(f); // edited while the request was in flight: stays dirty
    } catch (e) { log(`Save ${f} failed: ${e.message}`, 'error'); }
  }
  if (files.length) log(`Saved ${ok} file(s)` + (ok < files.length ? `, ${files.length - ok} failed` : ''), ok < files.length ? 'warn' : 'info'); // nothing to save: say nothing
  emit('saved');
}

export async function build() {
  await save();
  try {
    const r = await api.build();
    for (const w of r.warnings ?? []) log(`Build: ${w}`, 'warn');
    const n = l => (r.audit ?? []).filter(f => f.level === l).length;
    if (n('error') || n('warning')) { log(`Audit: ${n('error')} error(s), ${n('warning')} warning(s). Window › Audit lists them.`, n('error') ? 'error' : 'warn'); emit('audit'); }
    log(`Built ${r.files?.length ?? r.pages.length} page(s) from ${r.pages.length} page file(s) -> ${r.out}`);
    emit('built', r); // the status bar offers Open site / Show folder
  }
  catch (e) { log(`Build failed: ${e.message}`, 'error'); }
}

export async function upload(file, dir = '') {
  const p = ['assets', dir, file.name].filter(Boolean).join('/');
  await api.put(p, file);
  log(`Imported ${p}`);
  await reloadMeta();
  return p.slice(7);
}

// extensions/<Name>.js -> registered like built-ins (Add Component, inspector, preview); re-imported when they change
async function loadExtensions() {
  for (const n of extensionNames()) if (!S.P.extensions?.[n]) unregisterComponent(n);
  for (const [name, e] of Object.entries(S.P.extensions ?? {})) {
    try { registerComponent(name, (await import(`/project/${e.module ?? e.path}?v=${ver(e)}`)).default); } // .ts: served compiled as .js
    catch (err) { log(`Extension ${name}: ${err.message}`, 'error'); }
  }
}

async function loadBehaviours() {
  S.behaviourMeta = {};
  for (const [name, b] of Object.entries(S.P.behaviours)) {
    try {
      const m = await import(`/project/${b.module ?? b.path}?t=${Date.now()}`);
      const proto = m.default?.prototype ?? {};
      const methods = Object.getOwnPropertyNames(proto).filter(k => k !== 'constructor' && typeof Object.getOwnPropertyDescriptor(proto, k).value === 'function'); // not getters: they'd run without an instance
      S.behaviourMeta[name] = { props: m.props ?? m.default?.props ?? {}, methods };
    } catch (e) { S.behaviourMeta[name] = { props: {}, methods: [], error: String(e) }; log(`Behaviour ${name}: ${e.message}`, 'error'); }
  }
}

export async function load() {
  const r = await fetch('/api/project');
  if (r.status === 409) return void location.replace('/'); // no project open: back to the Project Hub
  S.P = await r.json();
  H['x-gpsb-project'] = encodeURIComponent(S.P.root);
  for (const e of S.P.errors ?? []) log(`${e.file}: ${e.error}` + (/^(pages|animations)\//.test(e.file) ? ' (not loaded; fix the file and reload)' : ''), 'error');
  if (!S.P.pages[S.page]) S.page = Object.keys(S.P.pages)[0];
  S.P.prefabs ??= {};
  for (const t of Object.values(S.P.pages)) expandPrefabs(t, S.P.prefabs);
  rememberContent(Object.keys(S.P.content ?? {}));
  await loadExtensions();
  await loadBehaviours();
  emit('load'); emit('page'); emit('assets'); emit('structure'); emit('selection'); emit('anim');
}

// Re-read assets / components / behaviours / json without touching pages or clips (unsaved edits survive).
export async function reloadMeta() {
  const r = await fetch('/api/project');
  if (!r.ok) return log('Project reload failed: ' + await r.text(), 'error');
  const P = await r.json();
  if (P.root !== S.P.root) return log('A different project was opened in the Hub; reload this tab to edit it.', 'warn');
  const unsaved = Object.keys(S.P.json ?? {}).filter(f => S.dirty.has(dataKey(f)));
  for (const f of unsaved) { P.json[f] = S.P.json[f]; if (S.P.contentFiles?.[f]) (P.contentFiles ??= {})[f] = S.P.contentFiles[f]; } // unsaved Content edits win
  for (const k of ['components', 'behaviours', 'assets', 'json', 'text', 'extensions', 'importMap', 'content', 'contentFiles']) S.P[k] = P[k];
  rememberContent(Object.keys(S.P.content ?? {}).filter(k => !unsaved.includes(k)));
  for (const e of P.errors ?? []) if (/^(components|assets|content)\//.test(e.file)) log(`${e.file}: ${e.error}`, 'error');
  await loadExtensions();
  await loadBehaviours();
  emit('assets'); emit('structure'); emit('content');
}

// npm packages changed (Package Manager, `gpsb add`): previews pick them up at once; the editor page's own import map
// (used to read the project's scripts) only on reload
let packagesNote = false;
export async function packagesChanged() {
  await reloadMeta();
  emit('packages');
  if (!packagesNote) { packagesNote = true; log('Packages changed. Previews and Play mode use them now; reload the editor (after saving) so the Inspector can read scripts that import new packages.', 'warn'); }
}

// external file edits (VS Code etc.) -> hot reload components/behaviours/assets
new EventSource('/api/events').onmessage = e => {
  const { file } = JSON.parse(e.data);
  emit('file', file);
  if (/^(components|behaviours|assets|extensions|content)\//.test(file)) { clearTimeout(load.t); load.t = setTimeout(reloadMeta, 150); }
  if (file === 'packages/packages-lock.json') { clearTimeout(load.p); load.p = setTimeout(packagesChanged, 300); }
};
