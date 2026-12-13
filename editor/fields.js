// Inspector field widgets, popups and pickers.
// A binding is { id, get(), set(v), state?(), mixed?(), sub?(k, dflt) }; every widget returns { el, update }.
import * as S from './state.js';
import { icon } from './icons.js';
import { ICONS } from '/lib/icons.js';
import { isGradient, parseGradient, gradientCss, solid } from '/lib/gradient.js';
import { lerpValue } from '/lib/anim.js';

export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e[k] = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}

// Unity's ObjectNames.NicifyVariableName
export const nice = s => String(s).replace(/[-_]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/^./, c => c.toUpperCase()).trim();
export const fmt = v => (v == null || Number.isNaN(+v) ? '' : String(Math.round(v * 1000) / 1000));
export const fmtSize = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const focused = e => e.contains(document.activeElement);
export const DEFAULTS = { number: 0, int: 0, bool: false, color: '#ffffff', vec2: [0, 0], vec4: [0, 0, 0, 0], event: [], list: [] };
export const dflt = t => structuredClone(DEFAULTS[t] ?? '');

function tint(el, b) {
  const st = b.state?.();
  el.classList.toggle('keyed', !!st?.keyed);
  el.classList.toggle('animated', !!st && !st.keyed);
}

// ---------- popups / menus ----------
let closeCur = null;
export const closePopup = () => closeCur?.();
export function popup(content, { anchor, x, y, cls = '' } = {}) {
  closePopup();
  const p = h('div', { class: `popup ${cls}` }, content);
  document.body.append(p);
  const r = anchor?.getBoundingClientRect();
  let left = r ? r.left : x, top = r ? r.bottom + 2 : y;
  left = Math.max(4, Math.min(left, innerWidth - p.offsetWidth - 4));
  if (top + p.offsetHeight > innerHeight - 4) top = Math.max(4, r ? r.top - p.offsetHeight - 2 : innerHeight - p.offsetHeight - 4);
  Object.assign(p.style, { left: left + 'px', top: top + 'px' });
  const off = e => { if (!p.contains(e.target)) close(); };
  const close = () => { p.remove(); removeEventListener('pointerdown', off, true); if (closeCur === close) closeCur = null; };
  setTimeout(() => addEventListener('pointerdown', off, true));
  p.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  closeCur = close;
  return { el: p, close };
}

// items: [{ label, action, disabled }] | '-'
export function menu(items, x, y) {
  const m = h('div', { class: 'menu' });
  const p = popup(m, { x, y, cls: 'menu-pop' });
  for (const it of items) {
    if (it === '-') { if (m.lastChild && m.lastChild.tagName !== 'HR') m.append(h('hr')); continue; }
    if (!it) continue;
    m.append(h('div', { class: it.disabled ? 'dis' : '', onclick: () => { if (it.disabled) return; p.close(); it.action(); } }, it.label));
  }
  if (m.lastChild?.tagName === 'HR') m.lastChild.remove();
  return p;
}

// Arrow/Enter navigation over `.pk-it` rows of `list`, driven from a search input.
export function listNav(input, list) {
  input.addEventListener('keydown', e => {
    const its = [...list.querySelectorAll('.pk-it')];
    let i = its.findIndex(x => x.classList.contains('hi'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      i = Math.max(0, Math.min(its.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
      its.forEach((x, j) => x.classList.toggle('hi', j === i));
      its[i]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') { e.preventDefault(); (its[i] ?? its[0])?.click(); }
  });
}

// items: [{ value, label, sub?, thumb?(), indent? }]
export function picker(title, items, current, onPick, anchor) {
  const q = h('input', { class: 'pk-q', placeholder: 'Search…', spellcheck: 'false' });
  const list = h('div', { class: 'pk-list' });
  const draw = () => {
    const s = q.value.toLowerCase();
    list.replaceChildren(...items.filter(it => !s || it.value === '' || `${it.label} ${it.sub ?? ''}`.toLowerCase().includes(s)).map(it =>
      h('div', { class: 'pk-it' + (it.value === current ? ' on' : ''), style: it.indent && !s ? `padding-left:${6 + it.indent * 12}px` : null, title: it.sub ?? it.label, onclick: () => { p.close(); onPick(it.value); } },
        it.thumb?.() ?? null, h('span', { class: 'pk-l' }, it.label), it.sub ? h('small', {}, it.sub) : null)));
  };
  q.oninput = draw;
  listNav(q, list);
  const p = popup(h('div', { class: 'picker' }, h('div', { class: 'pk-title' }, title), q, list), { anchor, cls: 'pk' });
  draw();
  list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  q.focus();
  return p;
}

// a searchable grid of the built-in icons (lib/icons.js)
const iconSvg = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[n]}</svg>`;
export function pickIcon(current, onPick, anchor) {
  const q = h('input', { class: 'pk-q', placeholder: 'Search icons…', spellcheck: 'false' });
  const grid = h('div', { class: 'ic-grid' }), name = h('div', { class: 'ic-name' }, current);
  const draw = () => {
    const s = q.value.trim().toLowerCase();
    grid.replaceChildren(...Object.keys(ICONS).filter(n => !s || n.includes(s)).map(n =>
      h('button', { class: 'ic-it' + (n === current ? ' on' : ''), title: n, html: iconSvg(n), onclick: () => { p.close(); onPick(n); }, onpointerenter: () => (name.textContent = n) })));
  };
  q.oninput = draw;
  q.onkeydown = e => { if (e.key === 'Enter') grid.querySelector('.ic-it')?.click(); };
  const p = popup(h('div', { class: 'picker ic-picker' }, h('div', { class: 'pk-title' }, 'Select Icon'), q, grid, name), { anchor, cls: 'pk' });
  draw();
  grid.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  q.focus();
  return p;
}

// ---------- assets ----------
export let dragAsset = null; // { kind, value } while dragging from the Project panel (dragover can't read data)
export const setDragAsset = a => (dragAsset = a);
export const KIND_LABEL = { image: 'Sprite', video: 'Video Clip', audio: 'Audio Clip', json: 'JSON', font: 'Font', anim: 'Animation Clip', text: 'Text Asset', any: 'Asset' };
export const hidden = p => p.split('/').some(s => s.startsWith('.'));
export const visibleAssets = () => (S.S.P?.assets ?? []).filter(a => !hidden(a.path));
export function assetKind(v) {
  if (dragAsset?.value === v) return dragAsset.kind;
  if (S.S.P?.clips?.[v]) return 'anim';
  if (S.S.P?.content?.[v] != null) return 'json'; // a Markdown collection (content/<name>/)
  return S.S.P?.assets.find(a => a.path === v)?.type;
}
const fits = (kind, want) => kind && (want === 'any' ? kind !== 'anim' : kind === want);
export function thumb(kind, value) {
  // a {{binding}} (inside a Repeat) has no file to show
  if (kind === 'image' && value && !value.includes('{{')) return h('img', { class: 'th', src: S.assetUrl(value), loading: 'lazy', draggable: 'false' });
  return h('span', { class: 'th', html: icon(kind ?? 'file') });
}
export function pickAsset(kind, current, onPick, anchor) {
  const vals = kind === 'anim' ? Object.keys(S.S.P?.clips ?? {}).map(v => ({ v, k: 'anim' }))
    : [...visibleAssets().filter(a => fits(a.type, kind)).map(a => ({ v: a.path, k: a.type })),
      ...(kind === 'json' ? Object.keys(S.S.P?.content ?? {}).map(v => ({ v, k: 'json' })) : [])]; // Markdown collections (content/<name>/*.md)
  const items = [{ value: '', label: 'None' }, ...vals.map(({ v, k }) => ({ value: v, label: v.split('/').pop(), sub: v.includes('/') ? v.slice(0, v.lastIndexOf('/')) : '', thumb: () => thumb(k, v) }))];
  return picker(`Select ${KIND_LABEL[kind] ?? 'Asset'}`, items, current, onPick, anchor);
}

export function accept(el, type, fn, ok = () => true) {
  el.addEventListener('dragover', e => {
    if (!e.dataTransfer.types.includes(type) || !ok(null)) return;
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect = 'link';
    el.classList.add('drop');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', e => {
    el.classList.remove('drop');
    const v = e.dataTransfer.getData(type);
    if (!v) return;
    e.preventDefault(); e.stopPropagation();
    if (ok(v)) fn(v); else S.log(`${v} can't be used here`, 'warn');
  });
}
const acceptAsset = (el, kind, fn) => accept(el, 'application/x-gpsb-asset', fn, v => (v == null ? !dragAsset || fits(dragAsset.kind, kind) : fits(assetKind(v), kind)));

