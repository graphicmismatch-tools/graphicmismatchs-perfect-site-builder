// Main toolbar: menu bar, transform tools, play/pause/step, page dropdown, save/build.
// Also exports the shared popup menu helper (hierarchy uses it).
import * as S from '../state.js';
import * as layout from '../layout.js';
import * as prefs from '../prefs.js';
import { openPreferences, shortcut as sc } from '../preferences.js';
import { openProjectSettings } from '../settings.js';
import { openPackageManager } from '../packages.js';
import { openSectionPicker } from '../sectionpicker.js';
import { openFind } from '../find.js';
import { pageActions } from '../pages.js';
import { ask, askText } from '../fields.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d ? `<path d="${d}"/>` : ''}${extra}</svg>`;
export const ICONS = {
  hand: svg('M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.3l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15'),
  move: svg('M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20'),
  rotate: svg('M21 12a9 9 0 1 1-9-9c2.5 0 4.9 1 6.7 2.7L21 8M21 3v5h-5'),
  scale: svg('M14 3h7v7M21 3l-9 9', '<rect x="3" y="12" width="9" height="9" rx="1"/>'),
  rect: svg('', '<rect x="4" y="4" width="16" height="16" rx="1"/><circle cx="4" cy="4" r="1.6" fill="currentColor"/><circle cx="20" cy="4" r="1.6" fill="currentColor"/><circle cx="4" cy="20" r="1.6" fill="currentColor"/><circle cx="20" cy="20" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>'),
  play: svg('', '<path d="M7 4l13 8-13 8z" fill="currentColor"/>'),
  pause: svg('', '<rect x="6" y="5" width="4" height="14" fill="currentColor"/><rect x="14" y="5" width="4" height="14" fill="currentColor"/>'),
  step: svg('', '<path d="M5 4l11 8-11 8z" fill="currentColor"/><rect x="17" y="5" width="3" height="14" fill="currentColor"/>'),
  keep: svg('', '<rect x="5" y="5" width="14" height="14" rx="1" fill="currentColor"/><path d="M8.5 12.5l2.5 2.5 4.5-5" stroke="var(--tool)" stroke-width="2.2" fill="none"/>'),
  scene: svg('M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10'),
  layout: svg('', '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M9 4v16M9 13h12"/>'),
  save: svg('M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8'),
  build: svg('M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7L12 12l8.7-5M12 22V12'),
};
const TOOLS = [['hand', 'Q', 'View Tool'], ['move', 'W', 'Move Tool'], ['rotate', 'E', 'Rotate Tool'], ['scale', 'R', 'Scale Tool'], ['rect', 'T', 'Rect Tool']];
const words = t => t.replace(/(?<=[a-z])(?=[A-Z])/g, ' ');

// ---------- popup menu ----------
// items: [{ label, action, shortcut, disabled, checked, sub: items }, '-' ]. owner: element whose clicks don't close it.
const stack = [];
let owner = null, onClose = null;
export function closeMenus(from = 0) {
  for (const m of stack.splice(from)) m.remove();
  if (stack.length) return;
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('keydown', escKey, true);
  removeEventListener('blur', closeAll);
  const f = onClose; owner = onClose = null; f?.();
}
const closeAll = () => closeMenus();
const outside = e => { if (!e.target.closest?.('.menu') && !owner?.contains(e.target)) closeMenus(); };
const escKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenus(stack.length > 1 ? stack.length - 1 : 0); } };

