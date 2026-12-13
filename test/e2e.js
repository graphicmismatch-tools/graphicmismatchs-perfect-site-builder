// End-to-end: build example/, serve it, drive headless Chrome over CDP; then the editor.
//   node test/e2e.js        exit 0 only if every assertion passes
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pm from '../pm.js';
import { startRegistry, PACKAGES } from './registry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.tmp/e2e-dist'), SITE_PORT = 4208, EDITOR_PORT = 4209;
const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'example/assets/data/site.json'), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png',
  jpg: 'image/jpeg', mp4: 'video/mp4', mp3: 'audio/mpeg', ttf: 'font/ttf' };

let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && info ? `  (${info})` : ''}`); };

const cleanups = [];
async function main() {
  // ---- build + static server ----
  const b = spawnSync(process.execPath, ['cli.js', 'build', 'example', '--out', DIST], { cwd: ROOT, encoding: 'utf8' });
  check('build succeeds', b.status === 0, (b.stderr || b.stdout).trim());
  const server = http.createServer((req, res) => {
    const f = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!f.startsWith(DIST + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f).slice(1)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(SITE_PORT, '127.0.0.1', r));
  cleanups.push(() => server.close());

  const page = await chrome();
  const id = name => page.eval(`GPSB.find(${JSON.stringify(name)})?.id`);
  const style = (name, prop) => page.eval(`getComputedStyle(GPSB.el(GPSB.find(${JSON.stringify(name)}).id))[${JSON.stringify(prop)}]`);

  // ---- built site: index ----
  await page.open(`http://127.0.0.1:${SITE_PORT}/index.html`);
  const ready = await page.until(`window.GPSB?.behaviour && GPSB.behaviour(GPSB.find('Ring')?.id, 'Spin')`);
  check('index: runtime + behaviours boot', !!ready);
  check('index: Repeat renders one Card per site.json feature', await page.eval(`GPSB.els(GPSB.find('Feature Card').id).length`) === site.features.length);
  check('index: Repeat clones get their own node data (GPSB.nodeFor)', await page.eval(`(() => { const els = GPSB.els(GPSB.find('Feature Card').id); return new Set(els.map(e => JSON.stringify(GPSB.nodeFor(e).components.map(c => c.props)))).size === els.length && GPSB.nodeFor(els[0]) === GPSB.nodeFor(els[0]); })()`));
  check('index: Repeat renders one Post per site.json post', await page.eval(`GPSB.els(GPSB.find('Post').id).length`) === site.posts.length);
  check('index: {{data/site.json:...}} binding resolved', (await page.eval(`GPSB.el(GPSB.find('Eyebrow').id).textContent`)) === site.hero.eyebrow);
  const card = await page.eval(`(() => { const c = document.querySelector('gpsb-card'); return c?.shadowRoot ? { h3: c.shadowRoot.querySelector('h3')?.textContent, img: c.shadowRoot.querySelector('img')?.getAttribute('src') } : null; })()`);
  check('index: custom element has a populated shadowRoot', card?.h3 === site.features[0].title && card?.img?.split('?')[0].endsWith(site.features[0].icon) && /\?v=[0-9a-f]{10}$/.test(card?.img ?? ''), JSON.stringify(card));

  const ring1 = await style('Ring', 'transform'), orb1 = await style('Orbiter', 'transform');
  await sleep(700);
  const ring2 = await style('Ring', 'transform'), orb2 = await style('Orbiter', 'transform');
  check('index: behaviour (Spin) changes the Ring over time', ring1 !== ring2 && ring2 !== 'none', `${ring1} -> ${ring2}`);
  check('index: Animator (Orbit clip) changes computed style over time', orb1 !== orb2, `${orb1} -> ${orb2}`);
  const sprites = new Set();
  for (let i = 0; i < 6; i++) { sprites.add(await style('Chomper', 'backgroundImage')); await sleep(70); }
  check('index: sprite swap animation changes Image.sprite', sprites.size > 1, `${sprites.size} distinct`);

  const typed = await page.eval(`(() => { const e = GPSB.el(GPSB.find('Subtitle').id); return e.querySelector('.caret') ? e.textContent : null; })()`);
  check('index: Typewriter (started by a clip event) typed the subtitle', typed?.startsWith(site.hero.subtitle.slice(0, 20)), typed);

  const speed0 = await page.eval(`GPSB.behaviour(GPSB.find('Ring').id, 'Spin').props.speed`);
  await page.eval(`GPSB.el(GPSB.find('Spin Button').id).click()`);
  check('index: Button.onClick calls a behaviour method', await page.eval(`GPSB.behaviour(GPSB.find('Ring').id, 'Spin').props.speed`) === speed0 * 2);
  const panelId = await id('Inspector Panel');
  const shown0 = await page.eval(`getComputedStyle(GPSB.el('${panelId}')).display`);
  await page.eval(`GPSB.el(GPSB.find('Panel Button').id).click()`);
  await sleep(100);
  const shown1 = await page.eval(`getComputedStyle(GPSB.el('${panelId}')).display`);
  check('index: Button.onClick setActive toggles a panel', shown0 === 'none' && shown1 !== 'none', `${shown0} -> ${shown1}`);
  const c = await page.eval(`(() => { const c = document.querySelector('gpsb-counter'); c.shadowRoot.querySelector('.inc').click(); c.shadowRoot.querySelector('.inc').click(); return c.shadowRoot.querySelector('.value').textContent; })()`);
  check('index: Counter component script is interactive', c === '2', c);
  const unit = await page.eval(`(async () => {
    const { define } = await import('./gpsb/component.js');
    const host = document.createElement('div');
    document.body.append(host);
    // parsed before define -> upgrade path
    host.innerHTML = '<gpsb-e2e-t n="4" on items="[1,2]" label="a&lt;b" html="&lt;i&gt;x&lt;/i&gt;"></gpsb-e2e-t>';
    const changes = [];
    define('gpsb-e2e-t', { template: '<p title="{{label}}">{{label}} {{n}} {{items.1}}</p><div>{{{html}}}</div>', style: 'p{color:red}',
      props: { n: { type: 'int', default: 1 }, on: { type: 'bool', default: false }, off: { type: 'bool', default: true }, items: { type: 'list', default: [] },
        label: { type: 'string', default: '' }, html: { type: 'text', default: '' }, bad: { type: 'vec2', default: [0, 0] } } },
      class extends (await import('./gpsb/component.js')).Component { propChanged(k, v) { changes.push(k + '=' + v); } });
    const el = host.firstChild, p = () => el.shadowRoot.querySelector('p');
    const a = { props: { ...el.props }, text: p().textContent, title: p().title, raw: el.shadowRoot.querySelector('i')?.textContent, style: el.shadowRoot.querySelector('style').textContent };
    el.setAttribute('n', '7'); el.setAttribute('bad', '{oops');
    await Promise.resolve();
    // created after define
    const el2 = document.createElement('gpsb-e2e-t'); el2.setAttribute('off', 'false'); host.append(el2);
    const r = { ...a, after: p().textContent, bad: el.props.bad, changes, off: el2.props.off, def: el2.shadowRoot.querySelector('p').textContent };
    host.remove();
    return r;
  })()`);
  check('component.js: typed props from attributes', JSON.stringify(unit.props) === JSON.stringify({ n: 4, on: true, off: true, items: [1, 2], label: 'a<b', html: '<i>x</i>', bad: [0, 0] }), JSON.stringify(unit.props));
  check('component.js: {{x}} escaped in text + attributes, {{{x}}} raw, :host default', unit.text === 'a<b 4 2' && unit.title === 'a<b' && unit.raw === 'x' && unit.style.startsWith(':host{display:block}'), JSON.stringify(unit));
  check('component.js: re-render on attribute change, bad JSON -> default', unit.after === 'a<b 7 2' && JSON.stringify(unit.bad) === '[0,0]' && unit.changes.includes('n=7'), JSON.stringify(unit));
  check('component.js: element created after define', unit.off === false && unit.def === ' 1 ', JSON.stringify(unit));
  check('index: zero console errors / exceptions', page.errors.length === 0, page.errors.join(' | '));

  // ---- built site: about ----
  await page.open(`http://127.0.0.1:${SITE_PORT}/about.html`);
  await page.until(`window.GPSB?.behaviour`);
  await sleep(500);
  check('about: Card child node projected into its <slot>', await page.eval(`document.querySelector('gpsb-card').shadowRoot.querySelector('slot').assignedElements().length`) === 1);
  const bp = () => page.eval(`(() => { const q = n => GPSB.el(GPSB.find(n).id); return { brand: q('Brand').textContent.trim(), title: getComputedStyle(q('About Title')).fontSize, about: getComputedStyle(q('Nav About')).display, active: GPSB.breakpoints().join() }; })()`);
  const desk = await bp();
  await page.resize(390, 844); await sleep(400);
  const phone = await bp();
  await page.resize(1440, 900); await sleep(400);
  const back = await bp();
  check('about: Phone breakpoint overrides (CSS size, text, active) apply at 390px', phone.title === '34px' && phone.brand === 'perfect site builder' && phone.about === 'none' && phone.active === 'Tablet,Phone', JSON.stringify(phone));
  check('about: base values at desktop, restored after resizing back', desk.title === '52px' && desk.about !== 'none' && JSON.stringify(back) === JSON.stringify(desk), JSON.stringify({ desk, back }));
  check('about: zero console errors / exceptions', page.errors.length === 0, page.errors.join(' | '));

  // ---- editor ----
  const cfg = path.join(ROOT, '.tmp', 'e2e-config'); // keep the user's real project list / prefs untouched
  fs.rmSync(cfg, { recursive: true, force: true });
  const ed = spawn(process.execPath, ['cli.js', 'serve', 'example', '--port', String(EDITOR_PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg, GPSB_EDITOR: `"${process.execPath}" -e require('fs').writeFileSync(process.env.E2E_EXT,process.argv.at(-1))`, E2E_EXT: path.join(cfg, 'external.txt') } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor server exited ${c}`))); });
  await page.open(`http://127.0.0.1:${EDITOR_PORT}/`);
  check('hub: lists the opened example project', !!await page.until(`document.body.innerText.includes('${path.join(ROOT, 'example').replace(/\\/g, '\\\\')}')`, 5000));
  await page.open(`http://127.0.0.1:${EDITOR_PORT}/editor/`);
  // a long page opens with its sections folded; selecting a nested object unfolds the way to it
  const names = ['Canvas', 'Nav', 'Hero', 'Stats', 'Features', 'Gallery', 'Components', 'Footer'];
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('Footer')`, 5000);
  const tree = await page.eval(`document.querySelector('[data-panel=hierarchy]')?.innerText ?? ''`);
  const missing = names.filter(n => !tree.includes(n));
  check('editor: Hierarchy lists the example page and its sections, folded', !missing.length && !tree.includes('Orbiter'), missing.length ? `missing ${missing.join(', ')}` : tree);
  const shown = await page.eval(`import('/editor/state.js').then(async S => { let o; for (const [n] of S.walk(S.root())) if (n.name === 'Orbiter') o = n; S.select(o.id); await new Promise(r => setTimeout(r, 200)); const t = document.querySelector('[data-panel=hierarchy]').innerText; S.select([]); return t.includes('Orbiter') && t.includes('Ring'); })`);
  check('editor: selecting a nested object unfolds the Hierarchy to it', shown === true);
  await sleep(1000);
  check('editor: zero console errors / exceptions', page.errors.length === 0, page.errors.join(' | '));
  // code editor: the mouse places the caret (an on* handler returning false used to cancel every mousedown), highlighting
  await page.eval(`import('/editor/files.js').then(f => f.openCode('behaviours/Spin.js', true)).then(() => 1)`);
  const ta = await page.eval(`(() => { const r = document.querySelector('.cm-ta').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: ta.x + 60, y: ta.y + 40, button: 'left', clickCount: 1 });
  check('editor: code editor: a click places the caret', await page.eval(`document.querySelector('.cm-ta').selectionStart`) > 0);
  check('editor: code editor: JS is highlighted', await page.eval(`['c-kw', 'c-str', 'c-com'].every(c => document.querySelector('.cm-hl .' + c))`));
  await page.eval(`[...document.querySelectorAll('.cm-head .btn')].find(b => b.textContent === 'Open Externally').click(), 1`);
  const extOut = path.join(cfg, 'external.txt');
  for (let i = 0; i < 30 && !fs.existsSync(extOut); i++) await sleep(100);
  check('editor: Open Externally runs $GPSB_EDITOR with the file', fs.existsSync(extOut) && fs.readFileSync(extOut, 'utf8') === path.join(ROOT, 'example/behaviours/Spin.js'));
  // suggestions: engine.d.ts read into types, then typing "this." in a plain JS behaviour
  const dts = await page.eval(`import('/editor/complete.js').then(async m => { const d = m.parseDts(await fetch('/lib/engine.d.ts').then(r => r.text()));
    return [d.types.Behaviour.members.rectTransform?.type, d.types.RectTransform.members.anchoredPosition?.type, d.types.Tween.ext, d.globals.Time?.type, !!d.types.Vector2.statics.up && !d.types.Vector2.members.up, d.globals.tween?.type].join(); })`);
  check('editor: suggestions: engine.d.ts types (members, return types, extends, statics)', dts === 'RectTransform,Vector2,Timeline,TimeState,true,Tween', dts);
  await page.eval(`(() => { const t = document.querySelector('.cm-ta'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return 1; })()`);
  for (const ch of '\nthis.') await page.send('Input.dispatchKeyEvent', { type: 'char', text: ch });
  const injected = await page.until(`(() => { const p = document.querySelector('.cm-pop'); return p && !p.hidden && [...p.querySelectorAll('.cm-it span')].map(s => s.textContent).join(); })()`, 3000);
  for (const ch of 'pr') await page.send('Input.dispatchKeyEvent', { type: 'char', text: ch });
  const sug = await page.until(`(() => { const p = document.querySelector('.cm-pop'); return p && !p.hidden && [...p.querySelectorAll('.cm-it span')].map(s => s.textContent).join(); })()`, 3000);
  check('editor: suggestions: this. in a JS behaviour offers what the runtime injects', /^props(,|$)/.test(sug) && /\bsetActive\b/.test(injected) && !/rectTransform/.test(injected), `${injected} / ${sug}`);
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await page.send('Input.dispatchKeyEvent', { type: 'char', text: '.' });
  const after = await page.until(`(() => { const p = document.querySelector('.cm-pop'); return !p.hidden && document.querySelector('.cm-ta').value.split('\\n').at(-1) + '|' + [...p.querySelectorAll('.cm-it span')].map(s => s.textContent).join(); })()`, 3000);
  check('editor: suggestions: Enter accepts; this.props. lists the props', after === 'this.props.|speed', after);
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check('editor: suggestions: Esc closes the popup, not the editor', await page.eval(`document.querySelector('.cm-pop').hidden && !!document.querySelector('.cm-wrap')`));
  // variables' and fields' types are followed: what each one was set to, or its type annotation
  const follow = await page.eval(`import('/editor/complete.js').then(m => {
    const head = "import { Behaviour, tween, prop } from 'gpsb';\\nexport default class Mover extends Behaviour {\\n  static props = {\\n    speed: prop.number(1),\\n  };\\n  declare count: number;\\n  label: HTMLElement;\\n  t = this.rectTransform;\\n  start() {\\n    this.tw = tween(this, 'x', 1).ease('out');\\n";
    const ctxAt = (body, file = 'behaviours/Mover.ts') => { const value = head + body; return m.context({ value, selectionStart: value.length }, file, true); };
    const at = (...a) => ctxAt(...a).items.map(([n, i]) => n + (i.kind === 'word' ? '~' : ''));
    const prim = (body, ...ns) => { const it = at(body); return has(it, ...ns) && !it.some(n => n.endsWith('~')); }; // a known type: no file words
    const has = (items, ...ns) => ns.every(n => items.includes(n));
    return [
      has(at('    const r = this.rectTransform;\\n    r.'), 'anchoredPosition', 'pivot'),
      has(at('    const r = this.rectTransform, p = 1;\\n    const v = r.anchoredPosition;\\n    v.'), 'add', 'x'),
      has(at('    let v: Vector2;\\n    v.'), 'add', 'x'),
      has(at('    const v = new Vector2(1, 2);\\n    v.'), 'add', 'x'),
      has(at('    const w = tween(this, "y", 2).ease("in");\\n    w.'), 'from', 'relative'),
      has(at('    this.t.'), 'anchoredPosition'),
      has(at('    this.tw.'), 'from', 'relative'),
      has(at('    this.label.'), 'querySelector', 'classList'),
      has(at('    [1].forEach((el: HTMLElement) => el.'), 'querySelector'),
      has(at('    const s = this.t + 1;\\n    s.'), 'ease~'), // not a chain: names used after a dot in the file
      has(at('    let a = b, b = a;\\n    a.'), 'ease~'), // a cycle ends
      prim("    const s = 'x';\\n    s.", 'slice', 'includes', 'length'),
      prim('    const k = 5;\\n    k.', 'toFixed'),
      prim('    const k = 5;\\n    k.toFixed(2).', 'padStart'), // what a number method returns
      !at("    const s = 'x';\\n    s.").some(n => ['anchor', 'bold', 'substr', 'fontcolor'].includes(n)), // deprecated ones left out
      prim('    this.count.', 'toFixed'),
      prim('    this.speed.', 'toFixed'), // a typed prop (prop.number)
      prim('    this.rectTransform.rotation.', 'toFixed'),
      ctxAt('    const w = tween(this, "y", 2);\\n    w.').items.find(([n]) => n === 'ease')?.[1].type === 'Tween', // not "Self"
    ].map(Number).join('');
  })`);
  check('editor: suggestions: follow variables, fields, annotations, new and tween chains; number / string methods; Self is the receiver', follow === '1111111111111111111', follow);
  // Enter between braces: the closer on its own line, the caret indented on the line between
  const brace = await page.eval(`import('/editor/fields.js').then(f => { const t = document.createElement('textarea'); document.body.append(t);
    t.value = '  start() {}'; t.focus(); t.setSelectionRange(11, 11); f.codeKeys(new KeyboardEvent('keydown', { key: 'Enter' }), t);
    const r = JSON.stringify([t.value, t.selectionStart]); t.remove(); return r; })`);
  check('editor: code editor: Enter between braces opens an indented line', brace === JSON.stringify(['  start() {\n    \n  }', 16]), brace);
  await page.eval(`(() => { const b = [...document.querySelectorAll('.cm-head .btn')].find(b => b.textContent === 'Close'); b.click(); b.click(); return 1; })()`); // twice: discard the test typing
  check('editor: code editor closes without saving', await page.eval(`!document.querySelector('.cm-wrap')`) && fs.readFileSync(path.join(ROOT, 'example/behaviours/Spin.js'), 'utf8').includes('export default class Spin'));

  // ---- TypeScript + engine API + tweens: test/fixtures/scripting, built ----
  const TS = path.join(ROOT, '.tmp/e2e-scripting'), TS_PORT = 4210, TS_EDITOR_PORT = 4211;
  fs.rmSync(TS, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, 'test/fixtures/scripting'), TS, { recursive: true });
  const tb = spawnSync(process.execPath, ['cli.js', 'build', TS], { cwd: ROOT, encoding: 'utf8' });
  check('scripting: TypeScript project builds', tb.status === 0, (tb.stderr || tb.stdout).trim());
  cleanups.push(await serveDir(path.join(TS, 'dist'), TS_PORT));
  await page.open(`http://127.0.0.1:${TS_PORT}/index.html`);
  const tsDone = await page.until(`GPSB.behaviour?.('mover', 'TweenDemo')?.phase === 2`, 5000);
  check('scripting: TS behaviour runs a coroutine of tweens to the end', !!tsDone);
  const st = await page.eval(`(() => { const n = id => GPSB.nodeFor(GPSB.el(id)); return { label: GPSB.el('label').textContent, pos: n('mover').rect.pos, scale: n('mover').rect.scale, color: n('mover').components[0].props.color, lp: n('mover').rect._layoutPos ?? null, speed: GPSB.behaviour('box', 'Spinner').speed }; })()`);
  check('scripting: tweens moved, scaled and recoloured the object (and cleaned up _layoutPos)', JSON.stringify([st.pos, st.scale, st.color, st.lp]) === JSON.stringify([[300, 300], [1.5, 1.5], '#ff3366', null]), JSON.stringify(st));
  check('scripting: typed node prop wrote into a Text, WebEvent called another behaviour', st.label === 'done:2' && st.speed === -180, JSON.stringify(st));
  const rot1 = await page.eval(`GPSB.nodeFor(GPSB.el('box')).rect.rotation`); await sleep(300);
  check('scripting: update() + rectTransform rotate the object (applied automatically)', (await page.eval(`GPSB.nodeFor(GPSB.el('box')).rect.rotation`)) !== rot1 && (await page.eval(`GPSB.el('box').style.transform`)).includes('rotate'));
  await page.eval(`GPSB.el('badge').click()`); await sleep(100);
  check('scripting: TS extension: build-time HTML, init + prop field re-applies (patch)', (await page.eval(`GPSB.el('badge').textContent`)) === 'BETA x1');
  check('scripting: zero console errors / exceptions', page.errors.length === 0, page.errors.join(' | '));

  // ---- the same project in the editor (dev server compiles .ts on request) ----
  const ted = spawn(process.execPath, ['cli.js', 'serve', TS, '--port', String(TS_EDITOR_PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ted.kill());
  await new Promise((ok, err) => { ted.stdout.on('data', d => /editor:/.test(d) && ok()); ted.on('exit', c => err(new Error(`editor server exited ${c}`))); });
  await page.open(`http://127.0.0.1:${TS_EDITOR_PORT}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('Mover')`, 5000);
  await sleep(800);
  const meta = await page.eval(`(async () => { const S = await import('/editor/state.js'), C = await import('/lib/components.js'); return { tween: S.S.behaviourMeta.TweenDemo, spin: S.S.behaviourMeta.Spinner, badge: !!C.builtins.Badge?.extension }; })()`);
  check('editor (TS): behaviour props + methods read from compiled .ts', JSON.stringify(Object.keys(meta.tween?.props ?? {})) === '["target","distance","tint","onDone"]' && meta.spin?.methods?.includes('reverse') && !meta.tween?.error, JSON.stringify(meta));
  check('editor (TS): .ts extension registered like a built-in', meta.badge);
  check('editor (TS): Scene preview shows the extension HTML', !!await page.until(`[...document.querySelectorAll('iframe[title=Preview]')].some(f => f.contentDocument?.body?.innerHTML.includes('>BETA<'))`, 5000));
  check('editor (TS): typings + tsconfig.json written for the IDE', fs.existsSync(path.join(TS, '.gpsb/types/gpsb/project.d.ts')) && fs.existsSync(path.join(TS, 'tsconfig.json')));
  await page.eval(`import('/editor/state.js').then(S => S.setPlaying(true))`);
  const played = await page.until(`[...document.querySelectorAll('iframe[title=Preview]')].some(f => f.contentWindow?.GPSB?.behaviour?.('mover', 'TweenDemo')?.phase === 2 && f.contentDocument.querySelector('[data-gpsb=label]').textContent === 'done:2')`, 6000);
  check('editor (TS): Play mode runs the TS behaviours and tweens', !!played);
  await page.eval(`import('/editor/state.js').then(S => S.setPlaying(false))`);
  await sleep(300);
  check('editor (TS): zero console errors / exceptions', page.errors.length === 0, page.errors.join(' | '));
  const served = await fetch(`http://127.0.0.1:${TS_EDITOR_PORT}/project/behaviours/Spinner.js`).then(r => r.text());
  check('dev server: .ts served compiled under its .js name', /class Spinner extends Behaviour/.test(served) && !/declare|: number/.test(served) && /sourceMappingURL=data:/.test(served));
  fs.writeFileSync(path.join(TS, 'behaviours/Bad.ts'), 'export default class { x: = 1 }\n');
  const bad = await fetch(`http://127.0.0.1:${TS_EDITOR_PORT}/project/behaviours/Bad.js`).then(r => r.text());
  check('dev server: a TS syntax error comes back as a script that throws it', /^throw new SyntaxError\(".*behaviours\/Bad\.ts/.test(bad), bad.slice(0, 120));

  // ---- npm packages (pm.js) from a fake registry: imported by name in the built site, the editor and Play mode ----
  const reg = await startRegistry(PACKAGES);
  cleanups.push(() => reg.close());
  const PK = path.join(ROOT, '.tmp/e2e-packages'), PK_PORT = 4212, PK_EDITOR_PORT = 4213;
  fs.rmSync(PK, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, 'test/fixtures/scripting'), PK, { recursive: true });
  fs.mkdirSync(path.join(PK, 'packages')); fs.mkdirSync(path.join(PK, 'public/vendor'), { recursive: true });
  fs.writeFileSync(path.join(PK, 'packages/manifest.json'), JSON.stringify({ registry: reg.url, dependencies: {} }));
  fs.writeFileSync(path.join(PK, 'public/vendor/v.js'), 'export const v = 1;\n');
  await pm.add(PK, ['esm-lib', 'umd-lib']);
  fs.writeFileSync(path.join(PK, 'behaviours/UsesPkgs.ts'), "import { Behaviour } from '../gpsb/engine.js';\nimport { sum, twice, env } from 'esm-lib';\nimport { up } from 'esm-lib/utils/str.js';\nimport umd from 'umd-lib';\nexport default class UsesPkgs extends Behaviour {\n  start() { (window as any).pkgs = { sum: sum(2, 3), twice: twice(4), env, up: up('x'), triple: umd.triple(3) }; }\n}\n");
  const pg = JSON.parse(fs.readFileSync(path.join(PK, 'pages/index.json'), 'utf8'));
  pg.children.push({ id: 'pk', name: 'Pkgs', active: true, rect: pg.children[0].rect, components: [{ type: 'behaviour:UsesPkgs', props: {} }], children: [] });
  fs.writeFileSync(path.join(PK, 'pages/index.json'), JSON.stringify(pg));
  const pb = spawnSync(process.execPath, ['cli.js', 'build', PK], { cwd: ROOT, encoding: 'utf8' });
  check('packages: project with npm packages builds', pb.status === 0, (pb.stderr || pb.stdout).trim());
  cleanups.push(await serveDir(path.join(PK, 'dist'), PK_PORT));
  const want = JSON.stringify({ sum: 5, twice: 8, env: 'browser', up: 'X', triple: 9 });
  await page.open(`http://127.0.0.1:${PK_PORT}/index.html`);
  const built = await page.until(`window.pkgs && JSON.stringify(window.pkgs)`, 5000);
  check('packages: built site imports ESM, bundled CommonJS and UMD packages by name (import map)', built === want, built);
  check('packages: built site zero console errors', page.errors.length === 0, page.errors.join(' | '));
  const ped = spawn(process.execPath, ['cli.js', 'serve', PK, '--port', String(PK_EDITOR_PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ped.kill());
  await new Promise((ok, err) => { ped.stdout.on('data', d => /editor:/.test(d) && ok()); ped.on('exit', c => err(new Error(`editor server exited ${c}`))); });
  await page.open(`http://127.0.0.1:${PK_EDITOR_PORT}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('Pkgs')`, 5000);
  await sleep(800);
  const pmeta = await page.eval(`import('/editor/state.js').then(S => S.S.behaviourMeta.UsesPkgs)`);
  check('packages: the editor reads a behaviour that imports packages (its own import map)', pmeta && !pmeta.error && pmeta.methods.includes('start'), JSON.stringify(pmeta));
  await page.eval(`import('/editor/state.js').then(S => S.setPlaying(true))`);
  const played2 = await page.until(`[...document.querySelectorAll('iframe[title=Preview]')].map(f => f.contentWindow?.pkgs && JSON.stringify(f.contentWindow.pkgs)).find(Boolean)`, 6000);
  check('packages: Play mode runs them', played2 === want, played2);
  await page.eval(`import('/editor/state.js').then(S => S.setPlaying(false))`);
  const win = await page.eval(`(async () => {
    (await import('/editor/packages.js')).openPackageManager();
    const wait = async f => { for (let i = 0; i < 40 && !f(); i++) await new Promise(r => setTimeout(r, 100)); return f(); };
    const rows = () => [...document.querySelectorAll('.pm-row .pm-name')].map(e => e.textContent);
    const project = await wait(() => rows().includes('esm-lib') && rows());
    document.querySelector('[data-tab=registry]').click();
    const q = document.querySelector('.pm-q'); q.value = 'lib'; q.dispatchEvent(new Event('input'));
    const found = await wait(() => rows().includes('old-lib') && rows());
    document.querySelector('.prefs-x').click();
    return { project, found };
  })()`);
  check('packages: Package Manager lists the project\'s packages and searches the registry', win.project?.includes('umd-lib') && win.project?.includes('dep-cjs') && win.found?.includes('old-lib'), JSON.stringify(win));
  const added = await page.eval(`fetch('/api/packages/add', { method: 'POST', headers: { 'x-gpsb': '1', 'x-gpsb-project': ${JSON.stringify(encodeURIComponent(PK))}, 'content-type': 'application/json' }, body: JSON.stringify({ specs: ['@scope/thing'] }) }).then(r => r.json())`);
  check('packages: /api/packages/add installs and answers with the list', added.installed?.includes('@scope/thing@0.1.0') && added.list?.packages.some(p => p.name === '@scope/thing'), JSON.stringify(added).slice(0, 200));
  check('packages: editor zero console errors', page.errors.length === 0, page.errors.join(' | '));
  const pub = await fetch(`http://127.0.0.1:${PK_EDITOR_PORT}/project/vendor/v.js`).then(r => r.status === 200 && r.text());
  check('dev server: public/ is served at the site root, as on the built site', pub === 'export const v = 1;\n', String(pub));
  await formsSection(page);
  await widgetsSection(page);
  await contentSection(page);
  await sectionsSection(page);
  await canvasSection(page);
  await languagesSection(page);
  await shapesSection(page);
  await auditSection(page);
  await markdownSection(page);
  await liveSection(page);
  await pagesSection(page);
  await uxSection(page);
  await spawnSection(page);
}

// ---- forms: validation, sending, events (a local endpoint records submissions) ----
async function formsSection(page) {
  const FM = path.join(ROOT, '.tmp/e2e-forms'), FM_PORT = 4214, API_PORT = 4215, got = [];
  const api = http.createServer((req, res) => {
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'access-control-allow-headers': '*' }); return res.end(); }
    let body = '';
    req.on('data', d => (body += d)).on('end', () => {
      got.push(body);
      const bad = body.includes('fail@');
      res.writeHead(bad ? 422 : 200, cors);
      res.end(JSON.stringify(bad ? { errors: [{ message: 'Bad email' }] } : { ok: true }));
    });
  });
  await new Promise(r => api.listen(API_PORT, '127.0.0.1', r));
  cleanups.push(() => api.close());
  fs.rmSync(FM, { recursive: true, force: true });
  for (const d of ['pages', 'behaviours']) fs.mkdirSync(path.join(FM, d), { recursive: true });
  const rect = (x, y, w = 200, h = 32) => ({ anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [x, y], size: [w, h], rotation: 0, scale: [1, 1] });
  const n = (id, name, components, r, children = [], extra = {}) => ({ id, name, active: true, rect: r, components, children, ...extra });
  const root = n('root', 'Canvas', [{ type: 'Canvas', props: {} }, { type: 'CanvasScaler', props: {} }], rect(0, 0), [
    n('contact', 'Contact', [{ type: 'Form', props: { action: `http://127.0.0.1:${API_PORT}/submit`, message: 'msg', onSuccess: [{ target: 'thanks', call: 'setActive', arg: 'true' }] } }, { type: 'behaviour:FormWatch', props: {} }], rect(20, 20, 400, 200), [
      n('email', 'Email', [{ type: 'InputField', props: { name: 'email', contentType: 'email', required: true, errorMessage: 'Enter your email' } }], rect(0, 0)),
      n('agree', 'Agree', [{ type: 'Toggle', props: { name: 'agree', required: true, isOn: false } }], rect(0, 40, 20, 20)),
      n('send', 'Send', [{ type: 'Button', props: { type: 'submit' } }], rect(0, 80, 100, 30)),
    ]),
    n('msg', 'Msg', [{ type: 'Text', props: { text: '' } }], rect(20, 240, 400, 30)),
    n('thanks', 'Thanks', [{ type: 'Text', props: { text: 'Thanks panel' } }], rect(20, 280, 400, 30), [], { active: false }),
    n('mine', 'Mine', [{ type: 'Form', props: {} }], rect(20, 320, 400, 60), [n('q', 'Q', [{ type: 'InputField', props: { name: 'q', text: 'hi' } }], rect(0, 0))]),
  ]);
  fs.writeFileSync(path.join(FM, 'pages/index.json'), JSON.stringify(root));
  fs.writeFileSync(path.join(FM, 'project.json'), JSON.stringify({ name: 'forms', inject: { bodyEnd: `<script type="module">
    window.events = [];
    for (const t of ['submit', 'success', 'error', 'invalid']) document.addEventListener('gpsb:' + t, e => events.push([e.target.dataset.gpsb, t, t === 'invalid' ? e.detail.fields.map(f => f.name + ':' + f.message).join() : t === 'error' ? e.detail.error + ' ' + e.detail.status : t === 'submit' ? JSON.stringify(e.detail.data) : e.detail.status]));
    document.querySelector('[data-gpsb=mine]').addEventListener('gpsb:submit', e => e.detail.handle(async data => { window.handled = data; return { mine: true }; }));
  </script>` } }));
  fs.writeFileSync(path.join(FM, 'behaviours/FormWatch.js'), "import { Behaviour } from '../gpsb/engine.js';\nexport default class FormWatch extends Behaviour {\n  start() { this.getComponent('Form').onSuccess.addListener((d, e) => { window.viaEngine = [d.status, e.type]; }); }\n}\n");
  const b = spawnSync(process.execPath, ['cli.js', 'build', FM], { cwd: ROOT, encoding: 'utf8' });
  check('forms: project builds', b.status === 0, (b.stderr || b.stdout).trim());
  cleanups.push(await serveDir(path.join(FM, 'dist'), FM_PORT));
  await page.open(`http://127.0.0.1:${FM_PORT}/index.html`);
  await page.until(`window.GPSB?.behaviour?.('contact', 'FormWatch')`, 5000);
  const ev = () => page.eval(`JSON.stringify(window.events.splice(0))`);
  const submit = id => page.eval(`GPSB.el('${id}').querySelector('button[type=submit]').click()`);
  const text = id => page.eval(`GPSB.el('${id}').textContent`);
  await submit('contact'); await sleep(200);
  const inv = { ev: await ev(), msg: await text('msg'), state: await page.eval(`GPSB.el('contact').dataset.state`), cls: await page.eval(`GPSB.el('email').classList.contains('gpsb-invalid')`) };
  check('forms: invalid fields -> gpsb:invalid with custom messages, message Text, gpsb-invalid class, nothing sent',
    inv.ev === JSON.stringify([['contact', 'invalid', 'email:Enter your email,agree:' + (await page.eval(`GPSB.el('agree').querySelector('input').validationMessage`))]]) && inv.msg === 'Please check the highlighted fields.' && inv.state === 'invalid' && inv.cls && got.length === 0, JSON.stringify(inv));
  await page.eval(`(() => { const e = GPSB.el('email').querySelector('input'); e.value = 'me@example.com'; e.dispatchEvent(new Event('input', { bubbles: true })); GPSB.el('agree').querySelector('input').click(); })()`);
  check('forms: fixing a field clears its invalid mark', !(await page.eval(`GPSB.el('email').classList.contains('gpsb-invalid')`)));
  await submit('contact');
  await page.until(`GPSB.el('contact').dataset.state === 'success'`, 4000);
  const ok = { ev: await ev(), msg: await text('msg'), sent: got.at(-1) ?? '', thanks: await page.eval(`getComputedStyle(GPSB.el('thanks')).display`), engine: await page.eval(`JSON.stringify(window.viaEngine)`),
    reset: await page.eval(`[GPSB.el('email').querySelector('input').value, GPSB.nodeFor(GPSB.el('email')).components[0].props.text, GPSB.nodeFor(GPSB.el('agree')).components[0].props.isOn]`) };
  check('forms: valid -> gpsb:submit (data) -> sent -> gpsb:success, message, fields reset (node data too)',
    ok.ev === JSON.stringify([['contact', 'submit', '{"email":"me@example.com","agree":"on"}'], ['contact', 'success', 200]]) && ok.msg === 'Thank you! Your message was sent.' && /me@example\.com/.test(ok.sent) && !/_hp/.test(ok.sent) && JSON.stringify(ok.reset) === '["","",false]', JSON.stringify(ok));
  check('forms: On Success event list ran (setActive) and an engine listener heard it', ok.thanks !== 'none' && ok.engine === '[200,"gpsb:success"]', JSON.stringify(ok));
  await page.eval(`(() => { const e = GPSB.el('email').querySelector('input'); e.value = 'fail@example.com'; GPSB.el('agree').querySelector('input').click(); })()`);
  await page.eval(`GPSB.invoke('contact', 'Form.submit')`);
  await page.until(`GPSB.el('contact').dataset.state === 'error'`, 4000);
  const err = { ev: await ev(), msg: await text('msg') };
  check('forms: Form.submit from an event; a failed send -> gpsb:error with the service message and status', err.ev.includes('["contact","error","Bad email 422"]') && err.msg.startsWith('Sorry'), JSON.stringify(err));
  const n0 = got.length;
  await page.eval(`(() => { GPSB.el('contact').querySelector('.gpsb-hp').value = 'spam'; GPSB.el('email').querySelector('input').value = 'bot@example.com'; })()`);
  await submit('contact'); await sleep(300);
  check('forms: honeypot filled -> looks sent, nothing sent', got.length === n0 && (await page.eval(`GPSB.el('contact').dataset.state`)) === 'success');
  await page.eval(`GPSB.invoke('mine', 'Form.submit')`); await sleep(200);
  const mine = { handled: await page.eval(`JSON.stringify(window.handled)`), ev: await ev(), state: await page.eval(`GPSB.el('mine').dataset.state`) };
  check('forms: gpsb:submit detail.handle(fn) sends with your code, then success', mine.handled === '{"q":"hi"}' && mine.ev.includes('["mine","success",0]') && mine.state === 'success' && got.length === n0, JSON.stringify(mine));
  const errs = page.errors.filter(e => !/status of 422/.test(e)); // the deliberate failed send
  check('forms: zero console errors', errs.length === 0, errs.join(' | '));
}

// ---- built-in widgets: carousel, tabs, modal, navigation menu, accordion, gallery/lightbox, video facade, countdown, icons ----
async function widgetsSection(page) {
  const WG = path.join(ROOT, '.tmp/e2e-widgets'), WG_PORT = 4216;
  fs.rmSync(WG, { recursive: true, force: true });
  for (const d of ['pages', 'assets']) fs.mkdirSync(path.join(WG, d), { recursive: true });
  for (const [f, c] of [['a.svg', '#e5534b'], ['b.svg', '#3366ff']]) fs.writeFileSync(path.join(WG, 'assets', f), `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="${c}"/></svg>`);
  const rect = (x, y, w = 200, h = 32) => ({ anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [x, y], size: [w, h], rotation: 0, scale: [1, 1] });
  const n = (id, name, components, r, children = [], extra = {}) => ({ id, name, active: true, rect: r, components, children, ...extra });
  const slide = (id, color) => n(id, id, [{ type: 'Image', props: { color } }], rect(0, 0));
  const root = n('root', 'Canvas', [{ type: 'Canvas', props: {} }, { type: 'CanvasScaler', props: {} }], rect(0, 0), [
    n('nav', 'Nav', [{ type: 'NavigationMenu', props: { items: 'Home | index\nWork | #work', collapseBelow: 4000 } }], rect(900, 10, 500, 48)),
    n('car', 'Car', [{ type: 'Carousel', props: { autoplay: false, onChange: [{ target: 'carlog', call: 'setActive', arg: 'true' }] } }], rect(20, 80, 400, 200), [slide('s1', '#f00'), slide('s2', '#0f0'), slide('s3', '#00f')]),
    n('carlog', 'CarLog', [{ type: 'Text', props: { text: 'changed' } }], rect(20, 290, 100, 20), [], { active: false }),
    n('tabs', 'Tabs', [{ type: 'Tabs', props: {} }], rect(460, 80, 400, 200), [n('t1', 'First', [], rect(0, 0)), n('t2', 'Second', [], rect(0, 0)), n('t3', 'Third', [], rect(0, 0))]),
    n('acc', 'Acc', [{ type: 'Accordion', props: { items: '## One\nFirst answer\n## Two\nSecond answer' } }], rect(900, 80, 400, 200)),
    n('open', 'Open', [{ type: 'Button', props: { onClick: [{ target: 'modal', call: 'Modal.open' }] } }], rect(20, 320, 100, 30)),
    n('modal', 'Modal', [{ type: 'Image', props: { color: '#ffffff' } }, { type: 'Modal', props: { onClose: [{ target: 'closed', call: 'setActive', arg: 'true' }] } }], rect(0, 0, 300, 160)),
    n('closed', 'Closed', [{ type: 'Text', props: { text: 'closed' } }], rect(140, 320, 100, 20), [], { active: false }),
    n('gal', 'Gal', [{ type: 'Gallery', props: { images: ['a.svg', 'b.svg'], alts: ['Red', 'Blue'], columns: 2 } }], rect(20, 370, 400, 200)),
    n('img', 'Img', [{ type: 'Image', props: { sprite: 'b.svg', element: 'img', lightbox: true, alt: 'Big blue' } }], rect(460, 370, 100, 75)),
    n('vid', 'Vid', [{ type: 'VideoEmbed', props: { url: 'https://youtu.be/aqz-KE-bpKQ', poster: 'a.svg' } }], rect(600, 370, 320, 180)),
    n('cd', 'Cd', [{ type: 'Countdown', props: { until: '2099-01-01T00:00:00Z', onComplete: [{ target: 'cddone', call: 'setActive', arg: 'true' }] } }], rect(960, 370, 360, 80)),
    n('cddone', 'CdDone', [{ type: 'Text', props: { text: 'done' } }], rect(960, 460, 100, 20), [], { active: false }),
    n('icon', 'Icon', [{ type: 'Icon', props: { icon: 'heart' } }], rect(460, 460, 32, 32)),
  ]);
  fs.writeFileSync(path.join(WG, 'pages/index.json'), JSON.stringify(root));
  fs.writeFileSync(path.join(WG, 'project.json'), JSON.stringify({ name: 'widgets', inject: { bodyEnd: `<script type="module">
    window.events = [];
    for (const t of ['change', 'open', 'close', 'done']) document.addEventListener('gpsb:' + t, e => events.push([e.target.dataset.gpsb, t, e.detail?.index ?? '']));
  </script>` } }));
  const b = spawnSync(process.execPath, ['cli.js', 'build', WG], { cwd: ROOT, encoding: 'utf8' });
  check('widgets: project builds', b.status === 0, (b.stderr || b.stdout).trim());
  cleanups.push(await serveDir(path.join(WG, 'dist'), WG_PORT));
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${WG_PORT}/index.html`);
  await page.until(`window.GPSB && GPSB.el('car')?.dataset.current === '0'`, 5000);
  const ev = () => page.eval(`JSON.stringify(window.events.splice(0))`);
  const vis = id => page.eval(`getComputedStyle(GPSB.el('${id}')).visibility`);
  await ev();

  // carousel: arrows, dots, keyboard, Carousel.goTo; event list + gpsb:change
  await page.eval(`GPSB.el('car').querySelector('.gpsb-car-btn[data-dir="1"]').click()`);
  await sleep(700);
  const c1 = { cur: await page.eval(`GPSB.el('car').dataset.current`), s1: await vis('s1'), s2: await vis('s2'), dots: await page.eval(`[...GPSB.el('car').querySelectorAll('.gpsb-car-dots button')].map(d => d.getAttribute('aria-current')).join()`), log: await page.eval(`getComputedStyle(GPSB.el('carlog')).display`), ev: await ev() };
  check('widgets: Carousel next arrow -> slide 2 shown, dots, gpsb:change, On Change event list', c1.cur === '1' && c1.s2 === 'visible' && c1.s1 === 'hidden' && c1.dots === 'false,true,false' && c1.log !== 'none' && c1.ev === '[["car","change",1]]', JSON.stringify(c1));
  await page.eval(`GPSB.invoke('car', 'Carousel.goTo', '3')`);
  await page.eval(`GPSB.el('car').querySelector('.gpsb-car-btn[data-dir="1"]').click()`); // loops
  await sleep(700);
  check('widgets: Carousel.goTo from an event; looping past the last slide', (await page.eval(`GPSB.el('car').dataset.current`)) === '0' && (await vis('s1')) === 'visible' && (await vis('s3')) === 'hidden');
  await ev();

  // tabs
  await page.eval(`GPSB.el('tabs').querySelectorAll('[role=tab]')[1].click()`);
  const t1 = { v: [await vis('t1'), await vis('t2')], sel: await page.eval(`[...GPSB.el('tabs').querySelectorAll('[role=tab]')].map(t => t.getAttribute('aria-selected')).join()`), labels: await page.eval(`GPSB.el('tabs').querySelector('[role=tablist]').textContent`), ev: await ev() };
  check('widgets: Tabs labelled by panel names; a click shows its panel, gpsb:change', t1.v.join() === 'hidden,visible' && t1.sel === 'false,true,false' && t1.labels === 'FirstSecondThird' && t1.ev === '[["tabs","change",1]]', JSON.stringify(t1));
  await page.eval(`GPSB.el('tabs').querySelectorAll('[role=tab]')[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
  check('widgets: Tabs arrow keys move to the next tab and focus it', (await vis('t3')) === 'visible' && (await page.eval(`document.activeElement === GPSB.el('tabs').querySelectorAll('[role=tab]')[2]`)));
  await ev();

  // modal
  const m0 = await page.eval(`getComputedStyle(GPSB.el('modal')).display`);
  await page.eval(`GPSB.el('open').click()`);
  const m1 = { open: await page.eval(`GPSB.el('modal').open && GPSB.el('modal').matches(':modal')`), box: await page.eval(`(r => [Math.round(r.width), Math.round(r.height), Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)].join())(GPSB.el('modal').getBoundingClientRect())`) };
  await page.eval(`GPSB.el('modal').querySelector('.gpsb-modal-x').click()`);
  await sleep(50);
  const m2 = { open: await page.eval(`GPSB.el('modal').open`), closed: await page.eval(`getComputedStyle(GPSB.el('closed')).display`), ev: await ev() };
  check('widgets: Modal hidden until Modal.open (button event list), centred, × closes, gpsb:open/close + On Close', m0 === 'none' && m1.open && m1.box === '300,160,720,450' && !m2.open && m2.closed !== 'none' && m2.ev === '[["modal","open",""],["modal","close",""]]', JSON.stringify({ m0, m1, m2 }));

  // navigation menu (burger forced on by collapseBelow)
  const nav = page.eval.bind(page);
  const n0 = { burger: await nav(`getComputedStyle(GPSB.el('nav').querySelector('.gpsb-burger')).display`), list: await nav(`getComputedStyle(GPSB.el('nav').querySelector('.gpsb-nav-list')).display`), cur: await nav(`GPSB.el('nav').querySelector('[aria-current=page]')?.textContent`) };
  await nav(`GPSB.el('nav').querySelector('.gpsb-burger').click()`);
  const n1 = { list: await nav(`getComputedStyle(GPSB.el('nav').querySelector('.gpsb-nav-list')).display`), exp: await nav(`GPSB.el('nav').querySelector('.gpsb-menu').open && GPSB.el('nav').hasAttribute('data-open')`) };
  await nav(`GPSB.el('nav').querySelectorAll('a')[1].click()`);
  const n2 = await nav(`GPSB.el('nav').hasAttribute('data-open')`);
  check('widgets: NavigationMenu burger opens the links, a link click closes it, current page marked', n0.burger === 'flex' && n0.list === 'none' && n0.cur === 'Home' && n1.list === 'flex' && n1.exp === true && !n2, JSON.stringify({ n0, n1, n2 }));

  // accordion: one open at a time
  await nav(`GPSB.el('acc').querySelectorAll('summary')[0].click()`);
  await nav(`GPSB.el('acc').querySelectorAll('summary')[1].click()`);
  await sleep(50);
  const acc = await nav(`[...GPSB.el('acc').querySelectorAll('details')].map(d => d.open).join()`);
  check('widgets: Accordion opens one answer at a time', acc === 'false,true', acc);

  // gallery + image lightbox
  await nav(`GPSB.el('gal').querySelectorAll('.gpsb-gal-item')[1].click()`);
  const g1 = await nav(`(lb => [lb.open, lb.querySelector('img').getAttribute('src'), lb.querySelector('figcaption').textContent, lb.querySelector('.lb-n').textContent].join())(document.querySelector('.gpsb-lightbox'))`);
  await nav(`document.querySelector('.gpsb-lightbox').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`);
  const g2 = await nav(`document.querySelector('.gpsb-lightbox img').getAttribute('src')`);
  await nav(`document.querySelector('.gpsb-lightbox .lb-x').click()`);
  await nav(`GPSB.el('img').querySelector('img').click()`);
  const g3 = await nav(`(lb => [lb.open, lb.querySelector('figcaption').textContent, lb.querySelector('.lb-next').hidden].join())(document.querySelector('.gpsb-lightbox'))`);
  await nav(`document.querySelector('.gpsb-lightbox').close()`);
  check('widgets: Gallery opens the lightbox at the clicked image, arrows go round; Image lightbox', /^true,assets\/b\.svg\?v=\w+,Blue,2 \/ 2$/.test(g1) && /assets\/a\./.test(g2) && g3 === 'true,Big blue,true', JSON.stringify({ g1, g2, g3 }));

  // video facade: no iframe until clicked
  const v0 = await nav(`!!GPSB.el('vid').querySelector('iframe')`);
  await nav(`GPSB.el('vid').querySelector('.gpsb-vid').click()`);
  const v1 = await nav(`GPSB.el('vid').querySelector('iframe')?.getAttribute('src')`);
  check('widgets: VideoEmbed loads the player only when clicked (privacy-enhanced)', !v0 && v1 === 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?autoplay=1&rel=0', String(v1));

  // countdown: ticking, then done
  const cd0 = await nav(`GPSB.el('cd').querySelectorAll('.gpsb-cd-u b').length`);
  await nav(`(n => { n.components[0].props.until = new Date(Date.now() + 1200).toISOString(); })(GPSB.nodeFor(GPSB.el('cd')))`);
  await page.until(`getComputedStyle(GPSB.el('cddone')).display !== 'none'`, 4000);
  const cd1 = { txt: await nav(`GPSB.el('cd').textContent`), ev: await ev() };
  check('widgets: Countdown ticks to zero, then gpsb:done and On Complete', cd0 === 4 && /^0days00hours00minutes00seconds$/.test(cd1.txt.replace(/\s/g, '')) && cd1.ev.includes('["cd","done",""]'), JSON.stringify({ cd0, cd1 }));

  // icon swapped at runtime (icons load on demand)
  await nav(`(el => { const n = GPSB.nodeFor(el); n.components[0].props.icon = 'star'; GPSB.applyNode(n, undefined, el); })(GPSB.el('icon'))`);
  await page.until(`GPSB.el('icon').querySelector('svg[data-icon=star] polygon, svg[data-icon=star] path')`, 3000);
  check('widgets: Icon changed at runtime loads the icon set and swaps the SVG', !!(await nav(`GPSB.el('icon').querySelector('svg[data-icon=star]')`)));
  check('widgets: zero console errors', page.errors.length === 0, page.errors.join(' | '));

  // editor: every Widgets preset creates and previews (icons inlined in the preview, first slide / tab showing)
  const ED_PORT = 4217, cfg = path.join(ROOT, '.tmp', 'e2e-config');
  const ed = spawn(process.execPath, ['cli.js', 'serve', WG, '--port', String(ED_PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor server exited ${c}`))); });
  await page.open(`http://127.0.0.1:${ED_PORT}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('CdDone')`, 8000);
  const made = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), keys = S.PRESET_GROUPS.Widgets;
    for (const k of keys) S.create(k);
    const wait = async f => { for (let i = 0; i < 100; i++) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } return null; };
    const doc = () => S.S.previewWin?.document;
    await wait(() => doc()?.querySelector('.gpsb-tablist [role=tab]') && doc().querySelectorAll('[data-icon="star"] path, [data-icon="star"] polygon').length);
    const d = doc(), byName = n => d.querySelector('[data-gpsb="' + S.root().children.findLast(c => c.name === n).id + '"]');
    const car = byName('Carousel'), tabs = byName('Tabs');
    return { n: keys.length, created: keys.filter(k => S.root().children.some(c => c.name === k)).length,
      icon: !!byName('Icon').querySelector('svg path, svg polygon'), slide1: getComputedStyle(car.querySelector('[data-gpsb]')).visibility,
      slide2: getComputedStyle(car.querySelectorAll(':scope > [data-gpsb]')[1]).visibility, tabs: tabs.querySelector('[role=tablist]').textContent,
      modal: byName('Modal').open, form: byName('Contact Form').tagName + ':' + byName('Contact Form').querySelectorAll('input, textarea').length };
  })()`);
  check('editor: every Widgets preset creates and previews (icons, first slide and tab shown, modal open while editing)',
    made.created === made.n && made.icon && made.slide1 === 'visible' && made.slide2 === 'hidden' && made.tabs === 'OverviewDetailsReviews' && made.modal === true && made.form === 'FORM:4', JSON.stringify(made));
  const edErrs = page.errors.filter(e => !/i\.ytimg\.com/.test(e)); // the Video Embed preset's YouTube poster (no network in CI)
  check('editor: widgets zero console errors', edErrs.length === 0, edErrs.join(' | '));
}

// ---- collections: paged lists, tag pages and the runtime (built); dev server routes; the Content window ----
async function contentSection(page) {
  const CT = path.join(ROOT, '.tmp/e2e-content'), CT_PORT = 4218, ED_PORT = 4219, cfg = path.join(ROOT, '.tmp', 'e2e-config');
  fs.rmSync(CT, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, 'test/fixtures/blog'), CT, { recursive: true });
  const pj = path.join(CT, 'project.json'); // these checks call GPSB on otherwise static pages: keep the runtime on every page
  fs.writeFileSync(pj, JSON.stringify({ ...JSON.parse(fs.readFileSync(pj, 'utf8')), runtime: 'always' }));
  const b = spawnSync(process.execPath, ['cli.js', 'build', CT], { cwd: ROOT, encoding: 'utf8' });
  check('content: blog builds', b.status === 0, (b.stderr || b.stdout).trim());
  cleanups.push(await serveDir(path.join(CT, 'dist'), CT_PORT));
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${CT_PORT}/blog/2.html`);
  await page.until(`window.GPSB?.els`, 5000);
  const rows = await page.eval(`JSON.stringify(GPSB.els('row').map(el => [GPSB.nodeFor(el).components[0].props.text, el.getAttribute('href')]))`);
  check('content: page 2 of a paged list; repeated rows keep their item at runtime (nodeFor)', rows === JSON.stringify([['Café mornings · February 10, 2026', '../post/cafe-mornings.html'], ['First light · January 5, 2026', '../post/first-light.html']]), rows);
  await page.eval(`document.querySelector('.gpsb-pg-prev').click()`);
  await page.until(`location.pathname === '/blog.html' && window.GPSB?.els`, 5000);
  check('content: Pagination links go to the previous page', (await page.eval(`GPSB.els('row').length`)) === 2);
  await page.open(`http://127.0.0.1:${CT_PORT}/tags/travel/2.html`);
  await page.until(`window.GPSB?.els`, 5000);
  const tr = await page.eval(`JSON.stringify(GPSB.els('tr').map(el => GPSB.nodeFor(el).components[0].props.text))`);
  check('content: tag page, page 2 (nested item list) at runtime', tr === '["First light"]', tr);
  check('content: built pages zero console errors', page.errors.length === 0, page.errors.join(' | '));

  const ed = spawn(process.execPath, ['cli.js', 'serve', CT, '--port', String(ED_PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor server exited ${c}`))); });
  const get = p => fetch(`http://127.0.0.1:${ED_PORT}/project/${p}`).then(async r => [r.status, await r.text()]);
  const [s1, t1] = await get('blog/2.html'), [s2, t2] = await get('tags/travel/2.html'), [s3, t3] = await get('post/secret.html'), [s4, t4] = await get('post/feed.xml');
  // the preview shows drafts and scheduled posts too (in lists as well), so page 2 holds Mountains and the draft
  check('dev server: paged pages, tag pages, drafts (previewed) and the RSS feed', s1 === 200 && /Mountains[^]*Not ready/.test(t1) && s2 === 200 && /Mountains[^]*Not ready/.test(t2) && s3 === 200 && t3.includes('Not ready') && s4 === 200 && t4.includes('<rss') && t4.includes(`http://127.0.0.1:${ED_PORT}/project/post/rivers.html`), [s1, s2, s3, s4].join());

  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${ED_PORT}/editor/`);
  await page.until(`document.querySelector('.cnt-row')`, 8000);
  const r = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms)), posts = () => S.S.P.json['data/posts.json'].posts;
    S.emit('show-tab', 'content');
    const out = { rows: document.querySelectorAll('.cnt-row').length, status: [...document.querySelectorAll('.cnt-row .cnt-st')].map(x => x.className.split(' ')[1][0]).join('') };
    document.querySelector('.cnt-bar .cnt-btn').click(); // + New
    await w(50);
    const title = document.querySelector('.cnt-field input');
    title.value = 'Hello Lakes'; title.dispatchEvent(new Event('input'));
    const tags = [...document.querySelectorAll('.cnt-field')].find(f => f.textContent.startsWith('Tags')).querySelector('input');
    tags.value = 'Travel, Water'; tags.dispatchEvent(new Event('input'));
    out.newDraft = posts().at(-1).draft === true; // a new item starts as a draft
    document.querySelector('.cnt-status input[type=checkbox]').click(); // publish it
    await w(50);
    const it = posts().at(-1);
    out.item = [it.title, it.slug, it.tags.join('/'), it.draft, typeof it.date];
    out.label = document.querySelector('.cnt-status .cnt-say').textContent;
    S.undo(); await w(50);
    out.undo = posts().at(-1).draft === true && posts().length === 7;
    document.querySelectorAll('.cnt-head .cnt-btn')[3].click(); // Duplicate
    await w(50);
    out.dup = [posts().length, posts().at(-1).slug];
    await S.save(); await w(200);
    out.dirty = S.S.dirty.has('assets/data/posts.json');
    return JSON.stringify(out);
  })()`);
  const saved = JSON.parse(fs.readFileSync(path.join(CT, 'assets/data/posts.json'), 'utf8')).posts;
  check('editor: Content window adds an item (a draft; slug follows the title, tags, date), draft toggle, undo, duplicate, save',
    r === JSON.stringify({ rows: 6, status: 'sppdpp', newDraft: true, item: ['Hello Lakes', 'hello-lakes', 'Travel/Water', null, 'string'], label: 'On the published site.', undo: true, dup: [8, 'hello-lakes-copy'], dirty: false })
    && saved.length === 8 && saved[6].title === 'Hello Lakes' && saved[7].slug === 'hello-lakes-copy', r + ' / saved ' + saved.length);
  check('editor: content zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// ---- section library: the Hub creates a project from a template; built templates run clean; Insert Section ----
async function sectionsSection(page) {
  const SC = path.join(ROOT, '.tmp/e2e-sections'), HUB_PORT = 4220, SITE = 4221, cfg = path.join(ROOT, '.tmp', 'e2e-config-sections');
  fs.rmSync(SC, { recursive: true, force: true }); fs.rmSync(cfg, { recursive: true, force: true });
  fs.mkdirSync(SC, { recursive: true });
  const hub = spawn(process.execPath, ['cli.js', 'hub', '--port', String(HUB_PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => hub.kill());
  await new Promise((ok, err) => { hub.stdout.on('data', d => /hub:/.test(d) && ok()); hub.on('exit', c => err(new Error(`hub exited ${c}`))); });
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${HUB_PORT}/`);
  await page.until(`document.querySelector('button')`, 5000);
  const dlg = await page.eval(`(async () => {
    for (let i = 0; i < 50 && !document.querySelector('.hb-new'); i++) { // the Hub's script may still be loading
      [...document.querySelectorAll('button')].find(b => /new/i.test(b.textContent))?.click();
      await new Promise(r => setTimeout(r, 100));
    }
    await new Promise(r => setTimeout(r, 300));
    const tpls = [...document.querySelectorAll('.hb-tpl input')].map(i => i.value).join();
    const theme = document.querySelector('.hb-sws');
    const before = theme.closest('.hb-field').hidden;
    document.querySelector('.hb-tpl input[value=blog]').click();
    // the site templates' cards show their real home page; the Create button is in view; the folder picker is folded
    const thumbs = document.querySelectorAll('.hb-art.real iframe').length, ok = document.querySelector('.hb-new .hb-actions .hb-primary').getBoundingClientRect();
    const dark = () => /#a3e635/i.test(document.querySelector('.hb-art[data-tpl=landing] iframe')?.srcdoc ?? ''); // Bold's accent
    await new Promise(r => setTimeout(r, 500)); const own = dark();
    document.querySelector('.hb-sw input[value=bold]').click(); await new Promise(r => setTimeout(r, 500));
    return JSON.stringify([tpls, before, theme.closest('.hb-field').hidden, theme.querySelectorAll('input').length, thumbs, ok.bottom <= innerHeight, document.querySelector('.hb-browser').hidden, own !== dark()]);
  })()`);
  check('hub: New Project lists the site templates with real thumbnails, theme swatches that restyle them, Create in view, the folder picker folded', dlg === JSON.stringify(['empty,landing,business,portfolio,blog,showcase', true, false, 6, 4, true, true, true]), dlg);
  const made = await fetch(`http://127.0.0.1:${HUB_PORT}/api/hub/create`, { method: 'POST', headers: { 'x-gpsb': '1', 'content-type': 'application/json' }, body: JSON.stringify({ dir: SC, name: 'Bloggy', template: 'blog', theme: 'editorial' }) }).then(r => r.json());
  const pj = JSON.parse(fs.readFileSync(path.join(SC, 'Bloggy/project.json'), 'utf8'));
  check('hub: creates a project from a template with the chosen theme', made.ok && pj.name === 'Bloggy' && pj.tokens.colors.primary === '#b4441c' && fs.existsSync(path.join(SC, 'Bloggy/pages/post.json')), JSON.stringify(made));
  check('hub: zero console errors', page.errors.length === 0, page.errors.join(' | '));

  // every template, built, loads without errors (and its menus, forms and accordions start)
  for (const t of ['landing', 'business', 'portfolio', 'blog']) {
    const dir = path.join(SC, t);
    spawnSync(process.execPath, ['cli.js', 'new', dir, '--template', t], { cwd: ROOT });
    const b = spawnSync(process.execPath, ['cli.js', 'build', dir], { cwd: ROOT, encoding: 'utf8' });
    if (b.status !== 0) { check(`template ${t} builds`, false, b.stderr); continue; }
  }
  cleanups.push(await serveDir(SC, SITE));
  const pagesOk = [];
  for (const u of ['landing/dist/index.html', 'business/dist/about.html', 'business/dist/contact.html', 'portfolio/dist/index.html', 'portfolio/dist/project/tidal.html', 'blog/dist/index.html', 'blog/dist/post/first-post.html', 'blog/dist/tags/work.html']) {
    page.errors.length = 0;
    await page.open(`http://127.0.0.1:${SITE}/${u}`);
    await page.until(`window.GPSB?.els`, 5000);
    await sleep(150);
    pagesOk.push(page.errors.length ? `${u}: ${page.errors.join(' | ')}` : '');
  }
  check('templates: built pages load with zero console errors', pagesOk.every(x => !x), pagesOk.filter(Boolean).join(' || '));

  // editor: Insert Section shows every section, previewed; a click adds it after the selected section
  const ed = spawn(process.execPath, ['cli.js', 'serve', path.join(SC, 'landing'), '--port', String(HUB_PORT + 2)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${HUB_PORT + 2}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('Footer')`, 8000);
  const ins = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), { openSectionPicker } = await import('/editor/sectionpicker.js'), { SECTIONS } = await import('/lib/sections.js');
    const w = ms => new Promise(r => setTimeout(r, ms));
    S.select(S.root().children.find(c => c.name === 'Hero').id);
    openSectionPicker();
    await w(1500);
    const cards = document.querySelectorAll('.sp-card'), shots = [...document.querySelectorAll('.sp-frame')].filter(f => f.contentDocument?.body?.innerText.trim().length > 5).length;
    const n0 = S.root().children.length;
    [...cards].find(c => c.querySelector('b').textContent === 'Team').click();
    for (let i = 0; i < 60 && !S.S.previewWin.document.body.innerText.includes('The people behind it'); i++) await w(100); // the preview rebuilds
    const names = S.root().children.map(c => c.name);
    return JSON.stringify({ cards: cards.length, of: SECTIONS.length, shots, added: names.length - n0, after: names[names.indexOf('Hero') + 1], open: !!document.querySelector('.sp-win'),
      preview: S.S.previewWin.document.body.innerText.includes('The people behind it') });
  })()`);
  const r = JSON.parse(ins);
  check('editor: Insert Section previews every section and inserts one after the selected section', r.cards === r.of && r.shots === r.of && r.added === 1 && r.after === 'Team' && !r.open && r.preview, ins);
  check('editor: sections zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// ---- editing on the canvas: double-click text to type into it; Crop & Focus on an image ----
async function canvasSection(page) {
  const CV = path.join(ROOT, '.tmp/e2e-canvas'), PORT = 4223, cfg = path.join(ROOT, '.tmp', 'e2e-config-canvas');
  fs.rmSync(CV, { recursive: true, force: true });
  spawnSync(process.execPath, ['cli.js', 'new', CV, '--template', 'landing'], { cwd: ROOT });
  const ed = spawn(process.execPath, ['cli.js', 'serve', CV, '--port', String(PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${PORT}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('Footer')`, 8000);
  page.errors.length = 0; // leaving the previous editor (unsaved on purpose) logs a beforeunload notice
  const t = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    await w(500);
    const hero = S.root().children.find(c => c.name === 'Hero'), find = (n, name) => { for (const [x] of S.walk(n)) if (x.name === name) return x; };
    const head = find(hero, 'Lead'), win = S.S.previewWin, el = win.GPSB.el(head.id), fr = win.frameElement.getBoundingClientRect(), z = fr.width / win.frameElement.offsetWidth;
    const r = el.getBoundingClientRect(), x = fr.left + (r.left + 10) * z, y = fr.top + (r.top + r.height / 2) * z;
    const view = document.querySelector('.sc-view');
    view.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: x, clientY: y }));
    await w(100);
    const span = el.querySelector('.gpsb-text'), out = { editable: span.isContentEditable, bar: !!document.querySelector('.te-bar') };
    const doc = win.document;
    doc.execCommand('selectAll'); doc.execCommand('insertText', false, 'Hello ');
    doc.execCommand('insertText', false, 'world'); 
    doc.execCommand('selectAll'); 
    const sel = doc.getSelection(), rg = doc.createRange(); rg.setStart(span.firstChild, 6); rg.setEnd(span.firstChild, 11); sel.removeAllRanges(); sel.addRange(rg);
    document.querySelector('.te-b.b').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    span.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await w(100);
    out.text = head.components[0].props.text; out.bar2 = !!document.querySelector('.te-bar'); out.editable2 = span.isContentEditable;
    S.undo(); await w(50);
    const again = find(S.root().children.find(c => c.name === 'Hero'), 'Lead'); // undo restored a copy of the page
    out.undone = again.components[0].props.text.slice(0, 20);
    // a bound text can't be edited in place
    again.components[0].props.text = '{{item.x}}';
    out.bound = (await import('/editor/textedit.js')).startTextEdit(again.id, el);
    return JSON.stringify(out);
  })()`);
  check('editor: double-click a text to edit it on the canvas (toolbar, bold), Escape commits, undo restores',
    t === JSON.stringify({ editable: true, bar: true, text: 'Hello <b>world</b>', bar2: false, editable2: false, undone: 'A short sentence tha', bound: false }), t);

  const c = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), { openCropper } = await import('/editor/crop.js'), w = ms => new Promise(r => setTimeout(r, ms));
    const hero = S.root().children.find(x => x.name === 'Hero');
    let pic; for (const [x] of S.walk(hero)) if (x.name === 'Picture') pic = x;
    await openCropper(pic.id, 0);
    await w(200);
    const stage = document.querySelector('.cr-stage'), handle = document.querySelector('.cr-h.se'), dot = document.querySelector('.cr-dot');
    const drag = (el, dx, dy) => { const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, o = { bubbles: true, pointerId: 1, clientX: x, clientY: y };
      el.dispatchEvent(new PointerEvent('pointerdown', o)); stage.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: x + dx, clientY: y + dy })); stage.dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: x + dx, clientY: y + dy })); };
    const sw = document.querySelector('.cr-img').getBoundingClientRect().width;
    drag(handle, -sw / 2, -document.querySelector('.cr-img').getBoundingClientRect().height / 2); // keep the top-left quarter
    drag(dot, -sw / 4, 0);
    const info = document.querySelector('.cr-info').textContent;
    [...document.querySelectorAll('.cr-foot .btn')].find(b => b.textContent === 'Apply').click();
    for (let i = 0; i < 50 && document.querySelector('.cr-win'); i++) await w(50);
    const p = pic.components[0].props;
    const img = S.S.previewWin.GPSB.el(pic.id).querySelector('img');
    return JSON.stringify({ info, sprite: p.sprite, src: p.cropSource, crop: p.crop.map(v => Math.round(v * 100) / 100), focus: p.focus.map(v => Math.round(v * 10) / 10), pos: img && getComputedStyle(img).objectPosition });
  })()`);
  const cr = JSON.parse(c), file = cr.sprite && path.join(CV, 'assets', cr.sprite);
  const png = file && fs.existsSync(file) ? fs.readFileSync(file) : null;
  check('editor: Crop & Focus writes a cropped copy (the original kept), and the focal point positions it',
    /^img\/photo-1\.crop-\w+\.png$/.test(cr.sprite) && cr.src === 'img/photo-1.svg' && JSON.stringify(cr.crop) === '[0,0,0.5,0.5]' && JSON.stringify(cr.focus) === '[0.5,1]' && cr.pos === '50% 100%'
    && png?.readUInt32BE(16) === 600 && png?.readUInt32BE(20) === 400 && cr.info === '600 × 400 px', c);
  check('editor: canvas editing zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// ---- languages: a built two-language site; translating in the editor (language selector, overrides, Settings, Content) ----
async function languagesSection(page) {
  const LG = path.join(ROOT, '.tmp/e2e-languages'), SITE = 4224, ED = 4225, cfg = path.join(ROOT, '.tmp', 'e2e-config-languages');
  fs.rmSync(LG, { recursive: true, force: true });
  spawnSync(process.execPath, ['cli.js', 'new', LG, '--template', 'blog'], { cwd: ROOT });
  const pj = JSON.parse(fs.readFileSync(path.join(LG, 'project.json'), 'utf8'));
  fs.writeFileSync(path.join(LG, 'project.json'), JSON.stringify({ ...pj, languages: [{ code: 'en', name: 'English' }, { code: 'fr', name: 'Français' }] }));
  // a switcher in the header, a French headline on the index, French posts
  const idx = JSON.parse(fs.readFileSync(path.join(LG, 'pages/index.json'), 'utf8'));
  const find = (n, name) => { if (n.name === name) return n; for (const c of n.children ?? []) { const x = find(c, name); if (x) return x; } };
  const hdr = JSON.parse(fs.readFileSync(path.join(LG, 'prefabs/Header.prefab.json'), 'utf8')); // the shared header: every page
  find(hdr, 'Bar').children.push({ id: 'langs', name: 'Langs', active: true, rect: { anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5], pivot: [0.5, 0.5], pos: [0, 0], size: [90, 30], rotation: 0, scale: [1, 1] }, components: [{ type: 'LanguageSwitcher', props: { label: 'code' } }], children: [] });
  fs.writeFileSync(path.join(LG, 'prefabs/Header.prefab.json'), JSON.stringify(hdr));
  const title = find(find(idx, 'Posts'), 'Title');
  title.overrides = { 'lang:fr': { 'Text.text': 'Derniers articles' } };
  fs.writeFileSync(path.join(LG, 'pages/index.json'), JSON.stringify(idx));
  const posts = JSON.parse(fs.readFileSync(path.join(LG, 'assets/data/posts.json'), 'utf8'));
  posts.posts[0].title = 'Notes d’une semaine lente';
  fs.writeFileSync(path.join(LG, 'assets/data/posts.fr.json'), JSON.stringify(posts));
  const b = spawnSync(process.execPath, ['cli.js', 'build', LG], { cwd: ROOT, encoding: 'utf8' });
  check('languages: a two-language site builds', b.status === 0, b.stderr);
  cleanups.push(await serveDir(path.join(LG, 'dist'), SITE));
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${SITE}/index.html`);
  await page.until(`window.GPSB?.els`, 5000);
  await page.eval(`[...document.querySelectorAll('.gpsb-ls')].find(a => a.textContent === 'FR').click()`);
  await page.until(`location.pathname === '/fr/' && window.GPSB?.els && document.body.innerText.includes('Derniers articles')`, 5000);
  const fr = await page.eval(`JSON.stringify([document.documentElement.lang, document.body.innerText.includes('Notes d’une semaine lente'), document.querySelector('.gpsb-ls[aria-current]').textContent,
    new URL(document.querySelector('a[href*="post/"]').href).pathname, getComputedStyle(document.body).backgroundColor !== ''])`);
  check('languages: the switcher goes to the French pages: translated text and data, links stay in French', fr === JSON.stringify(['fr', true, 'FR', '/fr/post/notes-from-a-slow-week.html', true]), fr);
  check('languages: built pages zero console errors', page.errors.length === 0, page.errors.join(' | '));

  const ed = spawn(process.execPath, ['cli.js', 'serve', LG, '--port', String(ED)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  const dev = await fetch(`http://127.0.0.1:${ED}/project/fr/about.html`).then(async r => [r.status, await r.text()]);
  check('dev server: renders the French pages', dev[0] === 200 && /<html lang="fr">/.test(dev[1]), String(dev[0]));
  await page.open(`http://127.0.0.1:${ED}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('Footer')`, 8000);
  page.errors.length = 0;
  const r = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms)), wait = async f => { for (let i = 0; i < 60 && !f(); i++) await w(100); };
    const sel = document.querySelector('.sc-lang'), out = { shown: !sel.hidden, options: [...sel.options].map(o => o.textContent).join('|') };
    sel.value = 'fr'; sel.dispatchEvent(new Event('change'));
    await wait(() => S.S.previewWin?.document.body.innerText.includes('Derniers articles'));
    out.preview = S.S.previewWin.document.body.innerText.includes('Derniers articles') && S.S.previewWin.document.documentElement.lang;
    out.banner = document.querySelector('.sc-banner').textContent.slice(0, 16);
    let lead; for (const [x] of S.walk(S.root())) if (x.name === 'Lead' && !lead) lead = x;
    S.setProp(lead.id, 'Text.text', 'Des notes sur le travail.');
    out.recorded = [lead.overrides?.['lang:fr']?.['Text.text'], lead.components[0].props.text.slice(0, 5)];
    sel.value = ''; sel.dispatchEvent(new Event('change'));
    await wait(() => !S.S.previewWin?.document.body.innerText.includes('Derniers articles'));
    out.back = S.S.previewWin.document.body.innerText.includes('Latest posts');
    const { openProjectSettings } = await import('/editor/settings.js');
    const win = openProjectSettings('languages');
    out.settings = [...document.querySelectorAll('.lg-name')].map(i => i.value).join('|');
    win.close();
    // Content: the French data shows as its own collection
    S.emit('show-tab', 'content'); await w(100);
    out.content = [...document.querySelector('.cnt-col').options].map(o => o.textContent).filter(t => t.includes('posts')).sort().join('|');
    return JSON.stringify(out);
  })()`);
  check('editor: language selector edits the French version (preview, banner, overrides recorded), Settings and Content list it',
    r === JSON.stringify({ shown: true, options: 'English (default)|Français', preview: 'fr', banner: 'Editing Français', recorded: ['Des notes sur le travail.', 'Notes'], back: true, settings: 'English|Français', content: 'data/posts.fr.json › posts (5)|data/posts.json › posts (5)' }), r);
  check('editor: languages zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// ---- prefab spawning: Prefab.Instantiate / Node.Destroy events, GPSB.instantiate / destroy, behaviours, spawnable ----
async function spawnSection(page) {
  const SP = path.join(ROOT, '.tmp/e2e-spawn'), SITE = 4237;
  fs.rmSync(SP, { recursive: true, force: true });
  for (const d of ['pages', 'prefabs', 'behaviours']) fs.mkdirSync(path.join(SP, d), { recursive: true });
  fs.writeFileSync(path.join(SP, 'project.json'), JSON.stringify({ name: 'spawn', spawnable: ['Toast'] }));
  const r = (w = 200, h = 40) => ({ anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [0, 0], size: [w, h], rotation: 0, scale: [1, 1] });
  const n = (id, comps, kids = [], rr = r()) => ({ id, name: id, active: true, rect: rr, components: comps, children: kids });
  const label = t => n('lbl-' + t, [{ type: 'Text', props: { text: t } }]);
  const root = n('root', [{ type: 'Canvas', props: { title: 'Spawn', description: 'd' } }], [
    n('add', [{ type: 'Button', props: { onClick: [{ target: 'list', call: 'instantiate', arg: 'Card' }] } }], [label('Add')]),
    n('list', [{ type: 'VerticalLayoutGroup', props: { spacing: 4 } }], [], r(300, 400)),
  ]);
  const card = n('card', [{ type: 'Image', props: { color: '#ff0000' } }, { type: 'behaviour:Logger', props: {} }], [
    n('title', [{ type: 'Text', props: { text: '{{item.title}}' } }]),
    n('x', [{ type: 'Button', props: { onClick: [{ target: 'card', call: 'destroy' }] } }], [label('x')]),
  ]);
  fs.writeFileSync(path.join(SP, 'pages/index.json'), JSON.stringify(root));
  fs.writeFileSync(path.join(SP, 'prefabs/Card.prefab.json'), JSON.stringify(card));
  fs.writeFileSync(path.join(SP, 'prefabs/Toast.prefab.json'), JSON.stringify(n('toast', [{ type: 'Text', props: { text: 'Saved {{item.what}}' } }])));
  fs.writeFileSync(path.join(SP, 'prefabs/Unused.prefab.json'), JSON.stringify(n('unused', [])));
  fs.writeFileSync(path.join(SP, 'behaviours/Logger.js'), `export default class Logger { start() { (window.LOG ??= []).push('start ' + this.node.id); } onDestroy() { (window.LOG ??= []).push('destroy ' + this.node.id); } }`);
  const b = spawnSync(process.execPath, ['cli.js', 'build', SP], { cwd: ROOT, encoding: 'utf8' });
  check('spawn: project builds', b.status === 0, b.stderr);
  const html = fs.readFileSync(path.join(SP, 'dist/index.html'), 'utf8'), data = JSON.parse(html.match(/id="gpsb-data"[^>]*>(.*?)<\/script>/s)[1].replace(/\\u003c/g, '<'));
  check('spawn: the page carries the prefabs it can spawn (event + spawnable), not the others', Object.keys(data.prefabs ?? {}).sort().join() === 'Card,Toast' && data.behaviours.includes('Logger'), Object.keys(data.prefabs ?? {}).join());
  cleanups.push(await serveDir(path.join(SP, 'dist'), SITE));
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${SITE}/index.html`);
  await page.until(`window.GPSB?.instantiate && window.GPSB.unwire`, 5000);
  await page.eval(`(window.EV = [], addEventListener('gpsb:instantiate', e => EV.push('+' + e.detail.id + ':' + e.detail.prefab)), addEventListener('gpsb:destroy', e => EV.push('-' + e.detail.id)), 0)`);
  await page.eval(`GPSB.el('add').click()`);
  await sleep(50);
  const one = await page.eval(`JSON.stringify((() => { const c = GPSB.el('card-1'); return { inList: c?.parentElement === GPSB.el('list'), title: GPSB.el('card-1-title')?.textContent, bg: c && getComputedStyle(c).backgroundColor, cls: c?.className, pos: c && getComputedStyle(c).position, log: window.LOG }; })())`);
  const o = JSON.parse(one);
  check('spawn: Prefab.Instantiate event adds a styled copy to the target (layout group), behaviour started', o.inList && o.title === '' && o.bg === 'rgb(255, 0, 0)' && o.cls === 'card card-card-1' && o.pos === 'relative' && o.log?.join() === 'start card-1', one);
  const two = await page.eval(`JSON.stringify((() => { const id = GPSB.instantiate('Card', { parent: 'list', index: 0, data: { title: 'Hi <b>' }, id: 'c-hi' }); let clash = ''; try { GPSB.instantiate('Card', { id: 'c-hi' }); } catch (e) { clash = e.message; } let missing = ''; try { GPSB.instantiate('Unused'); } catch (e) { missing = e.message; }
    return { id, first: GPSB.el('list').firstElementChild?.dataset.gpsb, title: GPSB.el('c-hi-title')?.textContent, node: GPSB.node('c-hi-title')?.components[0].props.text, clash, missing }; })())`);
  const t = JSON.parse(two);
  check('spawn: GPSB.instantiate with data, index and an own id; a taken id and a prefab the page lacks throw', t.id === 'c-hi' && t.first === 'c-hi' && t.title === 'Hi <b>' && t.node === 'Hi &#60;b&#62;' && /taken/.test(t.clash) && /spawnable/.test(t.missing), two);
  const bad = await page.eval(`JSON.stringify(['', 'a"]x', 'a b', 'a.b', '1x'].map(id => { try { GPSB.instantiate('Card', { id }); return 'ok'; } catch (e) { return /can't be used/.test(e.message) ? 'refused' : e.message; } }).concat(GPSB.destroy('nope'), GPSB.destroy('nope', { delay: 0 })))`);
  check('spawn: own ids must be a letter then letters, digits, - or _; destroy of nothing -> false', bad === JSON.stringify(['refused', 'refused', 'refused', 'refused', 'refused', false, false]), bad);
  await page.eval(`GPSB.el('c-hi-x').click()`);
  await sleep(50);
  const gone = await page.eval(`JSON.stringify({ el: !!GPSB.el('c-hi'), node: !!GPSB.node('c-hi'), kids: GPSB.node('list').children.map(c => c.id), log: LOG, ev: EV })`);
  const g = JSON.parse(gone);
  check('spawn: Node.Destroy inside the copy removes it (element, data), onDestroy, gpsb:destroy', !g.el && !g.node && g.kids.join() === 'card-1' && g.log.includes('destroy c-hi') && g.ev.join() === '+card-1:Card,+c-hi:Card,-c-hi', gone);
  const toast = await page.eval(`(async () => { const id = GPSB.instantiate('Toast', { data: { what: 'it' } }); const t = GPSB.el(id).textContent.trim(); GPSB.destroy(id, { delay: 0.1 }); const still = !!GPSB.el(id); await new Promise(r => setTimeout(r, 250)); return JSON.stringify({ id, t, still, after: !!GPSB.el(id), onCanvas: GPSB.data.tree.children.length }); })()`);
  const ts = JSON.parse(toast);
  check('spawn: a spawnable prefab from code onto the canvas; destroy after a delay', ts.id === 'toast-1' && ts.t === 'Saved it' && ts.still && !ts.after && ts.onCanvas === 2, toast);
  const eng = await page.eval(`(async () => { const { WebObject } = await import('./gpsb/engine.js'); const w = WebObject.instantiate('Card', { parent: WebObject.find('list'), data: { title: 'E' } }); const t = w.find('title')?.element?.textContent; w.destroy(); return JSON.stringify({ id: w.id, t, gone: !GPSB.el(w.id) }); })()`);
  check('spawn: engine WebObject.instantiate / destroy', eng === JSON.stringify({ id: 'card-2', t: 'E', gone: true }), eng);
  check('spawn: zero console errors', page.errors.length === 0, page.errors.join(' | '));

  // editor: the event list offers Node.Destroy and Prefab.Instantiate (with a prefab picker); Play spawns, Stop clears
  const ED = 4238, cfg = path.join(ROOT, '.tmp', 'e2e-config-spawn');
  fs.rmSync(cfg, { recursive: true, force: true });
  const ed = spawn(process.execPath, ['cli.js', 'serve', SP, '--port', String(ED)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor server exited ${c}`))); });
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${ED}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('list')`, 8000);
  await page.eval(`import('/editor/state.js').then(S => S.select('add'))`);
  await page.until(`document.querySelector('.ev-call')`, 5000);
  const ui = await page.eval(`JSON.stringify({ calls: [...document.querySelector('.ev-call').options].map(o => o.textContent), value: document.querySelector('.ev-call').value, prefabs: [...(document.querySelector('.ev-arg select')?.options ?? [])].map(o => o.value), arg: document.querySelector('.ev-arg select')?.value })`);
  const u = JSON.parse(ui);
  check('spawn: editor event list has Node.Destroy and Prefab.Instantiate with a prefab picker', u.calls.includes('Node.Destroy') && u.calls.includes('Prefab.Instantiate') && u.value === 'instantiate' && u.prefabs.join() === ',Card,Toast,Unused' && u.arg === 'Card', ui);
  await page.eval(`import('/editor/state.js').then(S => S.setPlaying(true))`);
  const frame = `[...document.querySelectorAll('iframe[title=Preview]')].map(f => f.contentWindow).find(w => w?.GPSB?.unwire)`;
  await page.until(`${frame} ? true : null`, 8000);
  await page.eval(`${frame}.GPSB.el('add').click()`);
  const played = await page.until(`${frame}?.GPSB.el('card-1') ? true : null`, 3000);
  await page.eval(`import('/editor/state.js').then(S => S.setPlaying(false))`);
  await sleep(600);
  const after = await page.eval(`(async () => { const S = await import('/editor/state.js'); return ![...document.querySelectorAll('iframe[title=Preview]')].some(f => f.contentDocument?.querySelector('[data-gpsb="card-1"]')) && !JSON.stringify(S.S.P.pages.index).includes('card-1'); })()`);
  check('spawn: Play mode spawns from the event; Stop clears it and nothing reaches the page data', !!played && after === true, JSON.stringify({ played, after }));
  // Stop undoes edits made while playing; Stop & Keep Edits keeps them (the button shows the count)
  const tryEdit = (name) => page.eval(`import('/editor/state.js').then(S => { S.setPlaying(true); S.edit('Rename', () => { S.node('list').name = ${JSON.stringify(name)}; }); return JSON.stringify({ shown: !document.querySelector('[data-act=keep]').hidden, count: document.querySelector('[data-act=keep] span').textContent }); })`);
  const k1 = JSON.parse(await tryEdit('Tried'));
  await page.eval(`import('/editor/state.js').then(S => S.setPlaying(false))`);
  const reverted = await page.eval(`import('/editor/state.js').then(S => JSON.stringify({ name: S.node('list').name, hidden: document.querySelector('[data-act=keep]').hidden }))`);
  await page.eval(`import('/editor/state.js').then(S => S.redo())`);
  const redone = await page.eval(`import('/editor/state.js').then(S => S.node('list').name)`);
  await page.eval(`import('/editor/state.js').then(S => S.undo())`);
  await tryEdit('Kept');
  await page.eval(`document.querySelector('[data-act=keep]').click()`);
  const kept = await page.eval(`import('/editor/state.js').then(S => JSON.stringify({ name: S.node('list').name, playing: S.S.playing, dirty: S.S.dirty.has('pages/index.json') }))`);
  check('spawn: Stop undoes edits made while playing (Redo brings them back); Stop & Keep Edits keeps them', k1.shown && k1.count === '1' && reverted === JSON.stringify({ name: 'list', hidden: true }) && redone === 'Tried' && kept === JSON.stringify({ name: 'Kept', playing: false, dirty: true }), JSON.stringify({ k1, reverted, redone, kept }));
  // Stop goes back to the page as it was at Play start: an Undo while playing doesn't make it undo a step from before,
  // and an edit made in Play never merges into the step before Play
  const marks = await page.eval(`import('/editor/state.js').then(S => {
    const ren = n => S.edit('Rename', () => { S.node('list').name = n; }, { merge: true });
    ren('Before Play'); S.setPlaying(true); ren('During Play'); S.undo();
    const count = S.playEditCount(); S.setPlaying(false); const a = S.node('list').name;
    ren('Before Play 2'); S.setPlaying(true); ren('During Play 2'); S.setPlaying(false);
    return JSON.stringify({ count, a, b: S.node('list').name }); })`);
  check('spawn: Stop restores the page as at Play start (Undo used while playing; edits never merge across Play start)', marks === JSON.stringify({ count: 0, a: 'Before Play', b: 'Before Play 2' }), marks);
  check('spawn: editor zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// ---- Shape and SVG: built, changed at runtime, created in the editor ----
async function shapesSection(page) {
  const SH = path.join(ROOT, '.tmp/e2e-shapes'), SITE = 4226, ED = 4227, cfg = path.join(ROOT, '.tmp', 'e2e-config-shapes');
  fs.rmSync(SH, { recursive: true, force: true });
  for (const d of ['pages', 'assets/img']) fs.mkdirSync(path.join(SH, d), { recursive: true });
  fs.writeFileSync(path.join(SH, 'project.json'), JSON.stringify({ name: 'shapes', runtime: 'always' })); // the checks change shapes at runtime
  fs.writeFileSync(path.join(SH, 'assets/img/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="#0f0"/></linearGradient></defs><path id="p" style="fill:#00f" d="M0 0h10v10H0z"/><circle cx="5" cy="5" r="2" fill="url(#g)" stroke="#000"/></svg>');
  fs.writeFileSync(path.join(SH, 'assets/img/other.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect id="other" width="4" height="4" fill="#f0f"/></svg>');
  const r = (x, y, w = 120, h = 120) => ({ anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [x, y], size: [w, h], rotation: 0, scale: [1, 1] });
  const n = (id, comps, rr) => ({ id, name: id, active: true, rect: rr, components: comps, children: [] });
  const root = n('root', [{ type: 'Canvas', props: {} }, { type: 'CanvasScaler', props: {} }], r(0, 0), []);
  root.children = [
    n('rect', [{ type: 'Shape', props: { shape: 'rectangle', radius: 10, strokeWidth: 2, stroke: '#ff0000' } }], r(10, 10)),
    n('star', [{ type: 'Shape', props: { shape: 'star', fillType: 'linear', strokeWidth: 3 } }], r(150, 10)),
    n('line', [{ type: 'Shape', props: { shape: 'line', strokeWidth: 4, stroke: '#00aa00' } }], r(290, 10, 200, 20)),
    n('logo', [{ type: 'SVG', props: { src: 'img/logo.svg', color: '#ff0000' } }], r(10, 150)),
    n('logo2', [{ type: 'SVG', props: { src: 'img/logo.svg' } }], r(150, 150)),
  ];
  fs.writeFileSync(path.join(SH, 'pages/index.json'), JSON.stringify(root));
  const b = spawnSync(process.execPath, ['cli.js', 'build', SH], { cwd: ROOT, encoding: 'utf8' });
  check('shapes: project builds', b.status === 0, b.stderr);
  cleanups.push(await serveDir(path.join(SH, 'dist'), SITE));
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${SITE}/index.html`);
  await page.until(`window.GPSB?.els`, 5000);
  const got = await page.eval(`(() => {
    const cs = (sel, k) => getComputedStyle(document.querySelector(sel))[k], el = id => document.querySelector('[data-gpsb="' + id + '"]');
    return JSON.stringify({
      rect: [cs('[data-gpsb=rect]', 'borderTopLeftRadius'), cs('[data-gpsb=rect]', 'borderTopColor'), cs('[data-gpsb=rect]', 'backgroundColor')],
      star: [el('star').querySelectorAll('polygon').length, getComputedStyle(el('star').querySelector('polygon')).fill.startsWith('url('), getComputedStyle(el('star').querySelector('polygon')).strokeWidth, Math.round(el('star').querySelector('svg').getBoundingClientRect().width)],
      line: [getComputedStyle(el('line').querySelector('line')).stroke, getComputedStyle(el('line').querySelector('line')).strokeWidth],
      recolour: [getComputedStyle(el('logo').querySelector('path')).fill, getComputedStyle(el('logo2').querySelector('path')).fill],
      ids: [...document.querySelectorAll('.gpsb-svg [id]')].map(x => x.id).join(),
      gradOk: getComputedStyle(el('logo2').querySelector('circle')).fill.includes('#s-logo2-g'),
    });
  })()`);
  check('shapes: CSS rectangle, SVG star (gradient, outline), line; SVG files inlined, recoloured, ids unique per object',
    got === JSON.stringify({ rect: ['10px', 'rgb(255, 0, 0)', 'rgb(51, 102, 255)'], star: [1, true, '3px', 120], line: ['rgb(0, 170, 0)', '4px'], recolour: ['rgb(255, 0, 0)', 'rgb(0, 0, 255)'], ids: 's-logo-g,s-logo-p,s-logo2-g,s-logo2-p', gradOk: true }), got);
  const rt = await page.eval(`(async () => {
    const set = (id, k, v) => { const el = GPSB.el(id), n = GPSB.nodeFor(el); n.components[0].props[k] = v; GPSB.applyNode(n, undefined, el); };
    set('star', 'shape', 'polygon'); set('star', 'sides', 8);
    const pts = GPSB.el('star').querySelector('polygon').getAttribute('points').split(' ').length;
    set('rect', 'fill', '#00ff00');
    set('logo2', 'src', 'img/other.svg');
    for (let i = 0; i < 40 && !GPSB.el('logo2').querySelector('rect'); i++) await new Promise(r => setTimeout(r, 50));
    return JSON.stringify([pts, getComputedStyle(GPSB.el('rect')).backgroundColor, GPSB.el('logo2').querySelector('rect')?.id]);
  })()`);
  check('shapes: changed at runtime (polygon sides, fill colour; an SVG file loaded on demand)', rt === JSON.stringify([8, 'rgb(0, 255, 0)', 's-logo2-other']), rt);
  check('shapes: built page zero console errors', page.errors.length === 0, page.errors.join(' | '));

  const ed = spawn(process.execPath, ['cli.js', 'serve', SH, '--port', String(ED)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  await page.open(`http://127.0.0.1:${ED}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('logo2') && window.document.querySelector('.sc-world iframe.on')`, 8000);
  page.errors.length = 0;
  const e = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    for (let i = 0; i < 50 && !S.S.previewWin; i++) await w(100);
    for (const k of S.PRESET_GROUPS.Shapes) S.create(k);
    for (let i = 0; i < 50 && S.S.previewWin?.document.querySelectorAll('.gpsb-shape').length < 7; i++) await w(100); // star + line on the page, and 5 drawn presets (rectangle and ellipse are CSS)
    const d = S.S.previewWin.document;
    return JSON.stringify([S.PRESET_GROUPS.Shapes.length, d.querySelectorAll('.gpsb-shape').length, d.querySelectorAll('.gpsb-svg').length, !!d.querySelector('.gpsb-svg-empty')]);
  })()`);
  check('editor: Shapes presets create and preview (SVG Image shows a hint until it has a file)', e === JSON.stringify([8, 7, 2, true]), e);
  check('editor: shapes zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

async function auditSection(page) {
  const AU = path.join(ROOT, '.tmp/e2e-audit'), ED = 4229, cfg = path.join(ROOT, '.tmp', 'e2e-config-audit');
  fs.rmSync(AU, { recursive: true, force: true });
  fs.mkdirSync(path.join(AU, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(AU, 'project.json'), JSON.stringify({ name: 'audit' }));
  const r = { anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [0, 0], size: [200, 40], rotation: 0, scale: [1, 1] };
  const n = (id, comps, kids = []) => ({ id, name: id, active: true, rect: r, components: comps, children: kids });
  fs.writeFileSync(path.join(AU, 'pages/index.json'), JSON.stringify(n('root', [{ type: 'Canvas', props: { title: 'Home', description: 'A page.' } }], [
    n('heading', [{ type: 'Text', props: { text: 'Welcome', tag: 'h1' } }]),
    n('pale', [{ type: 'Text', props: { text: 'Hard to read', color: '#cccccc' } }]),
    n('go', [{ type: 'Link', props: { href: 'nowhere' } }], [n('label', [{ type: 'Text', props: { text: 'Pricing' } }])]),
  ])));
  fs.writeFileSync(path.join(AU, 'pages/about.json'), JSON.stringify(n('root2', [{ type: 'Canvas', props: { title: 'About', description: 'About us.' } }], [n('h', [{ type: 'Text', props: { text: 'About', tag: 'h1' } }])])));
  const cli = spawnSync(process.execPath, ['cli.js', 'audit', AU], { cwd: ROOT, encoding: 'utf8' });
  check('audit: gpsb audit lists the problems and exits 1 on errors', cli.status === 1 && /pages\/index\.json › pale: Contrast 1\.6\d:1/.test(cli.stdout) && /go: Link\.href points at "nowhere"/.test(cli.stdout) && /2 error\(s\), 0 warning\(s\)/.test(cli.stdout), cli.stdout + cli.stderr);

  const ed = spawn(process.execPath, ['cli.js', 'serve', AU, '--port', String(ED)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  await page.open(`http://127.0.0.1:${ED}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('pale')`, 8000);
  page.errors.length = 0;
  const e = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms)), rows = () => [...document.querySelectorAll('.aud-row')];
    S.setPage('about');
    document.querySelector('#dock [data-tab=audit]').click();
    for (let i = 0; i < 30 && !rows().length; i++) await w(100);
    const listed = rows().map(r => r.dataset.id).join();
    rows().find(r => r.dataset.id === 'pale').click(); await w(100);
    const jumped = S.S.page + ':' + S.active()?.name;
    S.setProp('pale', 'Text.color', '#333333');
    for (let i = 0; i < 30 && rows().length > 1; i++) await w(100);
    const fixed = rows().map(r => r.dataset.id).join();
    S.undo();
    for (let i = 0; i < 30 && rows().length < 2; i++) await w(100);
    return JSON.stringify([listed, jumped, fixed, rows().length, document.querySelector('.aud-bar .lv span').textContent]);
  })()`);
  check('editor: Audit lists findings, a click selects the object on its page, edits re-check, undo brings it back', e === JSON.stringify(['pale,go', 'index:pale', 'go', 2, '2']), e);
  check('editor: audit zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

async function markdownSection(page) {
  const MD = path.join(ROOT, '.tmp/e2e-markdown'), ED = 4231, cfg = path.join(ROOT, '.tmp', 'e2e-config-markdown');
  fs.rmSync(MD, { recursive: true, force: true });
  for (const d of ['pages', 'content/notes']) fs.mkdirSync(path.join(MD, d), { recursive: true });
  fs.writeFileSync(path.join(MD, 'project.json'), JSON.stringify({ name: 'markdown' }));
  const note = (f, title, date) => fs.writeFileSync(path.join(MD, 'content/notes', f), `---\ntitle: ${title}\ndate: ${date}\n---\nThe body of ${title}.\n`);
  note('first.md', 'First', '2026-01-02'); note('second.md', 'Second', '2026-03-04');
  fs.writeFileSync(path.join(MD, 'content/notes/first.md'), '---\n# keep me\ntitle: First\ndate: 2026-01-02\nsummary: >\n  folded\n  text\n---\nThe body of First.\n');
  const r = { anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [0, 0], size: [400, 60], rotation: 0, scale: [1, 1] };
  const n = (id, comps, kids = []) => ({ id, name: id, active: true, rect: r, components: comps, children: kids });
  fs.writeFileSync(path.join(MD, 'pages/note.json'), JSON.stringify(n('root', [{ type: 'Canvas', props: { title: '{{item.title}}', collection: 'content/notes', sortBy: '-date' } }],
    [n('title', [{ type: 'Text', props: { text: '{{item.title}}', tag: 'h1' } }]), n('body', [{ type: 'Markdown', props: { text: '{{item.body}}' } }])])));
  const ed = spawn(process.execPath, ['cli.js', 'serve', MD, '--port', String(ED)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  await page.open(`http://127.0.0.1:${ED}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('title')`, 8000);
  page.errors.length = 0;
  const h1 = `(async () => { const S = await import('/editor/state.js'); for (let i = 0; i < 50 && !S.S.previewWin?.document.querySelector('h1'); i++) await new Promise(r => setTimeout(r, 100)); return S.S.previewWin.document.querySelector('h1').textContent + '|' + S.S.previewWin.document.querySelector('.gpsb-md')?.textContent.trim(); })()`;
  const before = await page.eval(h1);
  const e = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), F = await import('/editor/fields.js'), { runAudit } = await import('/editor/panels/audit.js');
    return JSON.stringify([S.S.P.content, S.pageItems().map(i => i.slug), F.assetKind('content/notes'), runAudit().filter(f => f.rule === 'missing-asset').length]);
  })()`);
  note('second.md', 'Second, edited', '2026-03-04');
  const after = await page.until(`(async () => { const v = await (${h1}); return v.startsWith('Second, edited') && v; })()`, 6000);
  check('editor: a Markdown collection previews (newest first), is a JSON source in pickers, and reloads when a file changes',
    before === 'Second|The body of Second.' && e === JSON.stringify([{ 'content/notes': 2 }, ['second', 'first'], 'json', 0]) && after === 'Second, edited|The body of Second, edited.', JSON.stringify({ before, e, after }));
  // the Content window edits Markdown items: a changed item is rewritten, an untouched one keeps its file, new ones get a file
  const firstBefore = fs.readFileSync(path.join(MD, 'content/notes/first.md'), 'utf8');
  const saved = await page.eval(`(async () => {
    const S = await import('/editor/state.js');
    S.emit('show-tab', 'content'); await new Promise(r => setTimeout(r, 300));
    const opt = [...document.querySelectorAll('.cnt-col option')].map(o => o.textContent).join();
    S.editContent('content/notes', 'edit', items => { items.find(i => i.slug === 'second').title = 'Second: saved'; items.push({ slug: 'third', title: 'Third', date: '2026-05-06', body: 'New **one**.' }); });
    await S.save();
    return opt + '|' + S.S.dirty.has('content/notes');
  })()`);
  const second = fs.readFileSync(path.join(MD, 'content/notes/second.md'), 'utf8'), third = fs.readFileSync(path.join(MD, 'content/notes/third.md'), 'utf8');
  check('editor: the Content window lists a Markdown collection and saves its items back to their .md files',
    saved === 'content/notes (Markdown) (2)|false' && /title: "Second: saved"/.test(second) && /The body of Second, edited\./.test(second)
      && third === '---\ntitle: Third\ndate: 2026-05-06\n---\nNew **one**.\n' && fs.readFileSync(path.join(MD, 'content/notes/first.md'), 'utf8') === firstBefore,
    JSON.stringify({ saved, second, third }));
  // a saved item: editing its title keeps its slug (its address); editing the slug asks first (links, redirect);
  // saving rewrites only the changed fields; a new item starts as a draft with the fields the page binds
  const flow = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), wait = ms => new Promise(r => setTimeout(r, ms));
    const field = name => [...document.querySelectorAll('.cnt-field')].find(f => f.querySelector('.cnt-lab').textContent.trim() === name)?.querySelector('input, textarea');
    const items = () => S.S.P.json['content/notes'];
    document.querySelector('.cnt-row[data-i="' + items().findIndex(i => i.slug === 'first') + '"]').click(); await wait(100);
    const t = field('Title'); t.value = 'First, renamed'; t.dispatchEvent(new Event('input', { bubbles: true })); await wait(100);
    const slugAfterTitle = items().find(i => i.title === 'First, renamed')?.slug;
    const sl = field('Slug'); sl.value = 'first-renamed'; sl.dispatchEvent(new Event('change', { bubbles: true })); await wait(100);
    const dialog = !!document.querySelector('.pg-win .pg-r'), before = items().find(i => i.title === 'First, renamed').slug;
    document.querySelector('.pg-win .pg-ok').click(); await wait(100);
    const after = items().find(i => i.title === 'First, renamed').slug, redirects = JSON.stringify(S.S.P.project.redirects);
    document.querySelector('.cnt-bar .cnt-btn').click(); await wait(100); // + New
    const fresh = items().at(-1);
    await S.save(); await wait(200);
    return JSON.stringify({ slugAfterTitle, dialog, before, after, redirects, draft: fresh.draft, slug: fresh.slug });
  })()`);
  const renamed = fs.readFileSync(path.join(MD, 'content/notes/first-renamed.md'), 'utf8');
  check('editor: a title edit keeps a saved item\'s slug; a slug edit asks (links, redirect); a new item starts as a draft; saving keeps comments and untouched fields',
    flow === JSON.stringify({ slugAfterTitle: 'first', dialog: true, before: 'first', after: 'first-renamed', redirects: '{"note/first":"note/first-renamed"}', draft: true, slug: 'new-item-4' })
      && renamed === '---\n# keep me\ntitle: First, renamed\ndate: 2026-01-02\nsummary: >\n  folded\n  text\n---\nThe body of First.\n' && !fs.existsSync(path.join(MD, 'content/notes/first.md')),
    JSON.stringify({ flow, renamed }));
  // Undo of a Markdown item edit saves the file back; Content window edits made while playing survive Stop
  const mdUndo = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), wait = ms => new Promise(r => setTimeout(r, ms));
    S.editContent('content/notes', 'edit', items => { items.find(i => i.slug === 'second').title = 'EDITED'; }); await S.save(); await wait(200);
    S.undo(); const dirty = S.S.dirty.has('content/notes'); await S.save(); await wait(200); return dirty;
  })()`);
  const undone = fs.readFileSync(path.join(MD, 'content/notes/second.md'), 'utf8');
  check('editor: Undo of a Markdown item edit marks it unsaved and saving writes the .md back', mdUndo === true && /title: "Second: saved"/.test(undone), JSON.stringify({ mdUndo, undone }));
  const mdPlay = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), wait = ms => new Promise(r => setTimeout(r, ms));
    S.setPlaying(true); S.editContent('content/notes', 'edit play', items => { items.find(i => i.slug === 'second').title = 'In Play'; });
    const name = S.S.P.pages[S.S.page].name; S.edit('Rename', () => { S.S.P.pages[S.S.page].name = 'tried'; }); const count = S.playEditCount();
    S.setPlaying(false); await S.save(); await wait(200);
    return JSON.stringify({ count, page: S.S.P.pages[S.S.page].name === name, title: S.S.P.json['content/notes'].find(i => i.slug === 'second').title });
  })()`);
  const kept = fs.readFileSync(path.join(MD, 'content/notes/second.md'), 'utf8');
  check('editor: Stop undoes page edits made in Play but keeps Content window edits', mdPlay === JSON.stringify({ count: 1, page: true, title: 'In Play' }) && /title: "?In Play"?/.test(kept), JSON.stringify({ mdPlay, kept }));
  // ...and Undo / Redo after Stop don't bring back the data as it was before Play
  const mdHist = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), pg = () => S.S.P.pages[S.S.page];
    const title = () => S.S.P.json['content/notes'].find(i => i.slug === 'second').title, at = () => pg().name + '|' + title();
    const setTitle = t => S.editContent('content/notes', 'edit ' + t, items => { items.find(i => i.slug === 'second').title = t; });
    const ren = n => S.edit('Rename ' + n, () => { pg().name = n; });
    setTitle('PRE'); ren('PrePlay'); S.setPlaying(true); ren('InPlay'); setTitle('PLAY'); S.setPlaying(false);
    const out = [at()];
    S.redo(); out.push(at()); S.undo(); out.push(at()); S.undo(); out.push(at()); S.redo(); out.push(at());
    return JSON.stringify(out);
  })()`);
  check('editor: after Stop keeps a Content edit, Redo brings back the page edit with it, Undo takes it out as its own step', mdHist === JSON.stringify(['PrePlay|PLAY', 'InPlay|PLAY', 'PrePlay|PLAY', 'PrePlay|PRE', 'PrePlay|PLAY']), mdHist);
  check('editor: markdown zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// Repeat.url and GPSB.setItems: live rows rendered like built ones, styled, with their events wired
async function liveSection(page) {
  const LV = path.join(ROOT, '.tmp/e2e-live'), PORT = 4233;
  fs.rmSync(LV, { recursive: true, force: true });
  for (const d of ['pages', 'assets/data', 'public/api']) fs.mkdirSync(path.join(LV, d), { recursive: true });
  fs.writeFileSync(path.join(LV, 'project.json'), JSON.stringify({ name: 'live' }));
  fs.writeFileSync(path.join(LV, 'assets/data/items.json'), JSON.stringify([{ name: 'Built' }]));
  fs.writeFileSync(path.join(LV, 'assets/data/none.json'), '[]');
  fs.writeFileSync(path.join(LV, 'public/api/items.json'), JSON.stringify({ list: [{ name: 'Live B' }, { name: 'Live A' }, { name: 'Live C' }] }));
  const rt = (y, w = 300) => ({ anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [0, y], size: [w, 40], rotation: 0, scale: [1, 1] });
  const n = (id, comps, kids = [], y = 0) => ({ id, name: id, active: true, rect: rt(y), components: comps, children: kids });
  const row = p => n(p + 'row', [{ type: 'Button', props: { onClick: [{ target: 'flag', call: 'setActive', arg: 'toggle' }] } }], [n(p + 'label', [{ type: 'Text', props: { text: '{{item.name}}' } }])]);
  const list = (id, src, y) => n(id, [{ type: 'VerticalLayoutGroup', props: {} }, { type: 'Repeat', props: { source: src, url: 'api/items.json', path: 'list', sortBy: 'name', limit: 2 } }], [row(id)], y);
  fs.writeFileSync(path.join(LV, 'pages/index.json'), JSON.stringify(n('root', [{ type: 'Canvas', props: { title: 'Live' } }],
    [list('one', 'data/items.json', 0), list('two', 'data/none.json', 200), { ...n('flag', [{ type: 'Text', props: { text: 'flag' } }], [], 400), active: false }])));
  const b = spawnSync(process.execPath, ['cli.js', 'build', LV], { cwd: ROOT, encoding: 'utf8' });
  if (b.status) throw new Error(b.stderr);
  cleanups.push(await serveDir(path.join(LV, 'dist'), PORT));
  page.errors.length = 0;
  await page.open(`http://127.0.0.1:${PORT}/index.html`);
  const rows = id => `[...document.querySelectorAll('[data-gpsb="${id}"] > [data-gpsb]')].map(e => e.innerText.trim()).join(',')`;
  const got = await page.until(`${rows('one')} === 'Live A,Live B' && ${rows('two')} === 'Live A,Live B' && 'ok'`, 6000).catch(() => null);
  const width = await page.eval(`getComputedStyle(document.querySelector('[data-gpsb="two"] > [data-gpsb]')).width`);
  await page.eval(`document.querySelector('[data-gpsb="two"] > [data-gpsb]').click()`);
  const flag = await page.eval(`getComputedStyle(GPSB.el('flag')).display`);
  const set = await page.eval(`(GPSB.setItems('one', [{ name: 'Z' }]), ${rows('one')})`);
  check('live data: Repeat.url replaces the built rows (sorted, limited), empty-at-build rows are styled, events work, setItems', got === 'ok' && width === '300px' && flag !== 'none' && set === 'Z',
    JSON.stringify({ got, one: await page.eval(rows('one')), two: await page.eval(rows('two')), width, flag, set }));
  // data from an API is text: a payload in it stays text, nothing runs
  const xss = await page.eval(`(window.__x = 0, GPSB.setItems('one', [{ name: '<img src=x onerror="window.__x=1"><script>window.__x=1</script>' }]),
    new Promise(r => setTimeout(() => r([${rows('one')}, document.querySelectorAll('[data-gpsb="one"] img, [data-gpsb="one"] script').length, window.__x].join('|')), 300)))`);
  check('live data: setItems inserts values as text (no markup, no script)', xss === '<img src=x onerror="window.__x=1"><script>window.__x=1</script>|0|0', xss);
  check('live data zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// pages: New Page starts with the Header/Footer prefabs; Rename updates links; Delete lists links and points them elsewhere
async function pagesSection(page) {
  const PG = path.join(ROOT, '.tmp/e2e-pages'), ED = 4235, cfg = path.join(ROOT, '.tmp', 'e2e-config-pages');
  fs.rmSync(PG, { recursive: true, force: true });
  spawnSync(process.execPath, ['cli.js', 'new', PG, '--template', 'business'], { cwd: ROOT });
  const hf = path.join(PG, 'prefabs/Header.prefab.json'); // listed links (not *), so they have to follow
  fs.writeFileSync(hf, fs.readFileSync(hf, 'utf8').replace('"items": "*"', '"items": "Home | index\\nAbout | about\\nContact | contact"'));
  const ed = spawn(process.execPath, ['cli.js', 'serve', PG, '--port', String(ED)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  await page.open(`http://127.0.0.1:${ED}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('Header')`, 8000);
  page.errors.length = 0;
  const r = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), P = await import('/editor/pages.js');
    S.newPage('services');
    const kids = S.root().children.map(c => c.prefab ?? c.name).join();
    S.renamePage('about', 'company/about');
    const toAbout = S.retargetPageLinks('company/about', '', { dry: true }).length;
    P.deletePage('contact');
    await new Promise(r => setTimeout(r, 100));
    const listed = document.querySelectorAll('.pg-links li').length;
    document.querySelector('.pg-to').value = 'index';
    document.querySelector('.pg-ok').click();
    const left = S.retargetPageLinks('contact', '', { dry: true }).length;
    await S.save();
    return JSON.stringify({ kids, toAbout, listed, left, pages: Object.keys(S.S.P.pages).sort() });
  })()`);
  const v = JSON.parse(r), header = fs.readFileSync(hf, 'utf8');
  check('editor: New Page has the Header and Footer prefabs; Rename and Delete update the links (Delete lists them first)',
    v.kids === 'Header,Section,Footer' && v.toAbout >= 3 && v.listed >= 3 && v.left === 0 && v.pages.join() === 'company/about,index,services'
      && fs.existsSync(path.join(PG, 'pages/company/about.json')) && !fs.existsSync(path.join(PG, 'pages/contact.json')) && /About \| company\/about\\nContact \| index/.test(header), r + header.match(/"items": "[^"]*"/)?.[0]);
  const audit = spawnSync(process.execPath, ['cli.js', 'audit', PG], { cwd: ROOT, encoding: 'utf8' });
  check('pages: the edited site has no broken links', !/broken-link/.test(audit.stdout), audit.stdout);
  check('editor: pages zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// static file server for a built site -> cleanup function
async function serveDir(dir, port) {
  const s = http.createServer((req, res) => {
    let f = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); // folder URLs, as static hosts serve them
    if (!f.startsWith(dir + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f).slice(1)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => s.listen(port, '127.0.0.1', r));
  return () => s.close();
}

// minimal CDP client (same approach as test/browser.js)
async function chrome(W = 1440, H = 900) {
  const bin = [process.env.CHROME, '/usr/bin/google-chrome', '/snap/bin/chromium', '/usr/bin/chromium'].find(f => f && fs.existsSync(f));
  if (!bin) throw new Error('no chrome found');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gpsb-e2e-'));
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(bin, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
  cleanups.push(() => { proc.kill('SIGKILL'); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(100);
    target = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null);
  }
  if (!target) throw new Error('chrome did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let n = 0;
  const pending = new Map(), page = { errors: [] };
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    // leaving an editor with unsaved changes after real input asks "Leave site?": leave (it would block the test)
    if (m.method === 'Page.javascriptDialogOpening') { send('Page.handleJavaScriptDialog', { accept: true }); return; }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      page.errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '));
    else if (m.method === 'Runtime.exceptionThrown') page.errors.push('exception: ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
    // (Chrome's notice when a test leaves an editor with unsaved changes is not a page error)
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon\.ico/.test(m.params.entry.url ?? '') && !/'beforeunload' confirmation/.test(m.params.entry.text))
      page.errors.push(`log: ${m.params.entry.text} ${m.params.entry.url ?? ''}`);
  });
  const send = (method, params = {}) => new Promise(r => { const i = ++n; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  page.eval = async expr => {
    const r = (await send('Runtime.evaluate', { expression: `(async () => (${expr}))()`, awaitPromise: true, returnByValue: true })).result;
    if (r?.exceptionDetails) throw new Error(`eval failed: ${expr}\n${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r?.result?.value;
  };
  page.open = async url => {
    page.errors = [];
    const loaded = new Promise(r => { const f = e => { if (JSON.parse(e.data).method === 'Page.loadEventFired') { ws.removeEventListener('message', f); r(); } }; ws.addEventListener('message', f); });
    await send('Page.navigate', { url });
    await Promise.race([loaded, sleep(10000)]);
  };
  // a real mouse (pointer events with trusted coordinates): type mousePressed | mouseMoved | mouseReleased
  page.mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  page.resize = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  page.until = async (expr, ms = 8000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) { const v = await page.eval(expr).catch(() => null); if (v) return v; }
    return null;
  };
  page.send = send;
  return page;
}