// ---------- primitives ----------
const evalNum = s => {
  if (!/^[\d\s.+\-*/()eE]+$/.test(s)) return NaN;
  try { return +Function(`"use strict";return (${s})`)(); } catch { return NaN; }
};
export function clampN(v, sc = {}) {
  if (sc.min != null) v = Math.max(sc.min, v);
  if (sc.max != null) v = Math.min(sc.max, v);
  return sc.type === 'int' ? Math.round(v) : Math.round(v * 1e4) / 1e4;
}

export function numInput(b, sc = {}) {
  const inp = h('input', { class: 'num', spellcheck: 'false' });
  const show = () => { inp.value = b.mixed?.() ? '—' : fmt(b.get()); };
  inp.onfocus = () => setTimeout(() => inp.select());
  inp.onchange = () => { const v = evalNum(inp.value); if (Number.isFinite(v)) b.set(clampN(v, sc)); else show(); };
  inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); else if (e.key === 'Escape') { show(); inp.blur(); } };
  return { el: inp, update() { if (!focused(inp)) show(); tint(inp, b); } };
}

// Drag a label horizontally to change a number (Shift x10, Alt x0.1), like Unity.
export function scrub(label, b, sc = {}) {
  label.classList.add('scrub');
  const step = sc.step ?? (sc.min != null && sc.max != null ? (sc.max - sc.min) / 200 : 1);
  label.onpointerdown = e => {
    if (e.button !== 0 || label.closest('.driven')) return; // fixed by another component: nothing to scrub
    e.preventDefault();
    const start = +b.get() || 0;
    let acc = 0;
    try { label.setPointerCapture(e.pointerId); } catch {}
    label.onpointermove = m => {
      acc += m.movementX * (m.shiftKey ? 10 : m.altKey ? 0.1 : 1);
      const v = clampN(start + acc * step, sc);
      if (v !== +b.get()) b.set(v);
    };
    label.onpointerup = label.onpointercancel = () => { label.onpointermove = null; };
  };
}

function textW(b, multi, mono) {
  const inp = multi ? h('textarea', { rows: mono ? 6 : 3, spellcheck: mono ? 'false' : 'true', class: mono ? 'mono' : '' }) : h('input', { type: 'text', spellcheck: 'false' });
  inp.oninput = () => b.set(inp.value);
  if (mono) inp.onkeydown = e => codeKeys(e, inp);
  return { el: inp, update() { if (!focused(inp)) inp.value = b.get() ?? ''; tint(inp, b); } };
}

// Rich text (a `text` prop with `rich: true`, e.g. Text.text): formatted editing over the HTML the prop holds, with a
// Source view of the HTML itself. Enter adds a <br>; paste is plain text. The formatted view never
// runs scripts or event handlers, so text that has any opens in Source and nothing is lost.
const parseBody = html => new DOMParser().parseFromString(`<body>${html ?? ''}`, 'text/html').body; // inert: nothing runs
function safeHTML(html) {
  const d = parseBody(html);
  for (const e of d.querySelectorAll('script, style, iframe, object, embed, link, meta, base, form')) e.remove();
  for (const e of d.querySelectorAll('*')) for (const a of [...e.attributes]) if (/^on/i.test(a.name) || /^\s*(javascript|vbscript):/i.test(a.value)) e.removeAttribute(a.name);
  return d.innerHTML;
}
const unsafe = html => safeHTML(html) !== parseBody(html).innerHTML;
function richW(b) {
  const ed = h('div', { class: 'rt-ed', contenteditable: 'true', spellcheck: 'true' });
  const src = h('textarea', { class: 'mono rt-src', rows: 4, spellcheck: 'false', hidden: '' });
  let source = false, shown = null;
  const commit = () => { shown = ed.innerHTML; b.set(shown); };
  const run = (c, v) => { ed.focus(); document.execCommand('styleWithCSS', false, c === 'foreColor'); document.execCommand(c, false, v); };
  const btn = (label, title, fn, cls = '') => h('button', { class: 'rt-b ' + cls, title, onmousedown: e => e.preventDefault(), onclick: fn }, label); // keeps the selection
  const color = h('input', { type: 'color', class: 'rt-color', title: 'Text colour' });
  color.onmousedown = () => { const s = getSelection(); color.range = s.rangeCount && ed.contains(s.anchorNode) ? s.getRangeAt(0) : null; };
  color.oninput = () => { if (color.range) { getSelection().removeAllRanges(); getSelection().addRange(color.range); } run('foreColor', color.value); };
  const srcBtn = btn('</>', 'Show the HTML', () => setSource(!source), 'rt-srcb');
  const bar = h('div', { class: 'rt-bar' },
    btn('B', 'Bold (Ctrl+B)', () => run('bold'), 'b'), btn('I', 'Italic (Ctrl+I)', () => run('italic'), 'i'),
    btn('U', 'Underline (Ctrl+U)', () => run('underline'), 'u'), btn('S', 'Strikethrough', () => run('strikeThrough'), 's'),
    btn('🔗', 'Link: a page name, URL or #anchor', async () => {
      const sl = getSelection(), r = sl.rangeCount && ed.contains(sl.anchorNode) ? sl.getRangeAt(0).cloneRange() : null; // the dialog takes the focus
      const u = await askText('Link', 'Link to (a page name, URL or #anchor):');
      if (!u) return;
      ed.focus(); if (r) { getSelection().removeAllRanges(); getSelection().addRange(r); }
      run('createLink', u);
    }),
    btn('⛓̸', 'Remove link', () => run('unlink')), color,
    btn('Tx', 'Clear formatting', () => { run('removeFormat'); run('unlink'); }), srcBtn);
  function setSource(on) {
    if (!on && unsafe(src.value)) { srcBtn.title = 'Has scripts or event handlers: edit it as HTML'; return; }
    source = on; srcBtn.classList.toggle('on', on);
    ed.hidden = on; src.hidden = !on;
    shown = null; show();
  }
  function show() {
    const v = b.get() ?? '';
    if (source) { if (!focused(src)) src.value = v; return; }
    if (unsafe(v)) return setSource(true);
    if (!focused(ed) && v !== shown) { ed.innerHTML = safeHTML(v); shown = v; }
  }
  ed.oninput = commit;
  src.oninput = () => b.set(src.value);
  ed.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertLineBreak'); } // a <div> would start a block
    else if (e.key === 'Escape') ed.blur();
  };
  ed.onpaste = e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); };
  return { el: h('div', { class: 'rt-wrap' }, bar, ed, src), update() { show(); tint(ed, b); tint(src, b); } };
}