export function menu(items, x, y, opts = {}, level = 0) {
  if (level === 0) { closeMenus(); owner = opts.owner ?? null; onClose = opts.onClose ?? null; }
  else closeMenus(level);
  const m = document.createElement('div');
  m.className = 'menu';
  for (const it of items) {
    if (it === '-') { m.append(document.createElement('hr')); continue; }
    const d = document.createElement('div');
    d.className = [it.disabled && 'off', it.sub && 'sub'].filter(Boolean).join(' ');
    d.innerHTML = `<i>${it.checked ? '✓' : ''}</i><span>${esc(it.label)}</span><kbd>${esc(it.shortcut ?? '')}</kbd>`;
    d.onpointerenter = () => {
      if (stack.length > level + 1) closeMenus(level + 1);
      if (!it.sub || it.disabled) return;
      const r = d.getBoundingClientRect();
      const sm = menu(it.sub, r.right, r.top - 5, opts, level + 1);
      if (r.right + sm.offsetWidth > innerWidth) sm.style.left = Math.max(0, r.left - sm.offsetWidth) + 'px';
    };
    d.onclick = e => { e.stopPropagation(); if (it.disabled || it.sub) return; closeMenus(); it.action?.(); };
    m.append(d);
  }
  document.body.append(m);
  m.style.left = Math.max(0, Math.min(x, innerWidth - m.offsetWidth)) + 'px';
  m.style.top = Math.max(0, Math.min(y, innerHeight - m.offsetHeight)) + 'px';
  stack.push(m);
  if (level === 0) {
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escKey, true);
    addEventListener('blur', closeAll);
  }
  return m;
}
export const menuAt = (items, el, opts = {}) => { const r = el.getBoundingClientRect(); return menu(items, r.left, r.bottom, { owner: el, ...opts }); };

// ---------- shared actions ----------
const customNode = name => {
  const type = 'component:' + name, n = S.PRESETS['Create Empty']();
  return Object.assign(n, { name, components: [{ type, props: S.propsOf({ type, props: {} }) }], rect: { ...n.rect, size: [300, 200] } });
};
// WebObject create entries (presets except Create Empty + custom components) under parentId.
// Object menu: the everyday objects first, the rest in groups ([label, preset] pairs; label defaults to the preset)
const BASIC = ['Text', 'Text Block', 'Image', 'Button', 'Link', 'Panel'];
const GROUPS = {
  Layout: [['Empty Section', 'Section'], 'Content Column', 'Horizontal Layout', 'Vertical Layout', 'Grid Layout', 'Scroll View', 'Scrollbar'],
  Media: ['Raw Image', 'Video', 'Audio', 'IFrame', 'Markdown'],
  Forms: ['Input Field', 'Dropdown', 'Toggle', 'Slider', 'Contact Form'],
  Data: ['Repeat'],
};
export function createItems(parentId) {
  const customs = Object.keys(S.S.P?.components ?? {});
  const item = x => { const [label, k] = Array.isArray(x) ? x : [x, x]; return { label, action: () => S.create(k, parentId) }; };
  const listed = new Set(['Create Empty', ...BASIC, ...Object.values(GROUPS).flat().map(x => (Array.isArray(x) ? x[1] : x)), ...Object.values(S.PRESET_GROUPS).flat()]);
  const rest = Object.keys(S.PRESETS).filter(k => !listed.has(k)); // presets added later still show up
  return [
    { label: 'Section from Library…', action: () => openSectionPicker() }, '-',
    ...BASIC.map(item), '-',
    ...Object.entries(GROUPS).map(([g, ks]) => ({ label: g, sub: ks.map(item) })),
    ...Object.entries(S.PRESET_GROUPS).map(([g, ks]) => ({ label: g, sub: ks.map(item) })),
    ...(rest.length ? [{ label: 'More', sub: rest.map(item) }] : []),
    ...(customs.length ? ['-', { label: 'Custom Components', sub: customs.map(n => ({ label: n, action: () => S.create(customNode(n), parentId) })) }] : []),
  ];
}
// Prefab submenu for the active node: create one from it, or work with the instance it belongs to
export function prefabItems(a) {
  const inst = a && S.instanceRoot(a.id), names = Object.keys(S.S.P.prefabs ?? {});
  return [
    { label: 'Create Prefab…', disabled: !a || a === S.root() || !!a._inst, action: async () => {
      const n = await askText('Create Prefab', 'Prefab name:', a.name, { ok: 'Create' });
      if (n) S.createPrefab(a.id, n);
    } },
    { label: 'Prefab', disabled: !inst, sub: inst ? [
      { label: `Open "${inst.prefab}"`, action: () => S.openPrefab(inst.prefab), disabled: !!inst._missing },
      { label: 'Select Instance Root', action: () => S.select(inst.id), disabled: inst === a },
      '-',
      { label: 'Apply Overrides to Prefab', action: async () => { const k = Object.keys(inst.prefabOverrides).length; if (await ask('Apply to prefab', `Apply ${k} change${k > 1 ? 's' : ''} of "${inst.name}" to the prefab "${inst.prefab}"?\nEvery instance of it updates. Undo (Ctrl+Z) takes it back.`, { ok: 'Apply All' })) S.applyInstance(inst.id); }, disabled: !inst.prefabOverrides || !Object.keys(inst.prefabOverrides).length },
      { label: 'Revert Overrides', action: () => S.revertInstance(inst.id), disabled: !inst.prefabOverrides || !Object.keys(inst.prefabOverrides).length },
      '-',
      { label: 'Unpack', action: () => S.unpack(inst.id) },
    ] : [] },
    { label: 'Add Prefab', disabled: !names.length, sub: names.map(n => ({ label: n, action: () => S.instantiate(n, a && a !== S.root() ? a.id : undefined) })) },
  ];
}