// ease of use in the editor, on the landing template: where Add puts things and how they look, reordering laid-out
// objects in the Scene, the Inspector's shortcuts for buttons, folded layout plumbing and grouped "set by" notes
async function uxSection(page) {
  const UX = path.join(ROOT, '.tmp/e2e-ux'), ED = 4239, cfg = path.join(ROOT, '.tmp', 'e2e-config-ux');
  fs.rmSync(UX, { recursive: true, force: true });
  spawnSync(process.execPath, ['cli.js', 'new', UX, '--template', 'landing'], { cwd: ROOT });
  const ed = spawn(process.execPath, ['cli.js', 'serve', UX, '--port', String(ED)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => ed.kill());
  await new Promise((ok, err) => { ed.stdout.on('data', d => /editor:/.test(d) && ok()); ed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  await page.open(`http://127.0.0.1:${ED}/editor/`);
  await page.until(`document.querySelector('[data-panel=hierarchy]')?.innerText.includes('Footer')`, 8000);
  await page.until(`import('/editor/state.js').then(S => !!S.S.previewWin?.GPSB)`, 8000);
  await sleep(500);
  page.errors.length = 0;
  // opening: the sections folded in the Hierarchy, a 1440x900 page whose width fills the Scene, remembered per project
  const opening = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), H = document.querySelector('[data-panel=hierarchy]').innerText;
    const f = [...document.querySelectorAll('iframe[title=Preview]')].find(f => f.contentWindow === S.S.previewWin), v = document.querySelector('.sc-view').getBoundingClientRect(), r = f.getBoundingClientRect();
    return JSON.stringify({ res: S.S.resolution, sections: ['Header', 'Hero', 'Pricing', 'Footer'].every(n => H.includes(n)), folded: !H.includes('Eyebrow'), fill: r.width / v.width, top: r.top - v.top, zoom: document.querySelector('.sc-zoom').options[0].text });
  })()`));
  const actsShown = await page.eval(`getComputedStyle(document.querySelector('#status .acts')).display`);
  check('ux: the status bar has no Open site / Show folder before a build', actsShown === 'none', actsShown);
  check('ux: a project opens calmly: sections folded in the Hierarchy, 1440x900 (1280x720 on a small screen), the page width fitting the Scene', ['[1440,900]', '[1280,720]'].includes(JSON.stringify(opening.res)) && opening.sections && opening.folded && opening.fill > 0.85 && opening.fill <= 1 && opening.top < 60, JSON.stringify(opening));
  await page.eval(`(document.querySelector('.sc-zoom').value = '1', document.querySelector('.sc-zoom').dispatchEvent(new Event('change')), 0)`);
  await sleep(500);
  await page.open(`http://127.0.0.1:${ED}/editor/`);
  await page.until(`import('/editor/state.js').then(S => !!S.S.previewWin?.GPSB)`, 8000); await sleep(500);
  const zoomBack = await page.eval(`document.querySelector('.sc-zoom').options[0].text`);
  check('ux: the Scene reopens at the zoom it was left at (per project)', zoomBack === '100%', zoomBack);
  // Edit has Cut / Copy / Paste; the add menu is called Object; Build offers Open site / Show folder and says nothing about saving nothing
  const menus = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    const bar = [...document.querySelectorAll('.menubar [data-menu]')].map(b => b.dataset.menu);
    const eb = document.querySelector('.menubar [data-menu=Edit]'); eb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await w(100);
    const edit = [...document.querySelectorAll('.menu > div')].map(x => x.textContent.trim());
    eb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await w(100);
    let logo; for (const [n] of S.walk(S.root())) if (!logo && n.name === 'Hero') logo = n;
    const before = S.root().children.length; S.select(logo.id); S.emit('clip', 'copy'); await w(50); S.emit('clip', 'paste'); await w(300);
    const pasted = S.root().children.length - before; S.undo();
    const logs = []; S.on('log', e => logs.push(e.msg));
    await S.save(); await S.build(); await w(300);
    const acts = document.querySelector('#status .acts');
    const site = await fetch('/preview/index.html').then(r => r.status);
    return JSON.stringify({ bar, edit: ['Cut', 'Copy', 'Paste'].every(l => edit.some(x => x.startsWith(l))), pasted, saved0: logs.some(l => /Saved 0/.test(l)), acts: acts && !acts.hidden && acts.textContent, site });
  })()`));
  check('ux: Edit menu has Cut / Copy / Paste (they work); the add menu is "Object"; Build offers Open site / Show folder; no "Saved 0 file(s)"',
    menus.bar.includes('Object') && !menus.bar.includes('WebObject') && menus.edit && menus.pasted === 1 && !menus.saved0 && /Open site.*Show folder/.test(menus.acts) && menus.site === 200, JSON.stringify(menus));
  // a prefab's Inspector: Can be spawned from scripts (project.json spawnable)
  const spawnUI = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    S.emit('asset-select', 'prefabs/Header.prefab.json'); await w(300);
    const box = document.querySelector('.as-spawn input'); if (!box) return 'no checkbox';
    box.click(); const on = JSON.stringify(S.S.P.project.spawnable); box.click();
    return on + '|' + JSON.stringify(S.S.P.project.spawnable ?? null);
  })()`);
  check('ux: a prefab\'s Inspector has "Can be spawned from scripts" (project.json spawnable)', spawnUI === '["Header"]|null', spawnUI);
  await page.eval(`import('/editor/state.js').then(S => { S.emit('asset-select', null); S.select([]); })`);
  await sleep(200);
  // Add with nothing selected: into the section in view (the Hero), never after the Footer; themed; shown
  const add = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    let revealed = null; S.on('reveal', id => { revealed = id; });
    S.select([]); const t = S.create('Text');
    S.select([]); const b = S.create('Button');
    S.select([]); const p = S.create('Panel');
    await w(600);
    const last = S.root().children.at(-1).name;
    return JSON.stringify({ tp: S.parentOf(t.id).name, bp: S.parentOf(b.id).name, last, text: t.components[0].props, label: b.children[0]?.components[0].props.text,
      panel: p.components[0].props.color, revealed: revealed === p.id, shown: S.S.previewWin.GPSB.el(b.id)?.textContent.trim() });
  })()`));
  check('ux: Add with nothing selected goes into the section in view (its text column; a Button joins the button row; not after the Footer), is themed (the Lead next to it lends its look; $surface) and revealed',
    add.tp === 'Intro' && add.bp === 'Buttons' && add.last === 'Footer' && add.text.textStyle === 'lead' && add.text.color === '$muted' && add.label === 'Button' && add.shown === 'Button' && add.panel === '$surface' && add.revealed, JSON.stringify(add));
  // a sibling made the same way lends its look; Add Component > Button on an empty object brings a label
  const twin = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js');
    const g = S.root().children.find(c => c.name === 'Hero'), a = S.create('Text', g.id, { nest: true });
    S.setProp(a.id, 'Text.color', '#ff0000');
    const b = S.create('Text', g.id, { nest: true });
    const e = S.create('Create Empty', g.id, { nest: true }); S.addComponent(e.id, 'Button');
    return JSON.stringify({ color: b.components[0].props.color, label: S.node(e.id).children.map(c => c.components[0]?.props.text) });
  })()`));
  check('ux: a new object copies a same-kind sibling\'s look; Add Component > Button on an empty object adds a label', twin.color === '#ff0000' && JSON.stringify(twin.label) === '["Button"]', JSON.stringify(twin));
  // drag a laid-out object in the Scene: it reorders (an insertion line shows where), in place of moving
  await page.eval(`import('/editor/state.js').then(S => { S.undo(); S.undo(); S.undo(); S.undo(); S.undo(); S.undo(); S.undo(); })`);
  await sleep(800);
  const ids = JSON.parse(await page.eval(`(async () => { const S = await import('/editor/state.js'); let g; for (const [n] of S.walk(S.root())) if (!g && n.name === 'Intro') g = n; S.select(g.id); S.emit('frame'); S.select(g.children[0].id); return JSON.stringify({ g: g.id, kids: g.children.map(c => c.id) }); })()`));
  await sleep(300);
  const box = id => page.eval(`(async () => { const S = await import('/editor/state.js'), f = [...document.querySelectorAll('iframe')].find(f => f.contentWindow === S.S.previewWin), fr = f.getBoundingClientRect(), k = fr.width / f.offsetWidth, r = f.contentWindow.GPSB.el(${JSON.stringify(id)}).getBoundingClientRect(); return [fr.left + (r.left + r.width / 2) * k, fr.top + r.top * k, r.height * k]; })()`);
  const [ax, ay, ah] = await box(ids.kids[0]), [, cy, ch] = await box(ids.kids[2]);
  await page.mouse('mousePressed', ax, ay + ah / 2);
  for (let i = 1; i <= 8; i++) await page.mouse('mouseMoved', ax, ay + ah / 2 + (cy + ch * 0.8 - ay - ah / 2) * i / 8);
  await sleep(150);
  const line = await page.eval(`!!document.querySelector('.sc-ov .ins') && !!document.querySelector('.sc-ov .drop')`);
  await page.mouse('mouseReleased', ax, cy + ch * 0.8);
  await sleep(300);
  const order = await page.eval(`import('/editor/state.js').then(S => JSON.stringify(S.node(${JSON.stringify(ids.g)}).children.map(c => c.id)))`);
  const want = JSON.stringify([ids.kids[1], ids.kids[2], ids.kids[0], ...ids.kids.slice(3)]);
  check('ux: dragging an object a layout group places reorders it in the Scene (insertion line and group outline while dragging)', line && order === want, JSON.stringify({ line, order, want }));
  // the Inspector: a button made of parts shows Label / Href / Colour / On Click first; layout plumbing starts folded;
  // the notes of fields a parent layout or a text style sets are one line per section; Weight is greyed by a text style
  const insp = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    let b, t; for (const [n] of S.walk(S.root())) { if (!b && n.name === 'Get started') b = n; if (!t && n.name === 'Eyebrow') t = n; }
    S.select(b.id); await w(400);
    const I = document.querySelector('[data-panel=inspector]'), secs = () => [...I.querySelectorAll('.sec')].map(s => s.querySelector('.sec-t').textContent + (s.classList.contains('open') ? '+' : '-'));
    const q0 = [...I.querySelectorAll('.sec')][0], first = { secs: secs(), quick: [...q0.querySelectorAll('.f-lab, .ev-head')].map(l => l.textContent.trim()) };
    S.select(t.id); await w(400);
    const sums = [...I.querySelectorAll('.in-drvsum')].map(x => x.textContent), notes = I.querySelectorAll('.in-driven:not([hidden])').length;
    const weight = [...I.querySelectorAll('.f-lab')].find(l => l.textContent.trim() === 'Weight')?.parentElement.classList.contains('driven');
    return JSON.stringify({ ...first, sums, notes, weight });
  })()`));
  check('ux: Inspector: a button\'s Label / Href / Colour / On Click first, layout plumbing folded, one "set by" line per section, Weight greyed by its text style',
    insp.secs[0] === 'Button+' && ['Label', 'Href', 'Colour', 'On Click'].every(l => insp.quick.some(q => q.startsWith(l)))
      && insp.secs.includes('Horizontal Layout Group-') && insp.secs.includes('Content Size Fitter-') && insp.secs.includes('Image+')
      && insp.sums.some(x => /set by parent's Vertical Layout Group/.test(x)) && insp.sums.some(x => /Weight.*set by text style/.test(x)) && insp.weight === true, JSON.stringify(insp));
  // round 2: the Link a quick section edits is one folded line ("edited above")
  const linkFold = await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    let b; for (const [n] of S.walk(S.root())) if (!b && n.name === 'Get started') b = n;
    S.select(b.id); await w(300);
    const s = [...document.querySelectorAll('[data-panel=inspector] .sec')].find(x => x.querySelector('.sec-t').textContent === 'Link');
    return s ? (s.classList.contains('open') ? 'open' : 'folded') + '|' + (s.querySelector('.sec-hint')?.textContent ?? '') : 'none';
  })()`);
  check('ux: a button\'s Link component starts folded, marked "edited above" (no duplicate On Click)', linkFold === 'folded|edited above', linkFold);

  // a click on a button's label selects the button; a second click gets the label; the Inspector says whose part it is
  await page.eval(`import('/editor/state.js').then(S => { let b; for (const [n] of S.walk(S.root())) if (!b && n.name === 'Get started') b = n; S.select([]); S.emit('reveal', b.id); })`);
  await sleep(900);
  const lab = JSON.parse(await page.eval(`(async () => { const S = await import('/editor/state.js'); let b; for (const [n] of S.walk(S.root())) if (!b && n.name === 'Get started') b = n; const l = b.children[0]; const f = [...document.querySelectorAll('iframe')].find(f => f.contentWindow === S.S.previewWin), fr = f.getBoundingClientRect(), k = fr.width / f.offsetWidth, r = f.contentWindow.GPSB.el(l.id).getBoundingClientRect(); S.select([]); return JSON.stringify({ b: b.id, l: l.id, x: fr.left + (r.left + r.width / 2) * k, y: fr.top + (r.top + r.height / 2) * k }); })()`));
  const click = async () => { await page.mouse('mousePressed', lab.x, lab.y); await page.mouse('mouseReleased', lab.x, lab.y); await sleep(250); };
  await click();
  const first = await page.eval(`import('/editor/state.js').then(S => S.S.selection.join())`);
  await sleep(400);
  await click();
  const second = await page.eval(`import('/editor/state.js').then(S => S.S.selection.join())`);
  await sleep(300);
  const part = await page.eval(`document.querySelector('[data-panel=inspector] .in-part')?.textContent ?? ''`);
  check('ux: a click on a button\'s label selects the whole button; clicking again selects the label ("Part of button … Select")',
    first === lab.b && second === lab.l && /Part of button Get started/.test(part), JSON.stringify({ first, second, want: [lab.b, lab.l], part }));

  // prefab overrides: a blue bar in the Hierarchy, an Overrides (n) list with Apply / Revert per change, Apply undoable,
  // the editor's own dialog (never the browser's confirm)
  const pf = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    window.confirm = () => { throw new Error('native confirm'); };
    const hdr = S.root().children.find(c => c.prefab === 'Header'); let logo, label;
    for (const [n] of S.walk(hdr)) { if (n.name === 'Logo') logo = n; if (n.name === 'Label') label = n; }
    S.setProp(logo.id, 'Text.text', 'Acme'); S.setProp(label.id, 'Text.text', 'Join');
    S.select(logo.id); await w(300);
    const bar = !!document.querySelector('.hier-tree .row.pfo[data-id="' + hdr.id + '"]');
    const btn = [...document.querySelectorAll('.in-prefab .btn')].find(b => b.textContent.startsWith('Overrides')), btnText = btn?.textContent;
    btn.click(); await w(150);
    const items = [...document.querySelectorAll('.pf-ovr-it')].map(x => x.querySelector('.pf-ovr-n').textContent);
    document.querySelector('.pf-ovr-it[data-key$="|Text.text"] .pf-ovr-app').click(); await w(200); // the first: Logo
    const applied = JSON.stringify(S.S.P.prefabs.Header).includes('"Acme"'), left = Object.keys(S.root().children.find(c => c.prefab === 'Header').prefabOverrides ?? {}).length;
    S.undo(); await w(200);
    const undone = !JSON.stringify(S.S.P.prefabs.Header).includes('"Acme"') && Object.keys(S.root().children.find(c => c.prefab === 'Header').prefabOverrides ?? {}).length === 2;
    S.redo(); await w(200);
    const redone = JSON.stringify(S.S.P.prefabs.Header).includes('"Acme"');
    // Apply All through the editor's dialog
    S.select(logo.id); await w(200);
    [...document.querySelectorAll('.in-prefab .btn')].find(b => b.textContent.startsWith('Overrides')).click(); await w(150);
    [...document.querySelectorAll('.pf-ovr-f .btn')].find(b => b.textContent === 'Apply All').click(); await w(150);
    const dlg = document.querySelector('.prefs-overlay.ask')?.textContent ?? '';
    document.querySelector('.ask-ok').click(); await w(200);
    const all = JSON.stringify(S.S.P.prefabs.Header).includes('"Join"') && !S.root().children.find(c => c.prefab === 'Header').prefabOverrides;
    const barGone = !document.querySelector('.hier-tree .row.pfo');
    await w(100); // nothing changed now: a part shows no "Overrides (0)", the instance root a greyed one
    const ovrBtn = () => [...document.querySelectorAll('.in-prefab .btn')].find(b => b.textContent.startsWith('Overrides'));
    S.select(logo.id); await w(200); const partNone = !ovrBtn();
    S.select(hdr.id); await w(200); const rootOff = !!ovrBtn()?.disabled;
    S.undo(); S.undo(); S.undo(); S.undo(); await w(200);
    const clean = !JSON.stringify(S.S.P.prefabs.Header).includes('"Acme"') && !JSON.stringify(S.S.P.prefabs.Header).includes('"Join"');
    return JSON.stringify({ bar, btnText, items, applied, left, undone, redone, dlg: /Apply 1 change/.test(dlg), all, barGone, clean, partNone, rootOff });
  })()`));
  check('ux: prefab overrides: blue bar on the instance, Overrides (2) with per-change Apply, Apply is undoable, Apply All asks in the editor\'s own dialog; no Overrides (0) on parts',
    pf.bar && pf.btnText?.startsWith('Overrides (2)') && pf.items.length === 2 && pf.items.some(i => /Logo › Text.text "Acme"/.test(i)) && pf.applied && pf.left === 1
      && pf.undone && pf.redone && pf.dlg && pf.all && pf.barGone && pf.clean && pf.partNone && pf.rootOff, JSON.stringify(pf));

  // a phone breakpoint: the page is not blown up past 100%; a greyed field shows the value that applies
  const phone = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    S.setBreakpoint('Phone'); await w(1200);
    const zoom = document.querySelector('.sc-zoom').options[0].text, res = S.S.resolution.join('x');
    let t; for (const [n] of S.walk(S.root())) if (!t && n.name === 'Eyebrow') t = n;
    S.select(t.id); await w(400);
    const size = [...document.querySelectorAll('[data-panel=inspector] .f-lab')].find(l => l.textContent.trim() === 'Size')?.parentElement;
    const eff = size?.querySelector('.in-eff')?.textContent, title = size?.title, hidden = size && getComputedStyle(size.querySelector('input')).color;
    S.setBreakpoint(null); await w(800);
    return JSON.stringify({ zoom, res, eff, title, hidden });
  })()`));
  check('ux: phone view fits at no more than 100%; a greyed Size shows only the value that applies, with its source (13 (text style eyebrow)); the stored one on hover',
    parseInt(phone.zoom) <= 100 && /^\d+x/.test(phone.res) && +phone.res.split('x')[0] <= 600 && phone.eff === '13 (text style eyebrow)' && /13 \(text style eyebrow\) · stored value 24/.test(phone.title) && phone.hidden === 'rgba(0, 0, 0, 0)', JSON.stringify(phone));

  // one-click animation effects: clip + keys + Animator (+ Canvas Group), one undo step
  const fx = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    let t; for (const [n] of S.walk(S.root())) if (!t && n.name === 'Headline') t = n;
    S.select(t.id); S.emit('show-tab', 'animation'); await w(300);
    const btns = [...document.querySelectorAll('[data-fx]')].map(b => b.dataset.fx);
    document.querySelector('[data-fx="Slide up"]').click(); await w(300);
    const n = S.node(t.id), a = n.components.find(c => c.type === 'Animator')?.props, clip = S.S.P.clips[a?.clips?.[0]];
    const out = { btns, playOn: a?.playOn, loop: clip?.loop, tracks: clip?.tracks.map(x => x.prop), cg: n.components.some(c => c.type === 'CanvasGroup'), panel: !!document.querySelector('.panel.anim [data-a=clip]') };
    S.undo(); await w(200);
    out.undone = !S.node(t.id).components.some(c => c.type === 'Animator' || c.type === 'CanvasGroup') && !Object.keys(S.S.P.clips).some(k => k.includes('Slide up'));
    S.emit('show-tab', 'project');
    return JSON.stringify(out);
  })()`));
  check('ux: Animation › Slide up makes the clip (alpha + position keys, no loop), a Canvas Group and an Animator that plays when visible, in one undo step',
    fx.btns.join() === 'Fade in,Slide up,Zoom in,Pulse' && fx.playOn === 'visible' && fx.loop === false && fx.tracks.join() === 'CanvasGroup.alpha,rect.pos' && fx.cg && fx.panel && fx.undone, JSON.stringify(fx));

  // Package Manager: what packages are, and a Featured list before searching
  const pm = JSON.parse(await page.eval(`(async () => {
    const P = await import('/editor/packages.js'), w = ms => new Promise(r => setTimeout(r, ms));
    P.openPackageManager('registry'); await w(200);
    const out = { what: document.querySelector('.pm-what')?.textContent ?? '', featured: [...document.querySelectorAll('.pm-row .pm-name')].map(e => e.textContent), adds: document.querySelectorAll('.pm-row .pm-badge.adds').length };
    document.querySelector('.pm-win .prefs-x').click();
    return JSON.stringify(out);
  })()`));
  check('ux: Package Manager explains what packages are and starts the registry tab with a Featured list (with what each adds)',
    /JavaScript libraries/.test(pm.what) && pm.featured.includes('canvas-confetti') && pm.featured.length >= 6 && pm.adds >= 6, JSON.stringify(pm));
  // the gradient editor: a colour becomes a two-colour gradient (the second clearly different); a bar with a handle per
  // stop: click to add one, drag a handle along to move it, off the bar to remove it; direction presets; the field's label
  const gr0 = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    let t; for (const [n] of S.walk(S.root())) if (!t && n.components?.some(c => c.type === 'Image') && !n.components.some(c => c.type === 'Button')) t = n;
    S.select(t.id); await w(300);
    window.__gid = t.id; window.__gval = () => S.node(t.id).components.find(c => c.type === 'Image').props.color;
    const before = window.__gval(), g = document.querySelector('.f-color.with-grad .f-grad'); g.click(); await w(200);
    const r = document.querySelector('.g-bar').getBoundingClientRect();
    return JSON.stringify({ before, after: window.__gval(), label: g.closest('.f-color').querySelector('.hex').value, handles: document.querySelectorAll('.g-h').length, bar: { x: r.x, y: r.y, w: r.width, h: r.height } });
  })()`));
  const mouse = async (type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const { bar } = gr0;
  await mouse('mousePressed', bar.x + bar.w / 2, bar.y + bar.h / 2); await mouse('mouseReleased', bar.x + bar.w / 2, bar.y + bar.h / 2); await sleep(150);
  const added = await page.eval(`window.__gval()`);
  const hd = JSON.parse(await page.eval(`JSON.stringify((r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(document.querySelectorAll('.g-h')[1].getBoundingClientRect()))`));
  await mouse('mousePressed', hd.x, hd.y); await mouse('mouseMoved', hd.x + 20, hd.y); await mouse('mouseMoved', hd.x + 40, hd.y); await mouse('mouseReleased', hd.x + 40, hd.y); await sleep(150);
  const moved = await page.eval(`window.__gval()`);
  const hd2 = JSON.parse(await page.eval(`JSON.stringify((r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(document.querySelectorAll('.g-h')[1].getBoundingClientRect()))`));
  await mouse('mousePressed', hd2.x, hd2.y); await mouse('mouseMoved', hd2.x, hd2.y + 40); await mouse('mouseMoved', hd2.x, hd2.y + 80); await mouse('mouseReleased', hd2.x, hd2.y + 80); await sleep(150);
  const gr = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    const removed = window.__gval();
    document.querySelector('.g-dirs button[title=Diagonal]').click(); await w(50); const diag = window.__gval();
    document.querySelector('.g-dirs button[title=Radial]').click(); await w(50); const radial = window.__gval();
    S.undo(); await w(250); // the editor stays open (or comes back) on the same field, showing the undone value
    const pop = document.querySelector('.g-pop'), afterUndo = { open: !!pop, type: pop?.querySelector('.g-head select')?.value, angle: pop?.querySelector('.g-head .num')?.value, value: window.__gval() };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); document.querySelector('.g-pop')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    for (let i = 0; i < 8 && window.__gval() !== ${JSON.stringify(gr0.before)}; i++) { S.undo(); await w(80); }
    return JSON.stringify({ removed, diag, radial, afterUndo, restored: window.__gval() === ${JSON.stringify(gr0.before)} });
  })()`));
  const stops = v => v.slice(v.indexOf('(') + 1, -1).split(', ').slice(1).map(x => x.split(' ')[0]); // the stops' colours (no commas inside them here)
  check('ux: gradient editor: a colour becomes two distinct stops, "Gradient · 2 stops"; the bar adds (blended colour), moves and removes stops; Diagonal / Radial presets; undo keeps it open, up to date',
    gr0.handles === 2 && stops(gr0.after).length === 2 && stops(gr0.after)[0] !== stops(gr0.after)[1] && gr0.label === 'Gradient · 2 stops'
      && stops(added).length === 3 && !stops(gr0.after).includes(stops(added)[1]) && / 50%/.test(added) && / (6\d|7\d)%/.test(moved)
      && stops(gr.removed).length === 2 && /^linear-gradient\(135deg/.test(gr.diag) && /^radial-gradient\(circle/.test(gr.radial) && gr.restored,
    JSON.stringify({ gr0, added, moved, gr }));
  // prompts are the editor's own dialog (the desktop app has no window.prompt): Create Prefab… asks for the name
  const pd = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), T = await import('/editor/panels/toolbar.js'), w = ms => new Promise(r => setTimeout(r, ms));
    window.prompt = () => { throw new Error('native prompt'); };
    let t; for (const [n] of S.walk(S.root())) if (!t && n.name === 'Headline') t = n;
    T.prefabItems(t).find(i => i.label === 'Create Prefab…').action(); await w(150);
    const inp = document.querySelector('.prefs-overlay.ask .ask-in'), shown = inp?.value, title = document.querySelector('.prefs-overlay.ask header b')?.textContent;
    inp.value = 'Dialog Prefab'; inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await w(400);
    const made = !!S.S.P.prefabs?.['Dialog Prefab'], closed = !document.querySelector('.prefs-overlay.ask');
    for (let i = 0; i < 4 && S.S.P.prefabs?.['Dialog Prefab']; i++) { S.undo(); await w(150); }
    return JSON.stringify({ shown, title, made, closed, undone: !S.S.P.prefabs?.['Dialog Prefab'] });
  })()`));
  check('ux: Create Prefab… asks for the name in the editor\'s own dialog (no window.prompt), Enter creates it',
    pd.shown === 'Headline' && pd.title === 'Create Prefab' && pd.made && pd.closed, JSON.stringify(pd));
  check('ux: zero console errors', page.errors.length === 0, page.errors.join(' | '));

  // writing posts (blog template): + New puts the cursor in Title; Maximize gives room; drafts are badged in the Scene
  const BL = path.join(ROOT, '.tmp/e2e-ux-blog'), BED = 4240;
  fs.rmSync(BL, { recursive: true, force: true });
  spawnSync(process.execPath, ['cli.js', 'new', BL, '--template', 'blog'], { cwd: ROOT });
  const bed = spawn(process.execPath, ['cli.js', 'serve', BL, '--port', String(BED)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GPSB_CONFIG_DIR: cfg } });
  cleanups.push(() => bed.kill());
  await new Promise((ok, err) => { bed.stdout.on('data', d => /editor:/.test(d) && ok()); bed.on('exit', c => err(new Error(`editor exited ${c}`))); });
  await page.open(`http://127.0.0.1:${BED}/editor/`);
  await page.until(`import('/editor/state.js').then(S => !!S.S.previewWin?.GPSB)`, 8000); await sleep(500);
  page.errors.length = 0;
  const posts = JSON.parse(await page.eval(`(async () => {
    const S = await import('/editor/state.js'), w = ms => new Promise(r => setTimeout(r, ms));
    S.emit('show-tab', 'content'); await w(300);
    const C = document.querySelector('.panel.cnt');
    C.querySelector('.cnt-bar .cnt-btn').click(); await w(300); // + New
    const focus = document.activeElement?.closest('.cnt-field')?.dataset.f;
    C.querySelector('.cnt-big').click(); await w(100);
    const big = C.classList.contains('cnt-max'), tall = C.querySelector('.cnt-field.long textarea')?.offsetHeight ?? 0;
    C.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await w(100);
    await w(800);
    const badges = S.S.previewWin.document.querySelectorAll('[data-gpsb-draft]').length;
    return JSON.stringify({ focus, big, tall: tall > 300, restored: !C.classList.contains('cnt-max'), badges });
  })()`));
  check('ux: posts: + New focuses Title, Maximize gives a tall Body (Escape restores), drafts carry a badge in the Scene',
    posts.focus === 'title' && posts.big && posts.tall && posts.restored && posts.badges >= 1, JSON.stringify(posts));
  check('ux: blog editor zero console errors', page.errors.length === 0, page.errors.join(' | '));
}

// E2E_ONLY=forms|widgets runs just that section (quicker while working on it)
const ONLY = { forms: p => formsSection(p), widgets: p => widgetsSection(p), content: p => contentSection(p), sections: p => sectionsSection(p), canvas: p => canvasSection(p), languages: p => languagesSection(p), shapes: p => shapesSection(p), audit: p => auditSection(p), markdown: p => markdownSection(p), live: p => liveSection(p), pages: p => pagesSection(p), spawn: p => spawnSection(p), ux: p => uxSection(p) }[process.env.E2E_ONLY];
try { if (ONLY) await ONLY(await chrome()); else await main(); } catch (e) { failed++; console.log('FAIL', e.stack ?? e); } finally { for (const f of cleanups.reverse()) try { f(); } catch {} }
console.log(failed ? `\n${failed} assertion(s) failed` : '\nall e2e assertions passed');
process.exit(failed ? 1 : 0);