function boolW(b) {
  const cb = h('input', { type: 'checkbox' });
  cb.onchange = () => b.set(cb.checked);
  return { el: h('div', { class: 'f-bool' }, cb), update() { cb.indeterminate = !!b.mixed?.(); cb.checked = !!b.get(); tint(cb, b); } };
}

function enumW(sc, b) {
  const sel = h('select', {}, (sc.options ?? []).map(o => h('option', { value: o }, nice(o))));
  sel.onchange = () => b.set(sel.value);
  return { el: sel, update() { if (!focused(sel)) sel.value = b.get() ?? ''; tint(sel, b); } };
}

const parseColor = v => {
  let m = /^#?([0-9a-f]{3,4})$/i.exec(v ?? '');
  if (m) v = '#' + [...m[1]].map(c => c + c).join('');
  m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(v ?? '');
  return m ? ['#' + m[1].toLowerCase(), m[2] ? parseInt(m[2], 16) : 255] : ['#000000', 255];
};
const outColor = (rgb, a) => rgb + (a < 255 ? Math.round(a).toString(16).padStart(2, '0') : '');
// design tokens (project.json tokens.colors / fonts / textStyles); a prop holding "$name" uses the token
const tokensOf = kind => S.S.P?.project.tokens?.[kind] ?? {};
const isToken = v => /^\$[\w-]+$/.test(v ?? '');
// small dropdown listing a token group; picking one sets "$name" (or the name itself for text styles)
function tokenSelect(kind, b, { prefix = '$', none = null } = {}) {
  const sel = h('select', { class: 'f-pages f-tok', title: 'Use a design token (Project Settings ▸ Design Tokens)' });
  const fill = () => sel.replaceChildren(h('option', { value: '' }, '◆'), ...(none ? [h('option', { value: '\0' }, none)] : []),
    ...Object.keys(tokensOf(kind)).map(n => h('option', { value: prefix + n }, n)));
  sel.onfocus = fill;
  sel.onchange = () => { if (sel.value === '\0') b.set(''); else if (sel.value) b.set(sel.value); sel.value = ''; sel.blur(); };
  fill();
  return sel;
}
// a colour field: picker, alpha, hex (or a gradient: linear-gradient(…)), design token, and (not for gradient stops)
// the gradient editor (paints: false = the prop can't show one, it uses the first colour)
function colorW(b, { stop = false, paints = true } = {}) {
  const pick = h('input', { type: 'color', tabindex: -1 });
  const sw = h('span', { class: 'sw-c' }), al = h('span', { class: 'sw-a' });
  const swatch = h('label', { class: 'swatch', title: 'Click to pick a color' }, sw, h('span', { class: 'sw-ab' }, al), pick);
  const alpha = h('input', { type: 'range', min: 0, max: 255, step: 1, class: 'alpha', title: 'Alpha' });
  const hex = h('input', { class: 'hex', spellcheck: 'false', title: '#rrggbb, #rrggbbaa or a CSS gradient' });
  const shown = () => { const v = b.get(); return isToken(v) ? tokensOf('colors')[v.slice(1)] : v; }; // a token shows its colour
  pick.oninput = () => b.set(outColor(pick.value, parseColor(shown())[1]));
  alpha.oninput = () => b.set(outColor(parseColor(shown())[0], +alpha.value));
  hex.onchange = () => {
    const s = hex.value.trim();
    if (isToken(s) || (!stop && isGradient(s))) b.set(s);
    else if (/^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) b.set(outColor(...parseColor(s)));
    else w.update();
  };
  hex.onkeydown = e => { if (e.key === 'Enter') hex.blur(); };
  hex.onfocus = () => { if (hex.value !== (b.get() ?? '')) { hex.value = b.get() ?? ''; hex.select(); } }; // the gradient's CSS while you edit it
  hex.onblur = () => setTimeout(() => w.update());
  let gp = null; // the open gradient editor
  const openGrad = cur => { gp = gradientPopup(b, w.el, cur); };
  swatch.onclick = e => { if (isGradient(shown())) { e.preventDefault(); openGrad(); } };
  const grad = !stop && h('button', { class: 'f-grad', title: paints ? 'Gradient' : 'Gradient (this property shows its first colour)', onclick: () => {
    if (!isGradient(shown())) b.set(`linear-gradient(90deg, ${b.get() || '#000000'}, ${secondStop(shown() || '#000000')})`);
    openGrad();
  } });
  const tok = tokenSelect('colors', b);
  const w = {
    el: h('div', { class: 'f-color' + (stop ? '' : ' with-grad') }, swatch, alpha, hex, tok, grad),
    update() {
      const v = b.get(), g = isGradient(shown()), [rgb, a] = parseColor(shown());
      hex.classList.toggle('is-token', isToken(v));
      sw.style.background = g ? withTokens(shown()) : rgb; al.style.width = `${g ? 100 : (a / 255) * 100}%`;
      pick.disabled = alpha.disabled = g;
      if (grad) grad.classList.toggle('on', g);
      if (!focused(w.el)) { pick.value = rgb; alpha.value = a; }
      if (document.activeElement !== hex) hex.value = g && !isToken(v) ? gradLabel(v) : v ?? '';
      if (gp?.open()) gp.sync();
      tint(swatch, b); tint(hex, b);
    },
  };
  if (!stop) Object.assign(w.el, { gpsbGradient: openGrad, gpsbShown: shown });
  return w;
}
// "Gradient · 3 stops" (the hex box while it isn't being edited)
const gradLabel = v => { const g = parseGradient(v); return `${g.type === 'linear' ? 'Gradient' : nice(g.type) + ' gradient'} · ${g.stops.length} stops`; };
// $tokens in a gradient's stops -> their colours (for swatches; the page has them as CSS variables)
const withTokens = v => String(v).replace(/\$([\w-]+)/g, (m, n) => tokensOf('colors')[n] ?? m);

