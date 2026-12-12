// Suggestions for the code editor (files.js): a popup at the caret while you type, or on Ctrl+Space.
// - JS / TS: words in the file, keywords, members after a dot. Members come from lib/engine.d.ts (this.rectTransform.,
//   Time., tween(…).ease(…).), the file itself (its methods and props: this., this.props.), and for anything else the
//   browser's own objects (Math., document., this.el. as an HTMLElement). Variables and fields are followed to what
//   they were set to (const t = this.rectTransform; t.) or to their type annotation (label: HTMLElement).
// - CSS (.css files, <style> blocks): property names and values the browser supports, var(--x) from the file.
// - Inside getComponent('…') / addComponent('…'): component types of this project.
import * as S from './state.js';
import { h, insert } from './fields.js';
import { JS_KW } from './highlight.js';
import { builtins } from '/lib/components.js';
import { Component } from '/lib/component.js';

// ---------- engine.d.ts -> { types: { Name: { ext, members, statics } }, globals } ----------
// A line-based reader for the shapes engine.d.ts uses (one member per line), not a TypeScript parser.
const ID = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)/;
// the type named right after the parentheses that open at i: "(a: number): Tween" -> Tween
function returnType(line, i) {
  for (let d = 0; i < line.length; i++) {
    if (line[i] === '(') d++;
    else if (line[i] === ')' && !--d) return /^\s*:\s*([A-Za-z_$][\w$]*)/.exec(line.slice(i + 1))?.[1] ?? null;
  }
  return null;
}
export function parseDts(src) {
  const types = {}, globals = {};
  let cur = null, depth = 0, doc = '', inDoc = false, m;
  for (const raw of src.split('\n')) {
    const t = raw.trim();
    if (inDoc || t.startsWith('/**')) { // doc comments, for the detail line
      if (!inDoc) doc = '';
      doc += ' ' + t.replace(/^\/\*\*|\*\/$|^\*/g, '').trim();
      inDoc = !t.includes('*/');
      continue;
    }
    const info = { doc: doc.trim(), detail: t.replace(/\s*[{;]\s*$/, '') };
    if (depth === 0) {
      cur = null;
      if ((m = /^(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(class|interface)\s+([\w$]+)(?:<[^{]*?>)?(?:\s+extends\s+([\w$]+))?/.exec(t))) {
        cur = types[m[2]] ??= { ext: m[3] ?? null, members: {}, statics: {} };
        if (m[1] === 'class') globals[m[2]] = { kind: 'class', type: m[2], statics: true, ...info };
      } else if ((m = /^(?:export\s+)?(?:declare\s+)?const\s+([\w$]+)\s*:\s*\{/.exec(t))) {
        cur = types[m[1]] = { ext: null, members: {}, statics: {} };
        globals[m[1]] = { kind: 'const', type: m[1], ...info };
      } else if ((m = /^(?:export\s+)?type\s+([\w$]+)(?:<[^=]*>)?\s*=\s*\{/.exec(t))) cur = types[m[1]] = { ext: null, members: {}, statics: {} };
      else if ((m = /^export\s+const\s+([\w$]+)\s*:\s*(?:typeof\s+([\w$]+)\.([\w$]+)|(.+?));?$/.exec(t))) globals[m[1]] = m[2] ? { kind: 'method', ref: [m[2], m[3]], ...info } : { kind: 'const', type: ID.exec(m[4])?.[1], ...info };
      else if ((m = /^export\s+function\s+([\w$]+)/.exec(t))) globals[m[1]] ??= { kind: 'method', type: returnType(t, t.indexOf('(')), ...info };
    } else if (depth === 1 && cur && (m = /^(static\s+)?(?:readonly\s+)?(?:(?:get|set)\s+(?=[\w$]+\s*\())?([A-Za-z_$][\w$]*)\??\s*(?:<[^(]*?>)?\s*([(:])/.exec(t)) && m[2] !== 'constructor') {
      const method = m[3] === '(', end = m.index + m[0].length;
      (m[1] ? cur.statics : cur.members)[m[2]] ??= { kind: method ? 'method' : 'prop', type: method ? returnType(t, end - 1) : ID.exec(t.slice(end))?.[1] ?? null, ...info };
    }
    depth += (t.match(/\{/g)?.length ?? 0) - (t.match(/\}/g)?.length ?? 0);
    doc = '';
  }
  for (const g of Object.values(globals)) if (g.ref) g.type = types[g.ref[0]]?.statics[g.ref[1]]?.type ?? null; // tween = typeof Tween.to
  return { types, globals };
}
let dts = { types: {}, globals: {} };
const dtsLoad = fetch('/lib/engine.d.ts').then(r => r.text()).then(t => { dts = parseDts(t); }).catch(() => {});

// ---------- what a scope offers ----------
// scope: { type, statics, own, only } (a d.ts or DOM type) | { obj } (a real object) | { names } (a fixed list)
// deprecated methods browsers still carry (String's HTML wrappers, substr; Date's two-digit years)
const OLD = new Map([[String.prototype, new Set('anchor big blink bold fixed fontcolor fontsize italics link small strike sub sup substr'.split(' '))],
  [Date.prototype, new Set(['getYear', 'setYear', 'toGMTString'])]]);
const protoNames = (o, out, lvl = 1) => { // names up the prototype chain; descriptors only, never getters
  for (let p = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p), lvl++)
    for (const n of Object.getOwnPropertyNames(p)) if (n !== 'constructor' && !/^_|^\d/.test(n) && !out.has(n) && !OLD.get(p)?.has(n)) out.set(n, { kind: typeof Object.getOwnPropertyDescriptor(p, n).value === 'function' ? 'method' : 'prop', lvl });
  return out;
};
function membersOf(sc) {
  if (sc.names) return new Map(sc.names.map(n => [n, { kind: 'prop' }]));
  const out = new Map([...sc.own ?? []].map(([n, m]) => [n, { ...m, lvl: 0 }]));
  if (sc.props?.length) out.set('props', { kind: 'prop', lvl: 0 });
  if (sc.obj != null) return protoNames(Object(sc.obj), out);
  for (let t = sc.type, lvl = 1; t && lvl < 10; lvl++) {
    const d = dts.types[t];
    if (!d) { if (!sc.statics && typeof window[t] === 'function' && window[t].prototype) protoNames(window[t].prototype, out, lvl); break; } // HTMLElement, …
    for (const [n, m] of Object.entries(sc.statics ? d.statics : d.members)) if (!out.has(n) && (!sc.only || sc.only.includes(n))) // Timeline<Self>: the receiver's type
      out.set(n, m.type === 'Self' ? { ...m, type: sc.type, detail: m.detail.replace(/\bSelf\b/g, sc.type), lvl } : { ...m, lvl });
    t = d.ext;
  }
  return out;
}
function step(sc, seg) {
  const call = seg.endsWith('()'), n = seg.replace('()', '');
  if (sc.props && n === 'props' && !call) return { names: sc.props };
  if (sc.own?.has(n)) return null; // the file's own members: type unknown
  if (sc.obj != null) {
    if (call) return PRIM_RET[typeof sc.obj]?.[n] != null ? { obj: PRIM_RET[typeof sc.obj][n] } : null; // never run code to find out; a few known results
    try { const v = sc.obj[n]; return v != null && ['object', 'function', 'number', 'string', 'boolean'].includes(typeof v) ? { obj: v } : null; } catch { return null; }
  }
  const m = membersOf(sc).get(n);
  if (!m?.type || (m.kind === 'method') !== call) return null;
  return typeScope(m.type === 'Self' ? sc.type : m.type); // Timeline<Self> methods return the tween itself
}

// ---------- the file ----------
const STRING_RE = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[\s\S])*`/g;
// keys of `export const props = {…}` / `static props = {…}` (behaviours, extensions), or a component's props JSON
function propKeys(text) {
  const json = /<script[^>]*\bprops\b[^>]*>([\s\S]*?)<\/script>/.exec(text)?.[1];
  if (json) try { return Object.keys(JSON.parse(json)); } catch { return []; }
  const at = /(?:export\s+const|static)\s+props\s*=\s*\{/.exec(text);
  if (!at) return [];
  const keys = [], re = new RegExp(STRING_RE.source + /|[{}]|([A-Za-z_$][\w$]*)\s*:/.source, 'g');
  re.lastIndex = at.index + at[0].length;
  for (let d = 1, m; d > 0 && (m = re.exec(text));) {
    if (m[0] === '{') d++; else if (m[0] === '}') d--; else if (m[1] && d === 1) keys.push(m[1]);
  }
  return keys;
}
// methods and fields of the file's class: `  name(…) {`, `  name = …`, `  declare name: …`
const ownMembers = text => new Map([...text.matchAll(/^[ \t]+(?:(?:static|async|get|set|declare|readonly)\s+|\*\s*)*([A-Za-z_$][\w$]*)\s*(\([^)\n]*\)\s*\{|=|:[^:\n]*;)/gm)]
  .filter(m => !JS_KW.has(m[1]) && !/^(if|for|while|switch|catch|function|return)$/.test(m[1])).map(m => [m[1], { kind: m[2].startsWith('(') ? 'method' : 'prop' }]));
// what `this` is in this file
function thisScope(text, path) {
  const ext = /\bclass\s+[\w$]*\s*extends\s+([\w$]+)/.exec(text)?.[1], own = ownMembers(text), props = propKeys(text);
  if (ext === 'Component') return { obj: Component.prototype, own, props };
  if (ext && dts.types[ext]) { // engine base classes: props are fields on this too (typed fields / extension hooks)
    for (const p of props) own.set(p, { kind: 'prop' });
    return { type: ext, own, props };
  }
  if (path.startsWith('behaviours/')) return { type: 'Behaviour', own, props, only: ['el', 'node', 'props', 'GPSB', 'find', 'apply', 'animator', 'setActive'] }; // a plain class: what the runtime injects
  return { own, props };
}
const GLOBALS = ['console', 'document', 'window', 'Math', 'JSON', 'Object', 'Array', 'Promise', 'Number', 'String', 'Date', 'Map', 'Set',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'fetch', 'structuredClone'];
// names the file declares itself (variables, functions, parameters); imports are left out so engine names still resolve
const DECL_RE = /\bfunction\s*\*?\s*([\w$]*)\s*\(([^()]*)\)|\b(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)|^[ \t]+(?!(?:if|for|while|switch|catch|return)\b)(?:async\s+)?[A-Za-z_$][\w$]*\s*\(([^()]*)\)\s*\{|\(([^()]*)\)\s*=>|([A-Za-z_$][\w$]*)\s*=>/gm;
const declared = text => new Set([...text.matchAll(DECL_RE)].flatMap(m => [m[1], m[3], m[6], ...[m[2], m[4], m[5]].flatMap(ps => ps?.split(',') ?? [])
  .map(p => /^\s*(?:\.\.\.)?([A-Za-z_$][\w$]*)/.exec(p)?.[1])]).filter(Boolean));
// a call chain at the start of s: "this.rectTransform", "tween(a, b).ease('x')", "new Vector2(1, 2)" -> ['Vector2()']
const ARGS = /\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/.source, NAME = /[A-Za-z_$][\w$]*/.source;
const CHAIN_RE = new RegExp(`^(?:await\\s+)?(new\\s+)?((?:${NAME}\\s*(?:${ARGS})?\\s*\\??\\.\\s*)*${NAME}\\s*(?:${ARGS})?)`);
const segsOf = chain => chain.replace(new RegExp(ARGS, 'g'), '()').split(/\??\./).map(s => s.replace(/\s+/g, '')).filter(Boolean);
const blank = text => text.replace(STRING_RE, m => m[0] + ' '.repeat(m.length - 2) + m.at(-1)); // same length, no code inside strings
const reEsc = n => n.replace(/\$/g, '\\$');
// what an expression is: "this.rectTransform", "x as Tween", "new Vector2()" (the rest of the statement must be the chain)
function exprScope(expr, text, path, at, seen) {
  const cast = /\bas\s+([A-Za-z_$][\w$]*)\s*[;,)]?\s*$/.exec(expr)?.[1];
  if (cast) return typeScope(cast);
  const lit = expr.trim().replace(/[;,]$/, '').trim();
  if (/^(['"`])[\s\S]*\1$/.test(lit)) return typeScope('string');
  if (/^[-+]?(\d|\.\d)[\d._eE+-]*$/.test(lit)) return typeScope('number');
  if (/^(true|false)$/.test(lit)) return typeScope('boolean');
  const m = CHAIN_RE.exec(expr.trim());
  if (!m || !/^\s*(?:[;,)]|$)/.test(expr.trim().slice(m[0].length))) return null; // a + b, a ? b : c, …
  const segs = segsOf(m[2]);
  if (m[1]) { if (segs.length > 1 || segs[0].endsWith('()')) segs[0] = segs[0].replace('()', '') + '()'; else segs[0] += '()'; } // new X -> X()
  return resolveChain(segs, text, path, at, seen);
}
// what number / string methods return: n.toFixed(2). is a string
const PRIM_RET = {
  number: Object.fromEntries('toFixed toPrecision toExponential toString toLocaleString'.split(' ').map(n => [n, ''])),
  string: { ...Object.fromEntries(('slice substring toUpperCase toLowerCase toLocaleUpperCase toLocaleLowerCase trim trimStart trimEnd padStart padEnd ' +
    'repeat replace replaceAll at charAt concat normalize toString').split(' ').map(n => [n, ''])), split: [], ...Object.fromEntries('includes startsWith endsWith'.split(' ').map(n => [n, false])),
    ...Object.fromEntries('indexOf lastIndexOf charCodeAt codePointAt search localeCompare'.split(' ').map(n => [n, 0])) },
  boolean: { toString: '' },
};
// number / string / boolean: their methods (toFixed, slice, includes…) from a value of that kind
const PRIM = { number: 0, string: '', boolean: false };
const typeScope = t => (t in PRIM ? { obj: PRIM[t] } : dts.types[t] || (typeof window[t] === 'function' && window[t].prototype) ? { type: t } : null);
// the type of a variable or parameter declared before `at`: `const t = this.rectTransform`, `let v: Vector2`,
// `(el: HTMLElement) =>`. The last declaration before the caret wins (no block scoping).
function varScope(n, text, path, at, seen) {
  if (seen.has(n) || seen.size > 8) return null;
  seen.add(n);
  const code = blank(text.slice(0, at)), e = reEsc(n);
  let best = null;
  for (const m of code.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${e}(?![\\w$])\\s*(?::\\s*([A-Za-z_$][\\w$]*))?\\s*(?:=\\s*([^;\\n]*))?`, 'gd'))) best = m;
  for (const m of code.matchAll(new RegExp(`[(,]\\s*${e}\\s*\\??\\s*:\\s*([A-Za-z_$][\\w$]*)`, 'gd'))) if (!best || m.index > best.index) best = m;
  return best && declScope(best, text, path, seen);
}
// m: a match with 1 = a type annotation, 2 = an initialiser (indices from the 'd' flag)
const declScope = (m, text, path, seen) => (m[1] ? typeScope(m[1]) : m[2] ? exprScope(text.slice(...m.indices[2]), text, path, m.index, seen) : null);
// the type of one of the class's own fields: `t: Tween;`, `label = this.find('Label');`, or `this.t = tween(…)` in a method
function fieldScope(n, text, path, seen) {
  const key = 'this.' + n;
  if (seen.has(key) || seen.size > 8) return null;
  seen.add(key);
  const code = blank(text), e = reEsc(n);
  const decl = new RegExp(`^[ \\t]+(?:(?:declare|readonly|private|protected|public)\\s+)*${e}\\s*\\??\\s*(?::\\s*([A-Za-z_$][\\w$]*))?\\s*(?:=\\s*([^;\\n]*))?;?[ \\t]*$`, 'md').exec(code);
  if (decl?.[1] || decl?.[2]) return declScope(decl, text, path, seen);
  const schema = new RegExp(`^[ \\t]+${e}\\s*:\\s*prop\\.([\\w$]+)\\(`, 'm').exec(code)?.[1]; // static props = { speed: prop.number(1) }
  const pt = schema && /PropSchema<([\w$]+)/.exec(dts.types.prop?.members[schema]?.detail ?? '')?.[1];
  if (pt) return typeScope(pt);
  const set = new RegExp(`\\bthis\\.${e}\\s*=(?!=)\\s*()([^;\\n]*)`, 'd').exec(code); // () keeps the initialiser at 2
  return set && declScope(set, text, path, seen);
}
// at: where the chain is (variables declared before it count); seen: names being resolved (a = b; b = a)
function resolveChain(segs, text, path, at = text.length, seen = new Set()) {
  const [first, ...rest] = segs, n = first.replace('()', ''), call = first.endsWith('()');
  let sc;
  if (n !== 'this' && declared(text).has(n)) sc = call ? null : varScope(n, text, path, at, seen); // `const parent = …; parent.` is not window.parent
  else if (n === 'this' && !call) sc = thisScope(text, path);
  else if (n === 'GPSB' && !call) sc = { type: 'Gpsb' };
  else if (dts.globals[n]) { const g = dts.globals[n]; sc = g.kind === 'class' ? { type: n, statics: !call } : g.type && (g.kind === 'method') === call ? { type: g.type } : null; } // Vector2. statics, new Vector2(). an instance
  else if (!call && ['object', 'function'].includes(typeof window[n]) && window[n]) sc = { obj: window[n] };
  for (const [i, s] of rest.entries()) {
    if (!sc) break;
    const field = n === 'this' && i === 0 && !s.endsWith('()'), own = field && sc.own?.get(s); // this.x: a field of the file's class?
    sc = own?.kind === 'prop' ? fieldScope(s, text, path, seen) : step(sc, s) ?? (field && !own ? fieldScope(s, text, path, seen) : null);
  }
  return sc;
}

// ---------- CSS ----------
let cssProps;
const cssProperties = () => (cssProps ??= [...new Set([...Object.getOwnPropertyNames(CSSStyleDeclaration.prototype), ...Object.keys(document.body.style)]
  .map(k => k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())).filter(k => /^[a-z][a-z-]*$/.test(k) && CSS.supports(k, 'inherit')))].sort());
const CSS_VALUES = ('auto none inherit initial unset block inline inline-block flex inline-flex grid inline-grid contents absolute relative fixed sticky ' +
  'static center start end flex-start flex-end space-between space-around space-evenly stretch baseline row column row-reverse column-reverse ' +
  'wrap nowrap bold normal italic underline uppercase lowercase capitalize hidden visible scroll clip pointer default solid dashed dotted ' +
  'transparent currentColor cover contain repeat no-repeat left right top bottom both ease ease-in ease-out ease-in-out linear infinite ' +
  'alternate forwards backwards break-word pre pre-wrap ellipsis border-box content-box').split(' ');
// css: the stylesheet text up to the caret
function cssCandidates(css, all) {
  const vars = [...new Set(all.match(/--[\w-]+/g) ?? [])];
  const cut = Math.max(css.lastIndexOf('{'), css.lastIndexOf(';'), css.lastIndexOf('}')), seg = css.slice(cut + 1);
  if (css[cut] === '}' || cut < 0) return null; // a selector
  // inside @media / @supports: selectors, not declarations
  let d = 0, open = -1;
  for (let i = css.length - 1; i >= 0 && open < 0; i--) if (css[i] === '}') d++; else if (css[i] === '{' && !d--) open = i;
  if (open < 0) return null;
  const prelude = css.slice(Math.max(css.lastIndexOf('}', open - 1), css.lastIndexOf(';', open - 1), css.lastIndexOf('{', open - 1)) + 1, open).trim();
  if (/^@(media|supports|container|layer)/.test(prelude) && !seg.includes(':')) return null;
  const colon = seg.indexOf(':');
  if (colon < 0) return [...cssProperties(), ...vars].map(n => [n, { kind: 'prop' }]);
  const prop = seg.slice(0, colon).trim();
  return [...CSS_VALUES.filter(v => prop.startsWith('--') || CSS.supports(prop, v)), ...vars.map(v => `var(${v})`)].map(n => [n, { kind: 'value' }]);
}

// ---------- context at the caret ----------
// -> { start, prefix, items: [[name, info]], member } or null (no suggestions here); member: may open before a letter is typed
export function context(ta, path, force) {
  const text = ta.value, caret = ta.selectionStart;
  let lang = /\.css$/i.test(path) ? 'css' : /\.(m?[jt]s)$/i.test(path) ? 'js' : /\.html?$/i.test(path) ? 'html' : 'text';
  let blockStart = 0;
  if (lang === 'html') { // which block of a component the caret is in
    const before = text.slice(0, caret), tags = [...before.matchAll(/<(\/?)(script|style)\b([^>]*)>/gi)], last = tags.at(-1);
    if (last && !last[1]) { lang = last[2].toLowerCase() === 'style' ? 'css' : /json/.test(last[3]) ? 'text' : 'js'; blockStart = last.index + last[0].length; } else lang = 'text';
  }
  const prefix = (lang === 'css' ? /[\w-]*$/ : /[\w$]*$/).exec(text.slice(Math.max(0, caret - 100), caret))[0], start = caret - prefix.length;
  const rest = text.slice(0, start) + text.slice(caret); // the file without the word being typed
  const words = () => [...new Set(rest.match(lang === 'css' ? /-?[A-Za-z_][\w-]{1,}/g : /[A-Za-z_$][\w$]{1,}/g) ?? [])].map(n => [n, { kind: 'word' }]);
  if (lang === 'css') {
    const items = cssCandidates(text.slice(blockStart, start), text);
    return { start, prefix, items: items ?? words(), member: !!items };
  }
  if (lang !== 'js') return force ? { start, prefix, items: words() } : null;
  const line = text.slice(text.lastIndexOf('\n', caret - 1) + 1, caret), bare = line.replace(STRING_RE, '0'); // closed strings out: a quote left is an open one
  if (/['"`]/.test(bare)) { // in a string: component types for getComponent('…'), else nothing
    const p = /\b(?:get|add)Components?\(\s*['"`]([\w:$-]*)$/.exec(bare)?.[1];
    if (p == null) return null;
    const P = S.S.P, names = [...Object.keys(builtins), ...Object.keys(P?.components ?? {}).map(n => 'component:' + n), ...Object.keys(P?.behaviours ?? {}).map(n => 'behaviour:' + n)];
    return { start: caret - p.length, prefix: p, items: names.map(n => [n, { kind: 'value' }]), member: true };
  }
  const code = text.slice(0, start).replace(STRING_RE, '0');
  if (bare.includes('//') || code.lastIndexOf('/*') > code.lastIndexOf('*/')) return null; // a comment
  const dot = /((?:[A-Za-z_$][\w$]*(?:\((?:[^()]|\([^()]*\))*\))?\s*\??\.)+)$/.exec(text.slice(Math.max(0, start - 300), start));
  if (dot) { // a member: resolve what is before the dot
    const segs = dot[1].replace(/\((?:[^()]|\([^()]*\))*\)/g, '()').split(/\??\./).map(s => s.trim()).filter(Boolean);
    const sc = resolveChain(segs, text, path, start);
    if (sc) return { start, prefix, items: [...membersOf(sc)], member: true };
    const seen = new Set(); // unknown: names used after a dot in this file
    for (const m of rest.matchAll(/\.([A-Za-z_$][\w$]*)/g)) seen.add(m[1]);
    return { start, prefix, items: [...seen].map(n => [n, { kind: 'word' }]), member: true };
  }
  if (/\.\s*$/.test(text.slice(Math.max(0, start - 2), start))) return null; // 1.5, a ) or ] before the dot
  return { start, prefix, items: [...words(), ...[...JS_KW].map(n => [n, { kind: 'kw' }]), ...GLOBALS.map(n => [n, { kind: 'word' }])] };
}

// prefix matches first (case-sensitive ones before the rest), then the letters in order anywhere
function rank(name, p) {
  if (!p) return 0;
  const l = name.toLowerCase(), q = p.toLowerCase();
  if (l.startsWith(q)) return name.startsWith(p) ? 0 : 1;
  let i = 0;
  for (const c of l) if (c === q[i]) i++;
  return i === q.length ? 2 : -1;
}

// ---------- popup ----------
const BADGE = { method: 'ƒ', prop: '●', kw: 'k', word: 'abc', value: '◇' };
export function attachCompletion(ta, path, host) {
  let charW = 0; // measured when first shown (the UI font size can change between editors)
  const list = h('div', { class: 'cm-pop-list', role: 'listbox', id: 'cm-pop-list' }), detail = h('div', { class: 'cm-pop-detail' });
  ta.setAttribute('aria-autocomplete', 'list'); ta.setAttribute('aria-controls', 'cm-pop-list');
  const pop = h('div', { class: 'cm-pop', hidden: true }, list, detail);
  host.append(pop);
  let items = [], sel = 0, at = 0, suppress = false, moved = false, prefix = '';
  const isOpen = () => !pop.hidden;
  const close = () => { pop.hidden = true; items = []; ta.removeAttribute('aria-activedescendant'); };

  function show() {
    list.replaceChildren(...items.map(([n, info], i) => h('div', { class: 'cm-it' + (i === sel ? ' on' : ''), 'data-i': i, role: 'option', id: 'cm-opt-' + i, 'aria-selected': String(i === sel) },
      h('i', { class: 'cm-k cm-k-' + info.kind }, BADGE[info.kind] ?? ''), h('span', {}, n), info.type ? h('em', {}, info.type) : null)));
    const info = items[sel]?.[1];
    detail.textContent = '';
    if (info?.detail) detail.append(h('code', {}, info.detail));
    if (info?.doc) detail.append(h('div', {}, info.doc));
    detail.hidden = !info?.detail && !info?.doc;
    list.children[sel]?.scrollIntoView({ block: 'nearest' });
    ta.setAttribute('aria-activedescendant', 'cm-opt-' + sel);
  }
  function place() {
    const cs = getComputedStyle(ta), r = ta.getBoundingClientRect(), lh = parseFloat(cs.lineHeight);
    if (!charW) { const c = document.createElement('canvas').getContext('2d'); c.font = cs.font; charW = c.measureText('0'.repeat(100)).width / 100; }
    const lines = ta.value.slice(0, at).split('\n'), col = [...lines.at(-1)].reduce((c, ch) => (ch === '\t' ? c + 2 - (c % 2) : c + 1), 0);
    const x = r.left + parseFloat(cs.paddingLeft) + col * charW - ta.scrollLeft, y = r.top + parseFloat(cs.paddingTop) + lines.length * lh - ta.scrollTop;
    pop.style.left = Math.max(4, Math.min(x, innerWidth - pop.offsetWidth - 4)) + 'px';
    pop.style.top = (y + pop.offsetHeight > innerHeight - 4 ? y - lh - pop.offsetHeight : y) + 'px';
  }
  async function update(force) {
    if (force) await dtsLoad;
    const c = context(ta, path, force);
    if (!c || (!force && !c.member && !c.prefix)) return close(); // words open once a letter is typed
    const p = c.prefix, seen = new Set();
    items = c.items.map(([n, info]) => [n, info, rank(n, p)]).filter(([n, , r]) => r >= 0 && !seen.has(n) && seen.add(n))
      .sort((a, b) => a[2] - b[2] || (a[1].kind === 'word') - (b[1].kind === 'word') || (a[1].lvl ?? 0) - (b[1].lvl ?? 0) || a[0].localeCompare(b[0])).slice(0, 60);
    if (!items.length || (items.length === 1 && items[0][0] === p)) return close();
    at = c.start; sel = 0; moved = false; prefix = p;
    pop.hidden = false;
    show(); place();
  }
  function accept(i = sel) {
    const it = items[i];
    if (!it) return;
    close();
    suppress = true;
    ta.setSelectionRange(at, ta.selectionStart);
    insert(ta, it[0]); // execCommand: one undo step
    suppress = false;
  }
  list.addEventListener('pointerdown', e => { e.preventDefault(); const r = e.target.closest('.cm-it'); if (r) accept(+r.dataset.i); }); // keeps the textarea focused
  ta.addEventListener('blur', close);
  ta.addEventListener('pointerdown', close);
  ta.addEventListener('scroll', () => isOpen() && place());

  return {
    close,
    // from the textarea's input handler
    input(e) {
      if (suppress || e.isComposing) return;
      const d = e.data ?? '';
      if (e.inputType === 'insertText' && (/[\w$.:-]$/.test(d) || (d === ' ' && /:\s$/.test(ta.value.slice(0, ta.selectionStart))))) update(false); // "color: " too
      else if (e.inputType?.startsWith('delete') && isOpen()) update(false);
      else close();
    },
    // from the modal's keydown handler, before anything else: true = handled
    keydown(e) {
      if ((e.ctrlKey || e.metaKey) && e.code === 'Space') { e.preventDefault(); update(true); return true; }
      if (!isOpen()) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; moved = true; show(); }
      // Enter takes a suggestion you picked, or a prefix match that adds something; else it's a new line ("display: flex⏎")
      else if (e.key === 'Enter' && !moved && (items[sel][2] > 1 || items[sel][0] === prefix)) { close(); return false; }
      else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.ctrlKey && !e.altKey) accept();
      else if (e.key === 'Escape') close();
      else { if (/^(Arrow(Left|Right)|Home|End|Page(Up|Down))$/.test(e.key)) close(); return false; }
      e.preventDefault();
      return true;
    },
  };
}