// newest first: redo steps (greyed check), the current state, then undo steps; picking one jumps there
function historyItems() {
  const h = S.history(), out = [];
  for (let k = Math.min(15, h.redo.length); k >= 1; k--) out.push({ label: h.redo[k - 1], action: () => S.jump(k) }); // h.redo[0] = next redo
  out.push({ label: 'Current state', checked: true, disabled: true });
  h.undo.slice(0, 25).forEach((l, i) => out.push({ label: l, action: () => S.jump(-(i + 1)) }));
  if (h.undo.length > 25) out.push({ label: `… ${h.undo.length - 25} older`, disabled: true });
  return out.length > 1 ? out : [{ label: 'Nothing to undo', disabled: true }];
}
let building = false, refreshFiles = () => {};
export async function buildSite() {
  if (building) return;
  building = true; refreshFiles();
  try { await S.build(); } finally { building = false; refreshFiles(); }
}

// ---------- projects (File > Open Recent) ----------
let recent = [];
const H = { 'x-gpsb': '1', 'content-type': 'application/json' };
const loadRecent = () => fetch('/api/hub/projects').then(r => r.json()).then(d => {
  recent = d.projects.filter(p => p.exists && p.path !== d.open).sort((a, b) => (b.lastOpened ?? '').localeCompare(a.lastOpened ?? '')).slice(0, 10);
}).catch(() => {});
async function openProject(path) {
  if (S.S.dirty.size) {
    if (!confirm(`Save changes to "${S.S.P.project.name}" before opening another project?\n(Cancel keeps this project open.)`)) return;
    await S.save();
    if (S.S.dirty.size) return S.log('Not switching projects: some files failed to save', 'error');
  }
  const r = await fetch('/api/hub/open', { method: 'POST', headers: H, body: JSON.stringify({ path }) });
  if (!r.ok) return S.log(`Open ${path} failed: ${await r.text()}`, 'error');
  location.href = '/editor/';
}