// Gradient editor: a preview bar with a handle per stop (click the bar to add one, drag a handle along it to move it or
// off it to remove it), direction presets, type, angle and the stops' colours. Every change is written to b; a gradient
// token is copied into the field.
const ANGLE = /(-?[\d.]+)deg/;
const DIRS = [['→', 'Right', 'linear', 90], ['↓', 'Down', 'linear', 180], ['↘', 'Diagonal', 'linear', 135], ['◎', 'Radial', 'radial', 0]];
// a stop's position in %: its own, else spread evenly between its neighbours' (as CSS does)
const stopPos = (stops, i) => {
  const at = j => parseFloat(stops[j].pos);
  if (Number.isFinite(at(i))) return at(i);
  let lo = i, hi = i;
  while (lo > 0 && !Number.isFinite(at(--lo)));
  while (hi < stops.length - 1 && !Number.isFinite(at(++hi)));
  const a = Number.isFinite(at(lo)) ? at(lo) : 0, z = Number.isFinite(at(hi)) ? at(hi) : 100, fa = lo === i ? 0 : lo, fz = hi === i ? stops.length - 1 : hi;
  return fz === fa ? a : a + ((z - a) * (i - fa)) / (fz - fa);
};
function gradientPopup(b, anchor, sel = 0) {
  const read = () => { const v = b.get(); return parseGradient(isToken(v) ? tokensOf('colors')[v.slice(1)] : v); };
  const g = read();
  if (!g) return null;
  let cur = Math.min(sel, g.stops.length - 1); // the selected stop
  const commit = () => { b.set(gradientCss(g)); paintBar(); };
  const type = h('select', { title: 'Gradient type' }, ['linear', 'radial', 'conic'].map(t => h('option', { value: t }, nice(t))));
  const angle = h('input', { class: 'num', spellcheck: 'false', title: 'Angle (degrees)', placeholder: '180' });
  const setup = () => {
    const a = angle.value.trim() === '' ? (g.type === 'linear' ? 180 : 0) : +angle.value || 0;
    g.setup = g.type === 'linear' ? `${a}deg` : g.type === 'conic' ? `from ${a}deg` : 'circle';
  };
  const head = () => {
    type.value = g.type; angle.value = ANGLE.exec(g.setup)?.[1] ?? ''; angle.disabled = g.type === 'radial';
    for (const d of dirs.children) d.classList.toggle('on', d.dataset.type === g.type && (g.type === 'radial' || +d.dataset.a === +(ANGLE.exec(g.setup)?.[1] ?? 180)));
  };
  const dirs = h('div', { class: 'g-dirs' }, DIRS.map(([icon, label, t, a]) => h('button', { title: label, 'data-type': t, 'data-a': a, onclick: () => {
    g.type = t; angle.value = t === 'linear' ? a : ''; setup(); head(); commit();
  } }, icon)));
  type.onchange = () => { g.type = type.value; setup(); head(); commit(); };
  angle.onchange = () => { setup(); head(); commit(); };
  angle.onkeydown = e => { if (e.key === 'Enter') angle.blur(); };

  // the bar: always left to right, whatever the angle, with the stops where they sit
  const bar = h('div', { class: 'g-bar', title: 'Click to add a stop' }), handles = h('div', { class: 'g-handles' });
  const flat = () => `linear-gradient(90deg, ${g.stops.map((st, i) => `${withTokens(st.color)} ${stopPos(g.stops, i)}%`).join(', ')})`;
  function paintBar() {
    bar.style.background = `${flat()}, repeating-conic-gradient(#999 0 25%, #ddd 0 50%) 0 0 / 10px 10px`;
    handles.replaceChildren(...g.stops.map((st, i) => {
      const hd = h('span', { class: 'g-h' + (i === cur ? ' on' : ''), title: 'Drag to move · drag off the bar to remove', style: `left: ${stopPos(g.stops, i)}%` }, h('i', { style: `background: ${withTokens(st.color)}` }));
      hd.onpointerdown = e => drag(e, i, hd);
      return hd;
    }));
  }
  const pct = e => { const r = bar.getBoundingClientRect(); return Math.round(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))); };
  bar.onpointerdown = e => { // a new stop where you click, the colour the gradient has there
    const at = pct(e), ps = g.stops.map((_, i) => stopPos(g.stops, i));
    g.stops.forEach((st, i) => { st.pos = `${ps[i]}%`; });
    let i = ps.findIndex(x => x > at); if (i < 0) i = g.stops.length;
    const lo = g.stops[Math.max(0, i - 1)], hi = g.stops[Math.min(g.stops.length - 1, i)], l = ps[Math.max(0, i - 1)], r = ps[Math.min(ps.length - 1, i)];
    const color = lo === hi ? lo.color : lerpValue(withTokens(lo.color), withTokens(hi.color), (at - l) / (r - l || 1));
    g.stops.splice(i, 0, { color: /^color-mix/.test(color) ? (at - l < r - at ? lo : hi).color : color, pos: `${at}%` }); // tokens: the nearer one
    cur = i; commit(); rows();
  };
  function drag(e, i, hd) {
    e.preventDefault(); e.stopPropagation();
    g.stops.forEach((st, j) => { st.pos = `${stopPos(g.stops, j)}%`; }); // explicit positions while one moves
    const st = g.stops[i], y0 = e.clientY;
    cur = i; rows(); hd = handles.children[i];
    try { hd.setPointerCapture(e.pointerId); } catch { /* a synthetic event */ }
    let off = false;
    hd.onpointermove = m => {
      off = g.stops.length > 2 && Math.abs(m.clientY - y0) > 28;
      hd.classList.toggle('off', off);
      st.pos = `${pct(m)}%`; hd.style.left = st.pos;
      bar.style.background = flat();
      b.set(gradientCss(g));
    };
    hd.onpointerup = hd.onpointercancel = () => {
      hd.onpointermove = hd.onpointerup = hd.onpointercancel = null;
      if (off) g.stops.splice(g.stops.indexOf(st), 1);
      g.stops.sort((a, z) => parseFloat(a.pos) - parseFloat(z.pos));
      cur = Math.max(0, g.stops.indexOf(st)); commit(); rows();
    };
  }

  const stops = h('div', { class: 'g-stops' });
  function rows() {
    stops.replaceChildren(...g.stops.map((s, i) => {
      const c = colorW({ get: () => s.color, set: x => { s.color = x; commit(); c.update(); } }, { stop: true });
      const pos = h('input', { class: 'num', spellcheck: 'false', title: 'Position (%); empty = spread evenly', value: Number.isFinite(parseFloat(s.pos)) ? parseFloat(s.pos) : '' });
      pos.onchange = () => { s.pos = pos.value.trim() === '' ? '' : `${+pos.value || 0}%`; commit(); };
      const x = h('button', { class: 'obj-p', title: 'Remove stop', disabled: g.stops.length <= 2, onclick: () => { g.stops.splice(i, 1); cur = Math.min(cur, g.stops.length - 1); commit(); rows(); } }, '×');
      c.update();
      const row = h('div', { class: 'g-stop' + (i === cur ? ' on' : '') }, c.el, pos, x);
      row.addEventListener('focusin', () => { if (cur !== i) { cur = i; for (const [j, r] of [...stops.children].entries()) r.classList.toggle('on', j === i); paintBar(); } });
      return row;
    }));
    paintBar();
  }
  rows(); head();
  const add = h('button', { onclick: () => { g.stops.push({ color: g.stops.at(-1).color, pos: '' }); cur = g.stops.length - 1; commit(); rows(); } }, '+ Stop');
  const solidB = h('button', { title: 'Back to a single colour (the first stop)', onclick: () => { b.set(solid(gradientCss(g))); p.close(); } }, 'Solid');
  const p = popup(h('div', { class: 'g-edit' }, h('div', { class: 'g-head' }, dirs, type, angle), h('div', { class: 'g-track' }, bar, handles), stops, h('div', { class: 'g-foot' }, add, solidB)), { anchor, cls: 'g-pop' });
  // the Inspector rebuilt (undo, redo): reopen on the same field, same stop (inspector.js)
  p.el.gpsbReopen = { key: anchor.closest('[data-k]')?.dataset.k, sel: JSON.stringify(S.S.selection), cur: () => cur };
  return {
    open: () => p.el.isConnected,
    // the value changed from outside (undo, redo, a token edit): show it, or close if it's no longer a gradient
    sync() {
      if (b.get() === gradientCss(g)) return;
      const n = read();
      if (!n) return p.close();
      Object.assign(g, n); cur = Math.min(cur, g.stops.length - 1); rows(); head();
    },
  };
}
// Reopen the gradient editor of the field under `root` keyed `key` (after the Inspector was rebuilt), on stop `cur`
export function reopenGradient(root, key, cur) {
  const f = root.querySelector(`[data-k="${CSS.escape(key)}"] .f-color.with-grad`);
  if (f?.gpsbGradient && isGradient(f.gpsbShown())) f.gpsbGradient(cur);
}
// the second stop a new gradient starts with: the colour, clearly darker (or lighter when it's already dark)
function secondStop(c) {
  const [rgb, a] = parseColor(c), n = [1, 3, 5].map(i => parseInt(rgb.slice(i, i + 2), 16));
  const dark = (0.2126 * n[0] + 0.7152 * n[1] + 0.0722 * n[2]) / 255 < 0.25;
  const out = n.map(x => Math.round(dark ? x + (255 - x) * 0.6 : x * 0.45));
  return outColor('#' + out.map(x => x.toString(16).padStart(2, '0')).join(''), a);
}

function vecW(sc, b, n) {
  const labels = sc.labels ?? ['X', 'Y', 'Z', 'W'];
  const parts = [...Array(n)].map((_, i) => {
    const sb = b.sub(i), lab = h('label', { class: 'v-lab', title: labels[i] }, labels[i].length > 1 ? labels[i][0] : labels[i]);
    scrub(lab, sb, sc);
    const ni = numInput(sb, sc);
    return { el: h('div', { class: 'v-cell' }, lab, ni.el), update: ni.update };
  });
  return { el: h('div', { class: 'f-vec' }, parts.map(p => p.el)), update: () => parts.forEach(p => p.update()) };
}

function hrefW(b) {
  const t = textW(b);
  const sel = h('select', { class: 'f-pages', title: 'Link to a page' });
  sel.onfocus = () => sel.replaceChildren(h('option', { value: '' }, 'Page…'), ...Object.keys(S.S.P?.pages ?? {}).map(p => h('option', { value: p }, p)));
  sel.onchange = () => { if (sel.value) b.set(sel.value); sel.value = ''; sel.blur(); };
  sel.onfocus();
  return { el: h('div', { class: 'f-href' }, t.el, sel), update: t.update };
}

// "Label | link" lines (NavigationMenu items) with a page picker that adds a line, or * for every page
function linksW(b) {
  const t = textW(b, true);
  const sel = h('select', { class: 'f-pages', title: 'Add a link to a page' });
  sel.onfocus = () => sel.replaceChildren(h('option', { value: '' }, 'Add page…'), h('option', { value: '*' }, 'Every page (*)'),
    ...Object.keys(S.S.P?.pages ?? {}).sort().map(p => h('option', { value: p }, p)));
  sel.onchange = () => {
    const v = sel.value, cur = String(b.get() ?? '').replace(/\n+$/, '');
    if (v) b.set((cur ? cur + '\n' : '') + (v === '*' ? '*' : `${v === 'index' ? 'Home' : nice(v.split('/').pop())} | ${v}`));
    sel.value = ''; sel.blur(); t.update();
  };
  sel.onfocus();
  return { el: h('div', { class: 'f-links' }, t.el, sel), update: t.update };
}