// ---------- menus ----------
const allIds = () => [...S.walk(S.root())].slice(1).map(([n]) => n.id);
const nonRoot = () => S.S.selection.some(id => id !== S.root()?.id);
function componentItems() {
  const n = S.active();
  if (!n) return [{ label: 'Select a WebObject first', disabled: true }];
  const isRoot = n === S.root(), cats = {};
  for (const [t, d] of Object.entries(S.builtins)) if (!d.root || isRoot) (cats[d.category] ??= []).push(t);
  const item = (t, label = words(t)) => ({ label, disabled: !t.startsWith('behaviour:') && !!S.getComponent(n, t), action: () => S.addComponent(n.id, t) });
  const out = Object.entries(cats).map(([c, types]) => ({ label: c, sub: types.map(t => item(t)) }));
  const customs = Object.keys(S.S.P.components), behs = Object.keys(S.S.P.behaviours);
  out.push('-',
    { label: 'Custom Components', disabled: !customs.length, sub: customs.map(c => item('component:' + c, c)) },
    { label: 'Scripts', disabled: !behs.length, sub: behs.map(b => item('behaviour:' + b, b)) });
  return out;
}
const MENUS = {
  File: () => [
    { label: 'Page', sub: pageActions() },
    '-',
    { label: 'Save', shortcut: sc('save'), action: S.save },
    { label: 'Build Site', shortcut: sc('build'), action: buildSite },
    { label: 'Open Built Site', action: async () => { const w = window.open('', '_blank'); await buildSite(); if (w) w.location = '/preview/' + (S.S.page === 'index' ? '' : S.S.page); } }, // opened first: a popup after await is blocked
    { label: 'Project Settings…', action: () => openProjectSettings() },
    '-',
    { label: 'Open Project Hub', action: () => { location.href = '/'; } },
    { label: 'Open Recent', disabled: !recent.length, sub: recent.map(p => ({ label: `${p.name} — ${p.path}`, action: () => openProject(p.path) })) },
  ],
  Edit: () => {
    const sel = S.S.selection.length > 0;
    return [
      { label: 'Undo', shortcut: sc('undo'), action: S.undo },
      { label: 'Redo', shortcut: sc('redo'), action: S.redo },
      { label: 'Undo History', sub: historyItems() },
      '-',
      { label: 'Select All', shortcut: sc('selectAll'), action: () => S.select(allIds()) },
      { label: 'Find & Replace…', shortcut: sc('find'), action: () => openFind() },
      { label: 'Deselect All', action: () => S.select([]), disabled: !sel },
      '-',
      { label: 'Cut', shortcut: 'Ctrl+X', action: () => S.emit('clip', 'cut'), disabled: !nonRoot() },
      { label: 'Copy', shortcut: 'Ctrl+C', action: () => S.emit('clip', 'copy'), disabled: !nonRoot() },
      { label: 'Paste', shortcut: 'Ctrl+V', action: () => S.emit('clip', 'paste') },
      { label: 'Paste as Child', shortcut: 'Ctrl+Shift+V', action: () => S.emit('clip', 'pasteChild'), disabled: !sel },
      '-',
      { label: 'Rename', shortcut: sc('rename'), action: () => S.emit('rename'), disabled: !sel },
      { label: 'Duplicate', shortcut: sc('duplicate'), action: () => S.duplicate(), disabled: !nonRoot() },
      { label: 'Delete', shortcut: sc('delete'), action: () => S.deleteNodes(), disabled: !nonRoot() },
      '-',
      { label: 'Frame Selected', shortcut: sc('frame'), action: () => S.emit('frame'), disabled: !sel },
      '-',
      { label: 'Breakpoint', sub: [
        { label: 'Base', shortcut: sc('bp.0'), checked: !S.S.breakpoint, action: () => S.setBreakpoint(null) },
        ...S.breakpoints().map((b, i) => ({ label: `${b.name} (≤${b.maxWidth}px)`, shortcut: i < 5 ? sc(`bp.${i + 1}`) : '', checked: S.S.breakpoint === b.name, action: () => S.setBreakpoint(b.name) })),
        '-',
        { label: 'Edit Breakpoints…', action: () => S.emit('edit-breakpoints') },
      ] },
      '-',
      { label: S.S.playing ? 'Stop (undo edits made while playing)' : 'Play', shortcut: sc('play'), action: () => S.setPlaying(!S.S.playing) },
      { label: 'Stop & Keep Edits', shortcut: sc('stopKeep'), disabled: !S.S.playing, action: () => S.setPlaying(false, { keep: true }) },
      { label: 'Pause', shortcut: sc('pause'), checked: paused, action: togglePause },
      { label: 'Step', shortcut: sc('step'), action: step },
      '-',
      { label: 'Preferences…', shortcut: sc('prefs'), action: () => openPreferences() },
    ];
  },
  Object: () => {
    const a = S.active();
    return [
      { label: 'Create Empty', action: () => S.create('Create Empty') },
      { label: 'Create Empty Child', action: () => S.create('Create Empty', a.id, { nest: true }), disabled: !a },
      '-',
      ...createItems(a?.id),
      '-',
      { label: 'Align', disabled: !nonRoot(), sub: [
        ...[['left', 'Left'], ['center', 'Centre'], ['right', 'Right']].map(([k, l]) => ({ label: `Align ${l}`, action: () => S.emit('align', k) })), '-',
        ...[['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']].map(([k, l]) => ({ label: `Align ${l}`, action: () => S.emit('align', k) })), '-',
        { label: 'Distribute Horizontally', action: () => S.emit('align', 'distributeX'), disabled: S.S.selection.length < 3 },
        { label: 'Distribute Vertically', action: () => S.emit('align', 'distributeY'), disabled: S.S.selection.length < 3 },
        { label: 'One object aligns within its parent', disabled: true },
      ] },
      '-',
      ...prefabItems(a),
    ];
  },
  Component: componentItems,
  Window: () => [
    { label: 'Package Manager…', action: () => openPackageManager() },
    '-',
    { label: 'Layouts', sub: layout.layoutMenu() },
    '-',
    ...layout.windowItems(),
  ],
};