// Unity object field for assets
function assetW(kind, b) {
  const nm = h('span', { class: 'obj-n' }), th = h('span', { class: 'obj-i' });
  const pick = h('button', { class: 'obj-p', html: icon('target'), title: `Select ${KIND_LABEL[kind] ?? 'Asset'}` });
  const box = h('div', { class: 'obj', tabindex: 0 }, th, nm, pick);
  pick.onclick = e => { e.stopPropagation(); pickAsset(kind, b.get() ?? '', v => b.set(v), box); };
  box.onclick = () => { const v = b.get(); if (v) S.emit('asset-ping', kind === 'anim' ? `animations/${v}.anim.json` : `assets/${v}`); };
  box.onkeydown = e => {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); b.set(''); }
    else if (e.key === 'Enter') { e.stopPropagation(); pick.click(); }
  };
  acceptAsset(box, kind, v => b.set(v));
  let last;
  return {
    el: box,
    update() {
      const v = b.get() ?? '';
      if (v !== last) {
        last = v;
        const k = v ? (kind === 'any' ? assetKind(v) : kind) : kind;
        th.replaceChildren(thumb(k, v));
        nm.textContent = v ? v.split('/').pop() : `None (${KIND_LABEL[kind] ?? 'Asset'})`;
        box.title = v || '';
        box.classList.toggle('none', !v);
        box.classList.toggle('missing', !!v && !assetKind(v));
      }
      tint(box, b);
    },
  };
}

function nodeW(b, none = 'None (Node)') {
  const nm = h('span', { class: 'obj-n' });
  const pick = h('button', { class: 'obj-p', html: icon('target'), title: 'Select Node' });
  const box = h('div', { class: 'obj', tabindex: 0, title: 'Drop a node from the Hierarchy; double-click to select it' }, h('span', { class: 'obj-i', html: icon('node') }), nm, pick);
  pick.onclick = e => { e.stopPropagation(); pickNode(b.get(), v => b.set(v), box); };
  box.ondblclick = () => b.get() && S.node(b.get()) && S.select(b.get());
  box.onkeydown = e => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); b.set(''); } };
  accept(box, 'application/x-gpsb-node', v => b.set(v), v => v == null || !!S.node(v));
  return {
    el: box,
    update() {
      const id = b.get(), n = id && S.node(id);
      nm.textContent = n ? n.name : id ? `Missing (${id})` : none;
      box.classList.toggle('none', !n);
      box.classList.toggle('missing', !!id && !n);
      tint(box, b);
    },
  };
}
export function pickNode(current, onPick, anchor) {
  const items = [{ value: '', label: 'None' }];
  const go = (n, d) => { items.push({ value: n.id, label: n.name, indent: d, thumb: () => h('span', { class: 'th', html: icon('node') }) }); n.children?.forEach(c => go(c, d + 1)); };
  if (S.root()) go(S.root(), 0);
  return picker('Select Node', items, current, onPick, anchor);
}

// ---------- events (UnityEvent) ----------
const CALL_LABEL = { setActive: 'Node.SetActive', scrollTo: 'Node.ScrollTo', navigate: 'Node.Navigate', destroy: 'Node.Destroy', instantiate: 'Prefab.Instantiate' };
export function callGroups(tid) {
  const comps = S.node(tid)?.components ?? [], has = t => comps.some(c => c.type === t);
  const g = [['Node', ['setActive', 'scrollTo', 'navigate', 'destroy']], ['Prefab', ['instantiate']]];
  if (has('Animator')) g.push(['Animator', ['Animator.play', 'Animator.stop', 'Animator.pause']]);
  if (has('Video') || has('Audio')) g.push(['Media', ['Media.play', 'Media.pause', 'Media.toggle']]);
  for (const c of comps) { const m = Object.keys(S.def(c.type)?.methods ?? {}); if (m.length) g.push([c.type, m.map(x => `${c.type}.${x}`)]); } // Form.submit, Modal.open…
  for (const name of new Set(comps.filter(c => c.type.startsWith('behaviour:')).map(c => c.type.slice(10))))
    g.push([`${name} (Script)`, (S.S.behaviourMeta[name]?.methods ?? []).filter(m => !['start', 'update', 'lateUpdate'].includes(m) && !m.startsWith('_')).map(m => `behaviour:${name}.${m}`)]);
  return g;
}
const callLabel = c => CALL_LABEL[c] ?? c.replace(/^behaviour:/, '');

let dl;
function pagesList() {
  dl ??= document.body.appendChild(h('datalist', { id: 'gpsb-pages' }));
  dl.replaceChildren(...Object.keys(S.S.P?.pages ?? {}).map(p => h('option', { value: p })));
  return 'gpsb-pages';
}

function argW(call, tid, b) {
  if (call === 'setActive') return enumW({ options: ['toggle', 'true', 'false'] }, b);
  if (call === 'Animator.play') {
    const clips = S.node(tid)?.components.find(c => c.type === 'Animator')?.props?.clips ?? [];
    const sel = h('select', {}, h('option', { value: '' }, '(default clip)'), clips.map(c => h('option', { value: c }, c)));
    sel.onchange = () => b.set(sel.value);
    return { el: sel, update() { if (!focused(sel)) sel.value = b.get() ?? ''; } };
  }
  if (call === 'instantiate') { // the prefab whose copy goes into the target
    const sel = h('select', {}), fill = () => sel.replaceChildren(h('option', { value: '' }, '(pick a prefab)'), ...Object.keys(S.S.P?.prefabs ?? {}).sort().map(p => h('option', { value: p }, p)));
    sel.onchange = () => b.set(sel.value);
    return { el: sel, update() { if (!focused(sel)) { fill(); sel.value = b.get() ?? ''; } } };
  }
  if (call === 'navigate' || call.startsWith('behaviour:')) {
    const t = textW(b);
    t.el.placeholder = call === 'navigate' ? 'page, URL or #anchor' : 'argument (string)';
    if (call === 'navigate') t.el.setAttribute('list', pagesList());
    return t;
  }
  return null;
}

function eventW(sc, b, label) {
  const body = h('div', { class: 'ev-body' });
  const arr = () => structuredClone(b.get() ?? []);
  const put = (i, patch) => { const a = arr(); Object.assign(a[i], patch); b.set(a); };
  let sel = -1, n = -1, rows = [];
  const add = h('button', { class: 'mini', title: 'Add', onclick: () => { const a = arr(); a.push({ target: '', call: '', arg: '' }); sel = a.length - 1; b.set(a); } }, '+');
  const rem = h('button', { class: 'mini', title: 'Remove selected', onclick: () => { const a = arr(); if (!a.length) return; a.splice(sel >= 0 && sel < a.length ? sel : a.length - 1, 1); sel = -1; b.set(a); } }, '−');
  const el = h('div', { class: 'ev', title: sc.help ?? null }, h('div', { class: 'ev-head' }, `${label} ()`), body, h('div', { class: 'ev-foot' }, add, rem));
  const rowFor = i => {
    const entry = () => (b.get() ?? [])[i] ?? {};
    const tgt = nodeW({ id: b.id, get: () => entry().target ?? '', set: v => put(i, { target: v }), state: () => null }, 'Self');
    const call = h('select', { class: 'ev-call' });
    const argBox = h('div', { class: 'ev-arg' });
    call.onchange = () => put(i, { call: call.value, arg: call.value === 'setActive' ? 'toggle' : '' });
    const r = h('div', { class: 'ev-row' + (i === sel ? ' on' : ''), onpointerdown: () => { sel = i; [...body.children].forEach((x, j) => x.classList.toggle('on', j === i)); } }, tgt.el, call, argBox);
    let sig = '', arg = null;
    return {
      el: r,
      update() {
        const e = entry(), tid = e.target || b.id, groups = callGroups(tid);
        tgt.update();
        const s = JSON.stringify([tid, groups, e.call, S.node(tid)?.components.find(c => c.type === 'Animator')?.props?.clips]);
        if (s !== sig) {
          sig = s;
          const known = groups.some(([, cs]) => cs.includes(e.call));
          call.replaceChildren(h('option', { value: '' }, 'No Function'),
            ...(e.call && !known ? [h('option', { value: e.call }, `Missing: ${callLabel(e.call)}`)] : []),
            ...groups.map(([g, cs]) => h('optgroup', { label: g }, cs.map(c => h('option', { value: c }, callLabel(c))))));
          call.value = e.call ?? '';
          call.classList.toggle('missing', !!e.call && !known);
          arg = e.call ? argW(e.call, tid, { get: () => entry().arg ?? '', set: v => put(i, { arg: v }) }) : null;
          argBox.replaceChildren(arg?.el ?? '');
        }
        arg?.update();
      },
    };
  };
  return {
    el, full: true,
    update() {
      const a = b.get() ?? [];
      if (a.length !== n) {
        n = a.length; rows = a.map((_, i) => rowFor(i));
        body.replaceChildren(...(n ? rows.map(r => r.el) : [h('div', { class: 'ev-empty' }, 'List is Empty')]));
      }
      rows.forEach(r => r.update());
    },
  };
}

// ---------- reorderable list ----------
let listDrag = null;
function listW(sc, b, label) {
  const of = { type: sc.of ?? 'string' };
  const items = h('div', { class: 'ls-items' });
  const arr = () => structuredClone(b.get() ?? []);
  const count = h('input', { class: 'num ls-n', title: 'Size' });
  count.onchange = () => { const k = Math.max(0, Math.min(999, Math.round(+count.value) || 0)), a = arr(); while (a.length < k) a.push(a.length ? structuredClone(a.at(-1)) : dflt(of.type)); a.length = k; b.set(a); };
  count.onkeydown = e => { if (e.key === 'Enter') count.blur(); };
  const add = h('button', { class: 'mini', title: 'Add', onclick: () => { const a = arr(); a.push(dflt(of.type)); b.set(a); } }, '+');
  const rem = h('button', { class: 'mini', title: 'Remove last', onclick: () => { const a = arr(); a.pop(); b.set(a); } }, '−');
  const el = h('div', { class: 'ls', title: sc.help ?? null }, h('div', { class: 'ls-head' }, h('span', {}, label), count), items, h('div', { class: 'ev-foot' }, add, rem));
  if (of.type.startsWith('asset:')) acceptAsset(el, of.type.slice(6), v => { const a = arr(); a.push(v); b.set(a); });
  let n = -1, rows = [];
  const rowFor = i => {
    const f = field(of, b.sub(i), `Element ${i}`);
    const grip = h('span', { class: 'ls-grip', draggable: 'true', title: 'Drag to reorder' }, '≡');
    const x = h('button', { class: 'mini x', title: 'Remove', onclick: () => { const a = arr(); a.splice(i, 1); b.set(a); } }, '×');
    const r = h('div', { class: 'ls-row' }, grip, f.el, x);
    grip.ondragstart = e => { listDrag = { el, i }; e.dataTransfer.setData('application/x-gpsb-list', String(i)); e.dataTransfer.setDragImage(r, 8, 8); };
    grip.ondragend = () => (listDrag = null);
    r.ondragover = e => { if (listDrag?.el !== el) return; e.preventDefault(); e.stopPropagation(); r.classList.toggle('drop-above', e.offsetY < r.offsetHeight / 2); r.classList.toggle('drop-below', e.offsetY >= r.offsetHeight / 2); };
    r.ondragleave = () => r.classList.remove('drop-above', 'drop-below');
    r.ondrop = e => {
      if (listDrag?.el !== el) return;
      e.preventDefault(); e.stopPropagation();
      const below = r.classList.contains('drop-below');
      r.classList.remove('drop-above', 'drop-below');
      const a = arr(), from = listDrag.i;
      let to = i + (below ? 1 : 0);
      if (from < to) to--;
      if (from !== to) { a.splice(to, 0, a.splice(from, 1)[0]); b.set(a); }
    };
    return { el: r, update: f.update };
  };
  return {
    el, full: true,
    update() {
      const a = b.get() ?? [];
      if (a.length !== n) {
        n = a.length; rows = a.map((_, i) => rowFor(i));
        items.replaceChildren(...(n ? rows.map(r => r.el) : [h('div', { class: 'ev-empty' }, 'List is Empty')]));
      }
      if (!focused(count)) count.value = n;
      rows.forEach(r => r.update());
    },
  };
}