// ---------- pause (freezes the play-mode preview: rAF loop, CSS animations, media) ----------
let paused = false, held = [], frozen = [], pauseT = 0;
function applyPause() {
  const w = S.S.previewWin;
  el.querySelector('[data-act=pause]').classList.toggle('on', paused);
  if (!w || !S.S.playing) return;
  try {
    w.gpsbRaf ??= w.requestAnimationFrame;
    if (paused) {
      w.requestAnimationFrame = cb => (held.push(cb), 0);
      pauseT = w.performance.now();
      frozen = [...w.document.getAnimations().filter(a => a.playState === 'running'), ...[...w.document.querySelectorAll('video, audio')].filter(m => !m.paused)];
      frozen.forEach(a => a.pause());
    } else {
      w.requestAnimationFrame = w.gpsbRaf;
      held.splice(0).forEach(cb => w.gpsbRaf.call(w, cb));
      frozen.splice(0).forEach(a => a.play()?.catch?.(() => {}));
    }
  } catch (e) { S.log(`Pause: ${e.message}`, 'warn'); }
}
export function togglePause() { paused = !paused; applyPause(); }
export function step() {
  if (!S.S.playing) return;
  if (!paused) { paused = true; applyPause(); return; }
  pauseT += 1000 / 60; // one frame: runtimes compute dt from the rAF timestamp
  held.splice(0).forEach(cb => { try { cb(pauseT); } catch (e) { S.log(e.message, 'error', { source: 'page' }); } });
}