// ---------- field factory ----------
function widget(sc, b, label) {
  const t = sc.type ?? 'string';
  if (t === 'number' || t === 'int') {
    const n = numInput(b, sc);
    if (sc.min == null || sc.max == null) return n;
    const r = h('input', { type: 'range', min: sc.min, max: sc.max, step: sc.step ?? (t === 'int' ? 1 : 'any') });
    r.oninput = () => b.set(clampN(+r.value, sc));
    return { el: h('div', { class: 'f-slider' }, r, n.el), update() { n.update(); if (!focused(r)) r.value = b.get() ?? 0; tint(r, b); } };
  }
  if (t === 'string' && sc.asset) {
    const s = textW(b), kind = sc.asset;
    const pick = h('button', { class: 'obj-p', html: icon('target'), title: `Pick a ${kind} asset`, onclick: () => pickAsset(kind, b.get() ?? '', v => b.set(v), s.el) });
    acceptAsset(s.el, kind, v => b.set(v));
    const extra = kind === 'font' ? [tokenSelect('fonts', b)] : [];
    return { el: h('div', { class: 'f-href' }, s.el, ...extra, pick), update: s.update };
  }
  if (t === 'string' && sc.icon) { // a built-in icon name (Icon.icon)
    const s = textW(b), pick = h('button', { class: 'obj-p', html: icon('target'), title: 'Pick an icon', onclick: () => pickIcon(b.get() ?? '', v => b.set(v), s.el) });
    return { el: h('div', { class: 'f-href' }, s.el, pick), update: s.update };
  }
  if (t === 'string' && sc.tokens) { // a token name (Text.textStyle)
    const sel = h('select', {});
    const fill = () => sel.replaceChildren(h('option', { value: '' }, 'None'), ...Object.keys(tokensOf(sc.tokens)).map(n => h('option', { value: n }, n)));
    sel.onfocus = fill; sel.onchange = () => b.set(sel.value);
    return { el: sel, update() { if (!focused(sel)) { fill(); sel.value = b.get() ?? ''; } tint(sel, b); } };
  }
  if (t === 'string') return textW(b);
  if (t === 'text') return { ...(sc.rich ? richW(b) : sc.links ? linksW(b) : textW(b, true)), wide: true };
  if (t === 'code') return { ...textW(b, true, true), wide: true };
  if (t === 'bool') return boolW(b);
  if (t === 'color') return colorW(b, { paints: !!sc.gradient });
  if (t === 'enum') return enumW(sc, b);
  if (t === 'vec2') return vecW(sc, b, 2);
  if (t === 'vec4') return vecW(sc, b, 4);
  if (t === 'href') return hrefW(b);
  if (t === 'node') return nodeW(b);
  if (t === 'prefab') { // a prefab picker: the pages that use it carry that prefab (GPSB.instantiate)
    const sel = h('select', {}), fill = () => sel.replaceChildren(h('option', { value: '' }, 'None (Prefab)'), ...Object.keys(S.S.P?.prefabs ?? {}).sort().map(p => h('option', { value: p }, p)));
    sel.onchange = () => b.set(sel.value);
    return { el: sel, update() { if (!focused(sel)) { fill(); sel.value = b.get() ?? ''; } tint(sel, b); } };
  }
  if (t === 'event') return eventW(sc, b, label);
  if (t === 'list') return listW(sc, b, label);
  if (t.startsWith('asset:')) return assetW(t.slice(6), b);
  return textW(b);
}

export function field(sc, b, label = '') {
  const w = widget(sc, b, label);
  if (w.full) return w;
  const lab = h('label', { class: 'f-lab' }, label);
  if (sc.type === 'number' || sc.type === 'int') scrub(lab, b, sc);
  return { el: h('div', { class: 'f-row' + (w.wide ? ' wide' : ''), title: sc.help ?? null }, lab, w.el), update: w.update };
}

// ---------- code textarea keys (Tab indent, Shift+Tab outdent, Enter keeps indentation) ----------
export function insert(ta, text) {
  ta.focus();
  if (!document.execCommand('insertText', false, text)) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
}
export function codeKeys(e, ta) {
  const v = ta.value, a = ta.selectionStart, z = ta.selectionEnd;
  if (e.key === 'Tab') {
    e.preventDefault(); e.stopPropagation();
    if (!e.shiftKey && !v.slice(a, z).includes('\n')) return insert(ta, '  ');
    const s = v.lastIndexOf('\n', a - 1) + 1, block = v.slice(s, z);
    const nb = block.split('\n').map(l => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l)).join('\n');
    ta.setSelectionRange(s, z); insert(ta, nb); ta.setSelectionRange(s, s + nb.length);
  } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault(); e.stopPropagation();
    const s = v.lastIndexOf('\n', a - 1) + 1, ind = /^[ \t]*/.exec(v.slice(s))[0], open = /[{[(]$/.exec(v.slice(s, a).trimEnd())?.[0];
    // between a pair ({|}, [|], (|)): the closer goes to its own line at the opener's indent, the caret on the line between
    if (open && v.slice(z).trimStart().startsWith({ '{': '}', '[': ']', '(': ')' }[open]) && !v.slice(z, v.indexOf(v.slice(z).trimStart()[0], z)).includes('\n')) {
      const close = v.indexOf(v.slice(z).trimStart()[0], z);
      ta.setSelectionRange(a, close); insert(ta, '\n' + ind + '  ' + '\n' + ind);
      ta.setSelectionRange(a + ind.length + 3, a + ind.length + 3);
    } else insert(ta, '\n' + ind + (open ? '  ' : ''));
  }
}

// The editor's own prompt(): a small modal with one text box (the desktop app has no window.prompt).
// Resolves the text (trimmed) for OK / Enter, null for Cancel / Esc / a click outside.
export function askText(title, label, value = '', { ok = 'OK', placeholder = '' } = {}) {
  return new Promise(res => {
    const input = h('input', { class: 'ask-in', spellcheck: 'false', value, placeholder, 'aria-label': label });
    const okBtn = h('button', { class: 'btn primary ask-ok' }, ok), cancel = h('button', { class: 'btn ask-cancel' }, 'Cancel');
    const x = h('button', { class: 'prefs-x', title: 'Close (Esc)' }, '✕');
    const ov = h('div', { class: 'prefs-overlay ask' },
      h('div', { class: 'prefs-win pg-win', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('header', {}, h('b', {}, title), x),
        h('section', { class: 'prefs-body' }, h('label', { class: 'ask-msg' }, label), input, h('div', { class: 'pg-foot' }, cancel, okBtn))));
    const done = v => { removeEventListener('keydown', onKey, true); ov.remove(); res(v); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); done(null); } else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(input.value.trim()); } e.stopPropagation(); };
    addEventListener('keydown', onKey, true);
    okBtn.onclick = () => done(input.value.trim()); cancel.onclick = x.onclick = () => done(null);
    ov.onpointerdown = e => { if (e.target === ov) done(null); };
    document.body.append(ov);
    input.focus(); input.select();
  });
}

// The editor's own confirm(): a small modal. Resolves true for OK, false for Cancel / Esc / a click outside.
// msg: text (or a node). Enter confirms.
export function ask(title, msg, { ok = 'OK', danger = false } = {}) {
  return new Promise(res => {
    const okBtn = h('button', { class: 'btn primary ask-ok' + (danger ? ' danger' : '') }, ok), cancel = h('button', { class: 'btn ask-cancel' }, 'Cancel');
    const x = h('button', { class: 'prefs-x', title: 'Close (Esc)' }, '✕');
    const ov = h('div', { class: 'prefs-overlay ask' },
      h('div', { class: 'prefs-win pg-win', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('header', {}, h('b', {}, title), x),
        h('section', { class: 'prefs-body' }, typeof msg === 'string' ? h('p', { class: 'ask-msg' }, msg) : msg, h('div', { class: 'pg-foot' }, cancel, okBtn))));
    const done = v => { removeEventListener('keydown', onKey, true); ov.remove(); res(v); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); done(false); } else if (e.key === 'Enter') { e.preventDefault(); done(true); } e.stopPropagation(); };
    addEventListener('keydown', onKey, true);
    okBtn.onclick = () => done(true); cancel.onclick = x.onclick = () => done(false);
    ov.onpointerdown = e => { if (e.target === ov) done(false); };
    document.body.append(ov);
    okBtn.focus();
  });
}