// ---------- mount ----------
let el;
export function mount(root) {
  el = root;
  el.innerHTML = `
    <div class="menubar">${Object.keys(MENUS).map(m => `<button data-menu="${m}">${m}</button>`).join('')}</div>
    <div class="tb">
      <div class="tb-left"><div class="tb-group tools">${TOOLS.map(([t, k, tip]) => `<button data-tool="${t}" title="${tip} (${k})">${ICONS[t]}</button>`).join('')}</div></div>
      <div class="tb-center"><div class="tb-group">
        <button data-act="play" title="Play (Ctrl+P)">${ICONS.play}</button><button data-act="pause" title="Pause">${ICONS.pause}</button><button data-act="step" title="Step">${ICONS.step}</button>
      </div><button class="tb-keep" data-act="keep" title="Stop & Keep Edits" hidden>${ICONS.keep}<span></span></button></div>
      <div class="tb-right">
        <button class="tb-btn tb-layout" data-act="layout" title="Editor layout">${ICONS.layout}<span></span><b>▾</b></button>
        <button class="tb-btn tb-page" data-act="page" title="Current page">${ICONS.scene}<span></span><b>▾</b></button>
        <button class="tb-btn" data-act="save" title="Save (Ctrl+S)">${ICONS.save}<span>Save</span></button>
        <button class="tb-btn primary" data-act="build" title="Save and build the static site">${ICONS.build}<span>Build Site</span></button>
      </div>
    </div>`;

  // menu bar: click opens, hovering another title while open switches (like native menus)
  const bar = el.querySelector('.menubar');
  let openName = null;
  const open = b => {
    if (!S.S.P) return;
    bar.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    openName = b.dataset.menu;
    menuAt(MENUS[openName](), b, { owner: bar, onClose: () => { openName = null; bar.querySelectorAll('.on').forEach(x => x.classList.remove('on')); } });
  };
  bar.onpointerdown = e => { const b = e.target.closest('button'); if (!b) return; e.preventDefault(); openName === b.dataset.menu ? closeMenus() : open(b); };
  bar.onpointerover = e => { const b = e.target.closest('button'); if (b && openName && openName !== b.dataset.menu) open(b); };

  el.querySelector('.tools').onclick = e => { const b = e.target.closest('[data-tool]'); if (b) S.setTool(b.dataset.tool); };
  const pageBtn = el.querySelector('[data-act=page]'), layoutBtn = el.querySelector('[data-act=layout]');
  const lname = () => { layoutBtn.querySelector('span').textContent = layout.layoutName(); };
  S.on('layout', lname); lname();
  loadRecent(); S.on('load', loadRecent);
  // tooltips follow rebound shortcuts
  const tips = () => {
    TOOLS.forEach(([t, , tip]) => { el.querySelector(`[data-tool=${t}]`).title = `${tip} (${sc('tool.' + t)})`; });
    el.querySelector('[data-act=play]').title = `Play (${sc('play')})`;
    el.querySelector('[data-act=pause]').title = `Pause (${sc('pause')})`;
    el.querySelector('[data-act=step]').title = `Step (${sc('step')})`;
    keepTip();
  };
  prefs.onChange(k => k === 'shortcuts' && tips()); tips();
  el.querySelector('.tb').onclick = e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'layout') return stack.length && owner === layoutBtn ? closeMenus() : menuAt(layout.layoutMenu(), layoutBtn);
    if (!act || !S.S.P) return;
    if (act === 'play') S.setPlaying(!S.S.playing);
    else if (act === 'keep') S.setPlaying(false, { keep: true });
    else if (act === 'pause') togglePause();
    else if (act === 'step') step();
    else if (act === 'save') S.save();
    else if (act === 'build') buildSite();
    else if (act === 'page') {
      if (stack.length && owner === pageBtn) return closeMenus();
      menuAt([
        ...Object.keys(S.S.P.pages).sort().map(n => ({ label: n, checked: n === S.S.page, action: () => S.setPage(n) })),
        '-',
        ...pageActions(),
      ], pageBtn);
    }
  };

  const tool = () => el.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === S.S.tool));
  // Stop & Keep Edits: shown while playing; plain Stop undoes what you edited during Play
  function keepTip() { // hoisted: the shortcut tooltips call it first
    const n = S.playEditCount(), keepBtn = el.querySelector('[data-act=keep]');
    keepBtn.querySelector('span').textContent = n ? String(n) : '';
    keepBtn.title = `Stop & Keep Edits (${sc('stopKeep')})${n ? `: keeps the ${n} edit${n > 1 ? 's' : ''} made while playing, which Stop undoes` : ': Stop undoes edits made while playing; this keeps them'}`;
  }
  S.on('play-edit', keepTip);
  const play = () => {
    el.querySelector('[data-act=keep]').hidden = !S.S.playing; keepTip();
    el.classList.toggle('playing', S.S.playing);
    el.querySelector('[data-act=play]').classList.toggle('on', S.S.playing);
    if (!S.S.playing) { held = []; frozen = []; }
    applyPause();
  };
  const files = refreshFiles = () => {
    if (!S.S.P) return;
    pageBtn.querySelector('span').textContent = S.S.page;
    const save = el.querySelector('[data-act=save]');
    save.classList.toggle('dirty', S.S.dirty.size > 0);
    save.title = S.S.dirty.size ? `Save (Ctrl+S) — unsaved: ${[...S.S.dirty].join(', ')}` : 'Save (Ctrl+S) — no changes';
    const build = el.querySelector('[data-act=build]');
    build.disabled = building;
    build.querySelector('span').textContent = building ? 'Building…' : 'Build Site';
  };
  S.on('tool', tool);
  S.on('play', play);
  S.on('preview-ready', () => paused && applyPause());
  for (const ev of ['load', 'page', 'structure', 'props', 'anim', 'saved']) S.on(ev, files);
  tool();
}
