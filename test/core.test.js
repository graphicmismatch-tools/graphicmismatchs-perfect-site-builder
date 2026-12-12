// node test/core.test.js
import assert from 'node:assert/strict';
import { rectStyle, rectPixels, reanchor, defaultRect } from '../lib/rect.js';
import { formatJSON, newNode, getProp, setProp, nodeAtPath, setOverride, clearOverride, isOverridden, withOverrides, effectiveTree, activeBreakpoints, componentPath } from '../lib/node.js';
import { renderPage, renderDocument, makeCtx, bind, nodeStyle, collectionItems } from '../lib/render.js';
import { registerComponent, unregisterComponent, componentDef, isExtension } from '../lib/components.js';

const rt = o => ({ ...defaultRect(), ...o });
const withDefaultsOf = type => Object.fromEntries(Object.entries(componentDef(type).props).map(([k, v]) => [k, structuredClone(v.default)]));

// centered 100x100, pivot center -> left = 50% - 50px
let s = rectStyle(rt({}));
assert.equal(s.left, 'calc(50% - 50px)');
assert.equal(s.width, '100px');
assert.equal(s['transform-origin'], undefined);

// top-left anchor, pivot top-left, pos (10, 20) -> left 10px, top 20px
s = rectStyle(rt({ anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [10, 20], size: [30, 40] }));
assert.deepEqual([s.left, s.top, s.width, s.height], ['10px', '20px', '30px', '40px']);
assert.equal(s['transform-origin'], '0% 0%');

// full stretch with 10px insets: offsetMin (10,10) offsetMax (-10,-10) -> size -20, pos 0
s = rectStyle(rt({ anchorMin: [0, 0], anchorMax: [1, 1], size: [-20, -20], pos: [0, 0] }));
assert.deepEqual([s.left, s.width], ['10px', 'calc(100% - 20px)']);

// rotation + scale + pivot
s = rectStyle(rt({ rotation: 45, scale: [2, 1], pivot: [1, 0] }));
assert.equal(s.transform, 'rotate(45deg) scale(2, 1)');
assert.equal(s['transform-origin'], '100% 0%');

// explicit z ordering: 0 / missing = DOM order, otherwise z-index (rounded), also in layouts
assert.equal(rectStyle(rt({}))['z-index'], undefined);
assert.equal(rectStyle({ ...rt({}), zIndex: undefined })['z-index'], undefined);
assert.equal(rectStyle(rt({ zIndex: 3 }))['z-index'], '3');
assert.equal(rectStyle(rt({ zIndex: -1.6 }), true)['z-index'], '-2');

// pixels + reanchor keeps the rect in place
const a = rt({ pos: [30, -10], size: [80, 60] });
const before = rectPixels(a, 800, 600);
const moved = reanchor(a, 800, 600, { anchorMin: [0, 0], anchorMax: [1, 0], pivot: [0, 1] });
assert.deepEqual(rectPixels(moved, 800, 600), before);

// layout children ignore position
s = rectStyle(rt({ pos: [99, 99], size: [50, 20] }), true);
assert.deepEqual([s.position, s.left, s.width], ['relative', undefined, '50px']);

// property paths
const n = newNode('A', [{ type: 'Image', props: { color: '#ff0000' } }]);
setProp(n, 'rect.pos.x', 12); setProp(n, 'Image.color', '#00ff00'); setProp(n, 'rect.scale', [3, 3]);
assert.equal(getProp(n, 'rect.pos.0'), 12);
assert.equal(getProp(n, 'Image.color'), '#00ff00');
assert.equal(getProp(n, 'rect.scale.y'), 3);
assert.equal(setProp(n, 'Text.text', 'x'), false);
n.children.push(newNode('B'));
n.children[0].children.push(newNode('C'));
assert.equal(nodeAtPath(n, 'B/C').name, 'C');

// binding + repeat
const ctx = makeCtx({ json: { 'site.json': { hero: { title: 'Hi' }, posts: [{ t: 'one' }, { t: 'two' }] } } });
assert.equal(bind('{{site.json:hero.title}}!', ctx), 'Hi!');
assert.equal(bind('{{ site.json:posts[1].t }}', ctx), 'two');
assert.equal(bind('{{missing.json:x}}', ctx), '{{missing.json:x}}');
const root = newNode('Canvas', [{ type: 'Canvas', props: {} }]);
const list = newNode('List', [{ type: 'Repeat', props: { source: 'site.json', path: 'posts' } }, { type: 'VerticalLayoutGroup', props: {} }]);
list.children.push(newNode('Item', [{ type: 'Text', props: { text: '{{index}}: {{item.t}}' } }]));
root.children.push(list);
const out = renderPage(root, ctx);
assert.match(out.body, /0: one/);
assert.match(out.body, /1: two/);
assert.match(out.css, /\.item \{\n  position: relative;/);
assert.equal(out.css.match(/\.item \{/g).length, 1);

// indexed component paths
const twin = newNode('Twin', [{ type: 'behaviour:Spin', props: { speed: 1 } }, { type: 'Image', props: {} }, { type: 'behaviour:Spin', props: { speed: 2 } }]);
assert.equal(getProp(twin, 'behaviour:Spin.speed'), 1);
assert.equal(getProp(twin, 'behaviour:Spin[1].speed'), 2);
setProp(twin, 'behaviour:Spin[1].speed', 5);
assert.equal(twin.components[2].props.speed, 5);
assert.equal(componentPath(twin, 2), 'behaviour:Spin[1]');
assert.equal(componentPath(twin, 1), 'Image');

// breakpoint overrides
const bpsT = [{ name: 'Tablet', maxWidth: 1024 }, { name: 'Phone', maxWidth: 600 }];
assert.deepEqual(activeBreakpoints(bpsT, 500), ['Tablet', 'Phone']);
assert.deepEqual(activeBreakpoints(bpsT, 800), ['Tablet']);
assert.deepEqual(activeBreakpoints(bpsT, 1200), []);
const o = newNode('O', [{ type: 'Text', props: { size: 40 } }]);
setOverride(o, 'Phone', 'rect.pos', [5, 6]);
setOverride(o, 'Phone', 'rect.pos.y', 9);           // merged into the wider rect.pos override
assert.deepEqual(o.overrides.Phone, { 'rect.pos': [5, 9] });
setOverride(o, 'Tablet', 'Text.size', 30);
setOverride(o, 'Phone', 'Text.size', 20);
assert.ok(isOverridden(o, 'Phone', 'rect.pos.x') && isOverridden(o, 'Phone', 'rect') && !isOverridden(o, 'Tablet', 'rect.pos'));
assert.equal(withOverrides(o, ['Tablet']).components[0].props.size, 30);
const ph = withOverrides(o, ['Tablet', 'Phone']);
assert.equal(ph.components[0].props.size, 20);
assert.deepEqual(ph.rect.pos, [5, 9]);
assert.equal(o.components[0].props.size, 40);        // base untouched
assert.equal(withOverrides(o, []), o);
clearOverride(o, 'Phone', 'rect.pos.x');
assert.deepEqual(Object.keys(o.overrides.Phone), ['Text.size']);
clearOverride(o, 'Phone'); clearOverride(o, 'Tablet');
assert.equal(o.overrides, undefined);

// effectiveTree shares untouched subtrees; render emits only diffs inside @media
const page = newNode('Canvas', [{ type: 'Canvas', props: {} }]);
const row = newNode('Row', [{ type: 'HorizontalLayoutGroup', props: { spacing: 10 } }]);
const cell = newNode('Cell', [{ type: 'Image', props: {} }]);
const still = newNode('Still', [{ type: 'Image', props: {} }]);
row.children.push(cell); page.children.push(row, still);
setOverride(row, 'Phone', 'HorizontalLayoutGroup.spacing', 2);
setOverride(still, 'Tablet', 'rect.size.x', 50);
const eff = effectiveTree(page, ['Tablet', 'Phone']);
assert.notEqual(eff, page);
assert.equal(eff.children[0].children[0], cell);
const css = renderPage(page, makeCtx({ breakpoints: bpsT })).css;
assert.match(css, /@media \(max-width: 1024px\) \{\n  \.still \{\n    left: calc\(50% - 25px\);\n    width: 50px;\n  \}\n\}/);
assert.match(css, /@media \(max-width: 600px\) \{\n  \.row \{\n    gap: 2px;\n  \}\n\}/);
assert.ok(!/@media[^}]*\.cell/.test(css));
assert.equal(renderPage(page, makeCtx({ breakpoints: [] })).css.includes('@media'), false);

// ---- regressions (bugs.md) ----
const canvasNode = () => newNode('Canvas', [{ type: 'Canvas', props: {} }]);
// reversed layout groups keep their alignment
let pg = canvasNode();
const rev = newNode('Rev', [{ type: 'HorizontalLayoutGroup', props: { reverse: true, childAlignment: 'upper-left' } }]);
assert.deepEqual([nodeStyle(rev, pg, makeCtx())['flex-direction'], nodeStyle(rev, pg, makeCtx())['justify-content']], ['row-reverse', 'flex-end']);
rev.components[0] = { type: 'VerticalLayoutGroup', props: { reverse: true, childAlignment: 'lower-center' } };
assert.deepEqual([nodeStyle(rev, pg, makeCtx())['justify-content'], nodeStyle(rev, pg, makeCtx())['align-items']], ['flex-start', 'center']);
// tinted Button over a sprite: no background box, tint layer masked to the sprite
const sb = newNode('Sb', [{ type: 'Image', props: { sprite: 'img/b.png' } }, { type: 'Button', props: {} }]);
const sbs = nodeStyle(sb, pg, makeCtx());
assert.equal(sbs['background-color'], 'transparent');
assert.equal(sbs['--gpsb-tint'], '#ffffff');
pg.children.push(sb);
const sbCss = renderPage(pg, makeCtx()).css;
assert.match(sbCss, /\.sb::before \{[^}]*mask: var\(--gpsb-sprite\)/);
assert.match(sbCss, /\.sb:hover \{ --gpsb-tint: #f5f5f5 !important; \}/);
assert.ok(!/\.sb:hover \{ background-color/.test(sbCss));
// a font used only in an override still gets @font-face
pg = canvasNode();
const ft = newNode('Ft', [{ type: 'Text', props: {} }]);
setOverride(ft, 'Phone', 'Text.font', 'fonts/X.ttf');
pg.children.push(ft);
assert.match(renderPage(pg, makeCtx()).css, /@font-face \{\n {2}font-family: "gpsb-fonts-x-ttf"/);
// Style css: the node's own declarations, after every other component's (whatever the order), kept inline at runtime
pg = canvasNode();
const so = newNode('So', [{ type: 'Style', props: { css: 'columns: 4; margin: 3px; background: url("a;b.png") /* c */' } }, { type: 'Text', props: {} }]);
so.active = false;
let soStyle = nodeStyle(so, pg, makeCtx());
assert.deepEqual([soStyle.columns, soStyle.margin, soStyle.background, soStyle.display], ['4', '3px', 'url("a;b.png")', 'none']); // Text's margin: 0 loses; inactive still hides
so.active = true;
// breakpoint overrides: css diffs like any declaration, hover/rules are re-emitted in the @media block
setOverride(so, 'Phone', 'Style.css', 'columns: 1;');
setOverride(so, 'Phone', 'Style.hover', 'color: red;');
pg.children.push(so);
const soCss = renderPage(pg, makeCtx({ breakpoints: [{ name: 'Phone', maxWidth: 600 }] })).css;
const soMedia = soCss.slice(soCss.indexOf('@media'));
for (const d of ['columns: 1;', 'margin: 0;', 'background: unset;']) assert.ok(soMedia.includes(d), d);
assert.match(soCss, /@media \(max-width: 600px\) \{[^@]*\.so:hover \{ color: red !important; \}/);
// a font list: each asset gets @font-face, the rest is plain CSS fallback
pg = canvasNode();
pg.children.push(newNode('Fl', [{ type: 'Text', props: { font: 'fonts/A.ttf, fonts/B.otf, monospace' } }]));
const flCss = renderPage(pg, makeCtx()).css;
assert.match(flCss, /font-family: "gpsb-fonts-a-ttf", "gpsb-fonts-b-otf", monospace;/);
assert.match(flCss, /font-family: "gpsb-fonts-b-otf";\n {2}src:/);
// overrides under an empty Repeat: no .undefined rule
pg = canvasNode();
const emptyRep = newNode('List', [{ type: 'Repeat', props: { source: 'none.json' } }]), ghost = newNode('Ghost');
setOverride(ghost, 'Phone', 'rect.size.x', 1);
emptyRep.children.push(ghost); pg.children.push(emptyRep);
assert.ok(!renderPage(pg, makeCtx()).css.includes('.undefined'));
// Style.className is escaped
pg = canvasNode();
pg.children.push(newNode('Cls', [{ type: 'Style', props: { className: 'a" data-x="1' } }]));
assert.ok(renderPage(pg, makeCtx()).body.includes('class="cls a&#34; data-x=&#34;1"'));

// ---- added built-ins ----
pg = canvasNode();
const add = (name, comps) => { const n = newNode(name, comps); pg.children.push(n); return n; };
add('Tog', [{ type: 'Toggle', props: { isOn: false } }]);
add('Sl', [{ type: 'Slider', props: { maxValue: 10, wholeNumbers: true, value: 4 } }]);
add('In', [{ type: 'InputField', props: { text: 'a"<', placeholder: 'p', characterLimit: 3 } }]);
add('Ta', [{ type: 'InputField', props: { lineType: 'multi', text: '<b>' } }]);
add('Dd', [{ type: 'Dropdown', props: { options: ['A', '<B>'], value: 1 } }]);
add('Fr', [{ type: 'IFrame', props: { src: 'about', title: 'T' } }]);
const sect = add('Sect', [{ type: 'Element', props: { tag: 'nav', id: 'top', ariaHidden: true } }]);
const raw = add('Raw', [{ type: 'RawImage', props: { texture: 'img/a.png', uvRect: [0.25, 0, 0.5, 1] } }]);
const asp = add('Asp', [{ type: 'AspectRatioFitter', props: { aspectMode: 'height-controls-width', aspectRatio: 1.5 } }]);
const fx = add('Fx', [{ type: 'Shadow', props: {} }, { type: 'Outline', props: { distance: [2, 3] } }]);
const html = renderPage(pg, makeCtx({ pages: ['about'] })).body;
assert.match(html, /<input type="checkbox" style=/);
assert.match(html, /<input type="range" min="0" max="10" step="1" value="4" style=/);
assert.match(html, /<input type="text" value="a&#34;&#60;" placeholder="p" maxlength="3"/);
assert.match(html, /<textarea style="[^"]*">&#60;b&#62;<\/textarea>/);
assert.match(html, /<option value="A">A<\/option><option value="&#60;B&#62;" selected>&#60;B&#62;<\/option>/);
assert.match(html, /<iframe src="about.html" title="T" loading="lazy"/);
assert.match(html, /<nav class="sect" data-gpsb="[^"]+" id="top" aria-hidden="true">/);
const rs = nodeStyle(raw, pg, makeCtx());
assert.deepEqual([rs['background-size'], rs['background-position']], ['200% 100%', '50% 0%']);
assert.deepEqual([nodeStyle(asp, pg, makeCtx()).width, nodeStyle(asp, pg, makeCtx())['aspect-ratio']], ['auto', '1.5']);
assert.equal(nodeStyle(fx, pg, makeCtx()).filter.match(/drop-shadow/g).length, 5); // Shadow + 4 Outline copies stack

// ---- scroll views, toggle groups, masks, forms, page meta ----
pg = canvasNode();
const vp = add('Viewport', [{ type: 'ScrollRect', props: { nativeScrollbars: 'hidden', snap: 'mandatory', snapAlign: 'center', smooth: true } }]);
const vps = nodeStyle(vp, pg, makeCtx());
assert.deepEqual([vps['overflow-y'], vps['scroll-snap-type'], vps['scroll-behavior'], vps['scrollbar-width']], ['auto', 'y mandatory', 'smooth', 'none']);
const bar = add('Bar', [{ type: 'Scrollbar', props: { handle: 'hnd', direction: 'bottomToTop', value: 1, size: 0.25 } }]);
assert.deepEqual([nodeStyle(bar, pg, makeCtx())['--gpsb-bar-start'], nodeStyle(bar, pg, makeCtx())['--gpsb-bar-size']], ['0', '0.25']); // value 1 = top
const msk = add('Msk', [{ type: 'Image', props: { sprite: 'img/m.png' } }, { type: 'Mask', props: { showMaskGraphic: false } }]);
assert.match(nodeStyle(msk, pg, makeCtx()).mask, /var\(--gpsb-sprite\)/);
assert.equal(nodeStyle(add('Plain', [{ type: 'Mask', props: {} }]), pg, makeCtx()).mask, undefined);
assert.equal(nodeStyle(add('R2d', [{ type: 'RectMask2D', props: { padding: [1, 2, 3, 4] } }]), pg, makeCtx())['clip-path'], 'inset(3px 2px 4px 1px)');
add('Radio', [{ type: 'Toggle', props: { group: 'grp1' } }]);
add('Fm', [{ type: 'Form', props: { action: 'https://x.test/f', method: 'post' } }]);
add('Sub', [{ type: 'Button', props: { type: 'submit' } }]);
const page2 = renderPage(pg, makeCtx());
assert.match(page2.css, /\.viewport::-webkit-scrollbar \{ display: none; \}/);
assert.match(page2.css, /\.viewport > \* > \* \{ scroll-snap-align: center; \}/);
assert.match(page2.css, /\.bar \[data-gpsb="hnd"\] \{ top: calc\(var\(--gpsb-bar-start\) \* 100%\) !important; height: calc\(var\(--gpsb-bar-size\) \* 100%\) !important; \}/);
assert.match(page2.css, /\.msk \{ background-image: none !important;/);
assert.match(page2.body, /<input type="radio" name="gpsb-group-grp1" checked/);
assert.match(page2.body, /<form class="fm" data-gpsb="[^"]+" action="https:\/\/x.test\/f" method="post">/);
assert.match(page2.body, /<button class="sub" data-gpsb="[^"]+" type="submit">/);
pg.components.push({ type: 'PageMeta', props: { language: 'de', favicon: 'img/f.png', socialImage: 'img/s.png', url: 'https://site.test/a/' } });
const doc = renderDocument(pg, makeCtx()).html;
assert.match(doc, /<html lang="de">/);
assert.match(doc, /<link rel="icon" href="assets\/img\/f.png">/);
assert.match(doc, /<meta property="og:image" content="https:\/\/site.test\/a\/assets\/img\/s.png">/);
assert.match(doc, /<link rel="canonical" href="https:\/\/site.test\/a\/">/);

// ---- extension components ----
assert.throws(() => registerComponent('Image', {}), /built-in/);
assert.throws(() => registerComponent('bad-name', {}), /invalid/);
registerComponent('Badge', ({ esc }) => ({
  props: { label: { type: 'string', default: 'New' } },
  style: () => ({ 'border-radius': '9px' }),
  inner: p => `<b>${esc(p.label)}</b>`,
  head: p => `<link rel="preconnect" href="https://cdn.test">`,
}));
assert.ok(isExtension('Badge') && componentDef('Badge').category === 'Extensions');
pg = canvasNode();
pg.children.push(newNode('B1', [{ type: 'Badge', props: { label: '<x>' } }]), newNode('B2', [{ type: 'Badge', props: {} }]));
const extDoc = renderDocument(pg, makeCtx({ extensionVersions: { Badge: 'abc' }, inject: { head: '<meta name="h">', bodyEnd: '<script>1</script>' } })).html;
assert.match(extDoc, /<b>&#60;x&#62;<\/b>/);
assert.equal(extDoc.match(/rel="preconnect"/g).length, 1); // head() deduplicated
assert.match(extDoc, /"extensions":\{"Badge":"abc"\}/);
assert.match(extDoc, /<meta name="h">/);
assert.match(extDoc, /<script>1<\/script>/);
assert.ok(!renderDocument(pg, makeCtx({ editor: true, inject: { bodyEnd: '<script>1</script>' } })).html.includes('<script>1</script>')); // not while editing
registerComponent('Badge', { props: {}, inner: () => 'v2' }); // re-registering an extension replaces it (hot reload)
assert.equal(componentDef('Badge').inner(), 'v2');
unregisterComponent('Badge');
assert.equal(componentDef('Badge'), undefined);

// ---- production output: URL prefix, clean URLs, noindex, minify ----
const cx = makeCtx({ pages: ['index', 'about'], cleanUrls: true, prefix: '../' });
assert.deepEqual([cx.href('index'), cx.href('about'), cx.href('about#team'), cx.href('#top'), cx.href('https://x.test/'), cx.asset('img/a b.png')],
  ['../', '../about/', '../about/#team', '#top', 'https://x.test/', '../assets/img/a%20b.png']);
assert.deepEqual([makeCtx({ pages: ['index'], cleanUrls: true }).href('index'), makeCtx({ pages: ['about'] }).href('about#x')], ['./', 'about.html#x']);
pg = canvasNode();
pg.components.push({ type: 'PageMeta', props: { noindex: true } });
pg.children.push(newNode('Box', [{ type: 'Image', props: {} }]), newNode('Txt', [{ type: 'Text', props: { text: 'a\n  b' } }]));
const pretty = renderDocument(pg, makeCtx({ prefix: '../' })).html, mini = renderDocument(pg, makeCtx({ prefix: '../', minify: true }));
assert.match(pretty, /<meta name="robots" content="noindex">/);
assert.match(pretty, /href="\.\.\/gpsb\/base\.css"/);
// a plain HTML + CSS page ships no script; runtime: 'always' (project.json) or anything interactive brings it back
assert.doesNotMatch(pretty, /runtime\.js|gpsb-data|modulepreload/);
const always = renderDocument(pg, makeCtx({ prefix: '../', runtime: 'always' })).html;
assert.match(always, /src="\.\.\/gpsb\/runtime\.js"/);
assert.match(always, /"prefix":"\.\.\/"/);
{
  const { needsRuntime } = await import('../lib/render.js');
  const one = (...comps) => { const r = canvasNode(); r.children.push(newNode('X', comps)); return r; };
  const ctx0 = makeCtx({ breakpoints: [{ name: 'Phone', maxWidth: 600 }] });
  assert.equal(needsRuntime(one({ type: 'Text', props: { text: 'hi' } }, { type: 'Image', props: {} }), ctx0), false);
  for (const [why, r] of [
    ['an event', one({ type: 'Button', props: { onClick: [{ target: 'x', call: 'setActive' }] } })],
    ['a carousel', one({ type: 'Carousel', props: {} })], ['a radio toggle', one({ type: 'Toggle', props: { group: 'g' } })],
    ['a language dropdown', one({ type: 'LanguageSwitcher', props: { display: 'dropdown' } })],
    ['a lightbox', one({ type: 'Image', props: { lightbox: true, sprite: 'a.png' } })], ['live data', one({ type: 'Repeat', props: { url: 'api/x.json' } })],
    ['a behaviour', one({ type: 'behaviour:Spin', props: {} })], ['an Animator', one({ type: 'Animator', props: {} })],
  ]) assert.equal(needsRuntime(r, ctx0), true, why);
  // native HTML: a menu (<details> burger), an accordion, a checkbox, fields, language links need no runtime
  assert.equal(needsRuntime(one({ type: 'NavigationMenu', props: {} }, { type: 'Accordion', props: {} }, { type: 'Toggle', props: {} }, { type: 'InputField', props: {} }, { type: 'LanguageSwitcher', props: {} }), ctx0), false);
  assert.equal(needsRuntime(one({ type: 'NavigationMenu', props: { onClick: [] } }), ctx0), false);
  {
    // a Form on a static page: forms.js alone, its settings in data-gpsb-form, field messages in data-error
    const r = canvasNode(), f = newNode('Signup', [{ type: 'Form', props: { provider: 'formspree', formId: 'abc', message: 'msg' } }]);
    f.children.push(newNode('Email', [{ type: 'InputField', props: { name: 'email', contentType: 'email', required: true, errorMessage: 'Your email, please' } }]));
    r.children.push(f);
    assert.equal(needsRuntime(r, ctx0), false, 'a Form has a script of its own');
    const d = renderDocument(r, makeCtx({}));
    assert.doesNotMatch(d.html, /runtime\.js|gpsb-data/);
    assert.match(d.html, /<script type="module" src="gpsb\/forms\.js"><\/script>/);
    assert.match(d.html, /data-gpsb-form="\{&#34;provider&#34;:&#34;formspree&#34;,&#34;action&#34;:&#34;&#34;,&#34;method&#34;:&#34;post&#34;,&#34;formId&#34;:&#34;abc&#34;/);
    assert.match(d.html, /name="email" data-error="Your email, please"/);
    assert.deepEqual(d.modules, ['forms']);
    // a pasted form address gives its id (the build's action and forms.js's request use the same formIdOf)
    const { formIdOf, serviceUrl } = await import('../lib/forms.js');
    for (const v of ['xyzabcd', 'https://formspree.io/f/xyzabcd', 'formspree.io/f/xyzabcd/', 'https://www.formspree.io/f/xyzabcd?ref=x']) assert.equal(serviceUrl({ provider: 'formspree', formId: v }), 'https://formspree.io/f/xyzabcd', v);
    assert.equal(formIdOf({ provider: 'getform', formId: 'https://getform.io/f/abc' }), 'abc');
    const { unconnected } = await import('../lib/forms.js');
    assert.deepEqual(['', ' ', 'https://formspree.io/f/', 'formspree.io/f', 'https://formspree.io/f/xyz', 'abc'].map(v => unconnected({ provider: 'formspree', formId: v })), [true, true, true, true, false, false]);
    assert.equal(serviceUrl({ provider: 'formspree', formId: 'https://formspree.io/f/' }), null);
    assert.equal(formIdOf({ provider: 'basin', formId: 'https://formspree.io/f/abc' }), 'https://formspree.io/f/abc', "another service's address is left as it is");
    f.components[0].props.formId = 'https://formspree.io/f/xyzabcd';
    assert.match(renderDocument(r, makeCtx({})).html, /<form [^>]*action="https:\/\/formspree\.io\/f\/xyzabcd"/);
    f.components[0].props.formId = 'abc';
    // a menu: menu.js (closing on a link, Escape, outside click); unconnected forms: an audit error (see audit tests)
    const m = canvasNode(); m.children.push(newNode('Menu', [{ type: 'NavigationMenu', props: {} }]));
    const md = renderDocument(m, makeCtx({}));
    assert.deepEqual(md.modules, ['menu']); assert.match(md.html, /<script type="module" src="gpsb\/menu\.js"><\/script>/);
    const full = renderDocument(r, makeCtx({ runtime: 'always' }));
    assert.doesNotMatch(full.html, /data-gpsb-form|data-error|gpsb\/forms\.js"><\/script>/); // the runtime's Form reads the tree
    assert.ok(full.modules.includes('runtime') && full.modules.includes('forms'));
  }
  const txt = one({ type: 'Text', props: { text: 'Wide' } });
  txt.children[0].overrides = { Phone: { 'Text.size': 12 } };
  assert.equal(needsRuntime(txt, ctx0), false, 'a style-only breakpoint change is CSS');
  txt.children[0].overrides = { Phone: { 'Text.text': 'Narrow' } };
  assert.equal(needsRuntime(txt, ctx0), true, 'a different text at a breakpoint needs the runtime');
  assert.equal(needsRuntime(one({ type: 'Text', props: {} }), makeCtx({ inject: { bodyEnd: '<script src="app.js"></script>' } })), true, 'custom scripts may use GPSB');
}
assert.ok(mini.html.length < pretty.length && !/\n {2}<div/.test(mini.html));
assert.ok(mini.html.includes('a\n  b')); // text content is never touched
assert.match(mini.css, /\.box\{position:absolute;/);

// ---- Image as <img>; animated position via translate ----
pg = canvasNode();
const photo = newNode('Photo', [{ type: 'Image', props: { sprite: 'img/p.jpg', element: 'img', alt: 'A "cat"', fit: 'cover', loading: 'eager' } }]);
pg.children.push(photo);
const imgHtml = renderPage(pg, makeCtx()).body;
assert.match(imgHtml, /<img class="gpsb-img" src="assets\/img\/p\.jpg" alt="A &#34;cat&#34;" loading="eager" decoding="async"[^>]*object-fit:cover;object-position:50% 50%;z-index:-1/);
assert.ok(!/role="img"/.test(imgHtml)); // the <img> carries the alt, not the element
assert.deepEqual([nodeStyle(photo, pg, makeCtx())['background-image'], nodeStyle(photo, pg, makeCtx()).isolation], ['none', 'isolate']);
const moving = rt({ anchorMin: [0, 0], anchorMax: [0, 0], pivot: [0, 0], pos: [30, 5], size: [10, 10], rotation: 45 });
moving._layoutPos = [10, 5];
s = rectStyle(moving);
assert.deepEqual([s.left, s.top, s.transform], ['10px', '5px', 'translate(20px, 0px) rotate(45deg)']);
assert.equal(rectStyle(moving, true).transform, 'rotate(45deg)'); // layout children: position comes from the layout

// ---- design tokens ----
const tokens = { colors: { brand: '#ff3366' }, fonts: { heading: 'fonts/H.ttf', body: 'Georgia, serif' }, textStyles: { h1: { font: '$heading', size: 48, weight: '800' } } };
pg = canvasNode();
const tt = newNode('Tt', [{ type: 'Text', props: { color: '$brand', font: '$body', size: 12, textStyle: 'h1' } }]);
const btn = newNode('Bt', [{ type: 'Image', props: { color: '$brand' } }, { type: 'Button', props: { highlighted: '$brand' } }]);
pg.children.push(tt, btn);
const tc = makeCtx({ tokens }), tts = nodeStyle(tt, pg, tc);
assert.deepEqual([tts.color, tts['font-size'], tts['font-weight'], tts['font-family']], ['var(--gpsb-color-brand)', '48px', '800', 'var(--gpsb-font-heading)']);
const tokCss = renderPage(pg, tc).css;
assert.match(tokCss, /^:root \{\n  --gpsb-color-brand: #ff3366;\n  --gpsb-font-heading: "gpsb-fonts-h-ttf", system-ui, sans-serif;\n  --gpsb-font-body: Georgia, serif;\n\}/);
assert.match(tokCss, /@font-face \{\n  font-family: "gpsb-fonts-h-ttf"/); // font token assets get @font-face
assert.match(tokCss, /\.bt:hover \{ background-color: var\(--gpsb-color-brand\) !important; \}/);
assert.match(renderPage(pg, tc).body, /"textStyles"|data-gpsb/); // body renders
assert.deepEqual(renderPage(pg, tc).data.tokens, { textStyles: tokens.textStyles });

// ---- content: max-width column, Markdown, collection pages ----
pg = canvasNode();
const colm = newNode('Col', [{ type: 'VerticalLayoutGroup', props: {} }]), kid = newNode('Kid', [{ type: 'LayoutElement', props: { maxWidth: 720 } }]);
colm.children.push(kid); pg.children.push(colm);
const ks = nodeStyle(kid, colm, makeCtx());
assert.deepEqual([ks['max-width'], ks.width, ks['margin-left'], ks['margin-right']], ['720px', '100%', 'auto', 'auto']);
const json = { 'data/b.json': { posts: [{ title: 'Hello World', body: 'Hi *there*' }, { title: 'Hello World', body: 'x' }, { title: 'Second', tags: ['a', 'b'] }] } };
const tpl = newNode('Canvas', [{ type: 'Canvas', props: { collection: 'data/b.json', collectionPath: 'posts', slugField: 'title', title: '{{item.title}}' } }]);
const mdNode = newNode('Body', [{ type: 'Markdown', props: { text: '# {{item.title}}\n\n{{item.body}} [home](index) [next](post/second)' } }]);
const tags = newNode('Tags', [{ type: 'Repeat', props: { path: 'item.tags' } }]); tags.children.push(newNode('Tag', [{ type: 'Text', props: { text: '{{item}}' } }]));
tpl.children.push(mdNode, tags);
const cctx = makeCtx({ json, pages: ['index', 'post'], collections: ['post'], cleanUrls: true, prefix: '../../' });
const its = collectionItems(tpl, cctx);
assert.deepEqual(its.map(x => x.slug), ['hello-world', 'hello-world-2', 'second']);
const d0 = renderDocument(tpl, cctx, { name: 'hello-world', scope: { item: its[0].item, index: 0 } });
assert.match(d0.html, /<title>Hello World<\/title>/);
assert.match(d0.html, /<div class="gpsb-md"><h1 id="hello-world">Hello World<\/h1>\n<p>Hi <em>there<\/em> <a href="\.\.\/\.\.\/">home<\/a> <a href="\.\.\/\.\.\/post\/second\/">next<\/a><\/p><\/div>/);
const d2 = renderDocument(tpl, cctx, { name: 'second', scope: { item: its[2].item, index: 2 } }).html;
assert.equal((d2.match(/class="gpsb-text">[ab]</g) ?? []).length, 2); // Repeat over an array of the item
assert.equal(collectionItems(canvasNode(), cctx), null);

// bindings are data: escaped where a prop is HTML (rich Text, HTML), unless `| html`; script URLs never become links
{
  const XSS = '<img src=x onerror=alert(1)><script>alert(1)</script>';
  const xp = newNode('Canvas', [{ type: 'Canvas', props: { title: '{{item.title}}' } }]);
  const kids = [
    newNode('T', [{ type: 'Text', props: { text: '<b>{{item.title}}</b>' } }]),
    newNode('Md', [{ type: 'Markdown', props: { text: '# {{item.title}}\n\n[x]({{item.url}})' } }]),
    newNode('L', [{ type: 'Text', props: { text: 'go' } }, { type: 'Link', props: { href: '{{item.url}}' } }]),
  ];
  kids[2].overrides = { phone: { 'Text.text': '{{item.title}}' } };
  xp.children.push(...kids);
  const xc = makeCtx({ pages: ['index'], breakpoints: [{ name: 'phone', maxWidth: 600 }] });
  const out = renderDocument(xp, xc, { name: 'x', scope: { item: { title: XSS, url: 'javascript:alert(1)' } } }).html;
  const body = out.slice(out.indexOf('<body'), out.indexOf('<script type="application/json"'));
  assert.ok(!/<img src=x|<script>alert|href="javascript:/i.test(body), 'no markup or script URL from data in the page');
  assert.match(body, /<b>&#60;img src=x onerror=alert\(1\)&#62;&#60;script&#62;/, 'the author\'s own markup stays, the value is escaped');
  assert.match(out, /<title>&(lt|#60);img src=x/, 'title escaped');
  const raw = newNode('Canvas', [{ type: 'Canvas', props: {} }]); raw.children.push(newNode('Raw', [{ type: 'Text', props: { text: '{{item.title | html}}' } }]));
  assert.match(renderPage(raw, xc, { item: { title: '<i>ok</i>' } }).body, /class="gpsb-text"><i>ok<\/i>/, '| html opts out');
  const ov = renderPage(xp, xc, { item: { title: XSS, url: '#' } }).data.tree.children[2].overrides.phone['Text.text'];
  assert.ok(ov.startsWith('&#60;img'), 'overrides are escaped like the prop');
  assert.equal(bind('{{t:hi}}', makeCtx({ strings: { hi: '<b>Hi</b>' } }), null, true), '<b>Hi</b>', 'site strings are the author\'s');
  assert.equal(makeCtx().href(' JavaScript:alert(1)'), '#');
}

// build: project.json `keep` paths survive rebuilds (`x/` a folder, `x` a file, nested ok), everything else is cleared;
// kept paths may sit in an otherwise empty output folder
{
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { build, create } = await import('../cli.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpsb-keep-')), out = path.join(dir, 'out'), o = (...p) => path.join(out, ...p);
  await create(dir);
  fs.mkdirSync(o('.git'), { recursive: true });
  const setKeep = keep => fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name: 'k', keep }));
  setKeep(['.git']); // a file entry doesn't match the folder
  await assert.rejects(build(dir, out), /not empty/);
  setKeep(['.git/', 'CNAME', 'docs/notes.txt', 'docs/']);
  await build(dir, out);
  fs.writeFileSync(o('CNAME'), 'x');
  fs.mkdirSync(o('docs'));
  fs.writeFileSync(o('stray.txt'), '');
  setKeep(['.git/', 'CNAME', 'assets/notes.txt', 'docs']); // `docs` is a file entry now: the docs/ folder goes
  fs.writeFileSync(o('assets', 'notes.txt'), 'n');
  fs.writeFileSync(o('assets', 'other.txt'), '');
  await build(dir, out);
  const has = p => fs.existsSync(o(p));
  assert.deepEqual(['.git', 'CNAME', 'assets/notes.txt', 'index.html', 'stray.txt', 'docs', 'assets/other.txt'].map(has), [true, true, true, true, false, false, false]);
  // redirects: an old address forwards to the new one (relative from where it sits); a real page is never replaced
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name: 'k', keep: ['.git/'], siteUrl: 'https://ex.com/', redirects: { 'blog/old': 'index#top', index: 'nowhere', 'bad name': 'index' } }));
  await build(dir, out);
  const r = fs.readFileSync(o('blog', 'old.html'), 'utf8');
  assert.match(r, /url=\.\.\/index\.html#top"/); assert.match(r, /rel="canonical" href="https:\/\/ex\.com\/index\.html#top"/); assert.match(r, /noindex/);
  assert.doesNotMatch(fs.readFileSync(o('index.html'), 'utf8'), /Moved/);
  // a loop or a target the site doesn't have is not written (no forwarding page leaks an unpublished address)
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name: 'k', keep: ['.git/'], redirects: { x: 'y', y: 'x', secret: 'post/my-secret', chain: 'blog/old', 'blog/old': 'index' } }));
  await build(dir, out);
  assert.deepEqual(['x.html', 'y.html', 'secret.html', 'chain.html', 'blog/old.html'].map(has), [false, false, false, true, true]);
  assert.match(fs.readFileSync(o('chain.html'), 'utf8'), /url=index\.html"/, 'a chain goes straight to the end');
  // gpsb/: only what the pages load (a static page: base.css), with the runtime also the scripting API; never
  // the editor's and Node's modules
  const gp = () => fs.readdirSync(o('gpsb')).sort();
  if (!/runtime\.js/.test(fs.readFileSync(o('index.html'), 'utf8'))) assert.deepEqual(gp(), ['base.css']);
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name: 'k', keep: ['.git/'], runtime: 'always' }));
  await build(dir, out); // a previous build that has no runtime.js is still recognised
  const g = gp();
  for (const f of ['runtime.js', 'render.js', 'components.js', 'forms.js', 'behaviours.js', 'engine.js', 'component.js', 'anim.js']) assert.ok(g.includes(f), f);
  for (const f of ['audit.js', 'content.js', 'i18n.js', 'sections.js', 'compile.js', 'engine.d.ts']) assert.ok(!g.includes(f), f);
  const { auditSite } = await import('../lib/audit.js');
  const ra = auditSite({ pages: { index: newNode('Canvas', [{ type: 'Canvas', props: { title: 'T', description: 'D' } }]) }, ctx: makeCtx({ pages: ['index'] }), project: { redirects: { x: 'y', y: 'x', secret: 'post/s', ok: 'index' } } }).filter(f => f.rule === 'redirect-broken');
  assert.deepEqual(ra.map(f => f.page + ' ' + f.message.split(' ').slice(0, 5).join(' ')), ['project.json The redirect from x goes', 'project.json The redirect from y goes', 'project.json The redirect from secret points']);
  fs.rmSync(dir, { recursive: true, force: true });
}
// drivenBy: values another piece overrides, so editing them changes nothing
{
  const { drivenBy } = await import('../lib/render.js');
  const ctx = makeCtx({ tokens: { textStyles: { h1: { size: 40 } } } }), row = canvasNode();
  row.components.push({ type: 'VerticalLayoutGroup', props: { controlWidth: true } });
  const t = newNode('T', [{ type: 'Text', props: { size: 16 } }, { type: 'ContentSizeFitter', props: { vertical: 'preferred' } }, { type: 'Style', props: { css: 'font-size: 2rem;' } }]);
  const by = p => drivenBy(t, row, ctx, p);
  assert.deepEqual(by('Text.size'), [{ type: 'Style', parent: false }]);
  assert.deepEqual(by('rect.size.y'), [{ type: 'ContentSizeFitter', parent: false }]);
  assert.deepEqual(by('rect.size.x'), [{ type: 'VerticalLayoutGroup', parent: true }]);
  assert.deepEqual(by('rect.pos.x'), [{ type: 'VerticalLayoutGroup', parent: true }]); // positioned by the layout group
  assert.equal(by('Text.lineHeight'), null); // still has an effect
  t.components[2].props.css += ' letter-spacing: 1px;';
  assert.deepEqual(by('Text.letterSpacing'), [{ type: 'Style', parent: false }]); // unset: judged at its default
  assert.equal(drivenBy(t, null, ctx, 'Text.size') && 1, 1);
  t.components[2].props.css = '';
  assert.equal(by('Text.size'), null);
  t.components[0].props.textStyle = 'h1';
  assert.deepEqual(by('Text.size'), [{ textStyle: 'h1' }]);
  const free = newNode('F', [{ type: 'Text', props: {} }]);
  assert.equal(drivenBy(free, canvasNode(), ctx, 'rect.size.x'), null);
  assert.equal(drivenBy(free, canvasNode(), ctx, 'rect.pos.y'), null);
}
// rich text links: a page name resolves to its URL (nested pages and #anchors too), URLs stay as written
{
  pg = canvasNode();
  pg.children.push(newNode('Rt', [{ type: 'Text', props: { text: '<a href="about">A</a> <a href=\'blog/post#top\'>B</a> <a href="https://x.y/about">C</a> <b>about</b>' } }]));
  const body = renderPage(pg, makeCtx({ pages: ['about', 'blog/post'] })).body;
  assert.ok(body.includes('<a href="about.html">A</a> <a href=\'blog/post.html#top\'>B</a> <a href="https://x.y/about">C</a> <b>about</b>'), body);
}
// forms: Netlify markup, honeypot names per service, Captcha script + widget, validation attributes
{
  const pg = newNode('C', [{ type: 'Canvas', props: {} }]);
  const f = newNode('F', [{ type: 'Form', props: { provider: 'netlify', formId: 'quote' } }]);
  f.children.push(newNode('E', [{ type: 'InputField', props: { name: 'email', contentType: 'email', required: true, pattern: '.+@.+', minLength: 5, autocomplete: 'email' } }]),
    newNode('Cap', [{ type: 'Captcha', props: { siteKey: 'k"1' } }]));
  pg.children.push(f, newNode('G', [{ type: 'Form', props: { provider: 'formspree', formId: 'abc', honeypot: true } }]));
  const r = renderPage(pg, makeCtx({}));
  assert.match(r.body, /<form class="f" data-gpsb="[^"]+" method="post" name="quote" data-netlify="true" netlify-honeypot="bot-field"><input type="hidden" name="form-name" value="quote"><input class="gpsb-hp" type="text" name="bot-field"/);
  assert.match(r.body, /<input type="email" value="" name="email" minlength="5" pattern="\.\+@\.\+" autocomplete="email" required/);
  assert.match(r.body, /<div class="cf-turnstile" data-sitekey="k&#34;1" data-theme="auto"><\/div>/);
  assert.deepEqual(r.heads, ['<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>']);
  assert.match(r.body, /name="_gotcha"/, 'Formspree honeypot');
  assert.equal(typeof componentDef('Form').methods.submit, 'function');
}
// built-in widgets: icons inlined at build time, markup per child (carousel dots, tab labels), static first slide/tab
{
  const pg = newNode('C', [{ type: 'Canvas', props: {} }]);
  const car = newNode('Car', [{ type: 'Carousel', props: { startSlide: 1 } }]), tabs = newNode('Tabs', [{ type: 'Tabs', props: {} }]);
  car.children.push(newNode('A'), newNode('B'), newNode('C'));
  tabs.children.push(newNode('One <x>'), newNode('Two'));
  pg.children.push(newNode('Ic', [{ type: 'Icon', props: { icon: 'heart', label: 'Likes' } }]), car, tabs,
    newNode('Acc', [{ type: 'Accordion', props: { items: '## Q1\nA **1**\n## Q2\nA2', firstOpen: true } }]),
    newNode('Soc', [{ type: 'SocialLinks', props: { links: 'https://www.instagram.com/me\nmailto:a@b.c\nhttps://example.org' } }]),
    newNode('Nav', [{ type: 'NavigationMenu', props: { items: 'Home | index\nAbout | about\nTop | #top' } }]),
    newNode('Vid', [{ type: 'VideoEmbed', props: { url: 'https://youtu.be/aqz-KE-bpKQ' } }]),
    newNode('Map', [{ type: 'Map', props: { lat: 10, lng: 20, zoom: 10 } }]),
    newNode('Gal', [{ type: 'Gallery', props: { images: ['a.png', 'b.png'], alts: ['first'] } }]),
    newNode('Mod', [{ type: 'Modal', props: {} }]),
    newNode('Cd', [{ type: 'Countdown', props: { until: '2000-01-01T00:00:00Z', doneText: 'Over' } }]));
  const r = renderPage(pg, makeCtx({ pages: ['index', 'about'] })), b = r.body;
  assert.match(b, /<div class="ic" data-gpsb="[^"]+" role="img" aria-label="Likes"><svg class="gpsb-icon" data-icon="heart"[^>]*><path d=/);
  assert.equal((b.match(/aria-label="Slide \d"/g) ?? []).length, 3);
  assert.match(b, /aria-label="Slide 2" aria-current="true"/);
  assert.ok(r.css.includes('.car > [data-gpsb]:nth-child(2 of [data-gpsb]):not([data-slide])'), 'start slide shown without JS');
  assert.match(b, /role="tab" aria-selected="true" tabindex="0">One &#60;x&#62;<\/button><button type="button" role="tab" aria-selected="false" tabindex="-1">Two</);
  assert.match(b, /<details class="gpsb-acc" name="gpsb-acc-[^"]+" open><summary>Q1<\/summary><div class="gpsb-acc-a"><p>A <strong>1<\/strong><\/p>/);
  assert.match(b, /href="https:\/\/www.instagram.com\/me" aria-label="Instagram" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" fill="currentColor"/);
  assert.match(b, /href="mailto:a@b.c" aria-label="Email"><svg class="gpsb-icon" data-icon="mail"/);
  assert.match(b, /aria-label="example.org"[^>]*><svg class="gpsb-icon" data-icon="globe"/);
  assert.match(b, /<nav class="nav"[^>]*aria-label="Main"><details class="gpsb-menu"><summary class="gpsb-burger" aria-label="Menu">[^]*<a href="index.html">Home<\/a><\/li><li><a href="about.html">About<\/a><\/li><li><a href="#top">Top</);
  // the build marks the current page's link (no script needed)
  assert.match(renderPage(pg, makeCtx({ pages: ['index', 'about'], currentPage: 'about' })).body, /<a href="index.html">Home<\/a><\/li><li><a href="about.html" aria-current="page">About<\/a>/);
  assert.match(b, /<a class="gpsb-vid" href="https:\/\/youtu.be\/aqz-KE-bpKQ"[^>]*><img src="https:\/\/i.ytimg.com\/vi\/aqz-KE-bpKQ\/hqdefault.jpg"/);
  assert.ok(!b.includes('<iframe src="https://www.youtube'), 'no player before a click');
  assert.match(b, /openstreetmap.org\/export\/embed.html\?bbox=19\.82422,9\.89613,20\.17578,10\.10387&#38;layer=mapnik&#38;marker=10\.00000,20\.00000/);
  assert.match(b, /<button type="button" class="gpsb-gal-item" data-i="0" aria-label="Open image 1"><img src="assets\/a.png" alt="first"/);
  assert.match(b, /<dialog class="mod"[^>]*><button type="button" class="gpsb-modal-x"/);
  assert.ok(!/<dialog[^>]* open/.test(b), 'a modal is closed on the page');
  assert.match(renderPage(pg, makeCtx({ editor: true })).body, /<dialog[^>]* open/, 'and open while editing');
  assert.match(b, /<span class="gpsb-cd-done">Over<\/span>/);
  assert.equal(typeof componentDef('Carousel').methods.next, 'function');
  assert.throws(() => registerComponent('Carousel', {}), /built-in/);
}
// classes: unique names are the class; shared names keep it and add one with the object's id (used by the CSS), so
// inserting another object takes no class away
{
  const mk = (id, name) => ({ ...newNode(name), id });
  const pg = mk('root', 'Canvas');
  pg.children = [mk('aa1', 'Hero'), mk('bb2', 'Card'), mk('cc3', 'Card')];
  const cls = html => Object.fromEntries([...html.matchAll(/class="([^"]+)" data-gpsb="(\w+)"/g)].map(m => [m[2], m[1]]));
  const before = cls(renderPage(pg, makeCtx()).body);
  assert.equal(before.aa1, 'hero');
  assert.equal(before.bb2, 'card card-bb2');
  pg.children = [mk('aa1', 'Hero'), mk('bb2', 'Card')];
  assert.equal(cls(renderPage(pg, makeCtx()).body).bb2, 'card', 'one Card: just its name');
  pg.children.push(mk('cc3', 'Card'));
  pg.children.unshift(mk('dd4', 'Card'));
  const after = cls(renderPage(pg, makeCtx()).body), css = renderPage(pg, makeCtx()).css;
  assert.equal(after.bb2, 'card card-bb2', 'adding a second Card keeps .card on the first'); assert.equal(after.dd4, 'card card-dd4');
  assert.ok(css.includes('.card-bb2 {') && !/\.card \{/.test(css), 'generated CSS targets the id class');
}
// formatJSON: short plain arrays/objects on one line, round-trips
{
  const v = { rect: { pos: [0, 24], size: [240, 30] }, props: { text: 'a', list: [{ a: 1 }] }, gone: undefined, e: [] };
  const t = formatJSON(v);
  assert.match(t, /"pos": \[0, 24\]/);
  assert.match(t, /"rect": \{ "pos": \[0, 24\], "size": \[240, 30\] \}/);
  assert.deepEqual(JSON.parse(t), JSON.parse(JSON.stringify(v)));
  assert.ok(t.endsWith('}\n'));
}
// page data: packTree drops defaults, unpackTree restores exactly
{
  const { packTree, unpackTree } = await import('../lib/render.js');
  const t = { id: 'r', name: 'R', active: true, rect: rt({ pos: [5, 0] }), components: [{ type: 'Text', props: { ...withDefaultsOf('Text'), text: 'hi', href: null } }, { type: 'behaviour:Spin', props: { speed: 0 } }, { type: 'component:card', props: { title: '' } }],
    children: [{ id: 'k', name: 'K', active: false, rect: rt({}), components: [{ type: 'Image', props: withDefaultsOf('Image') }], children: [] }, { id: 'n', name: 'N', components: [] }] };
  const p = packTree(structuredClone(t));
  assert.deepEqual(p.rect, { pos: [5, 0] });
  assert.deepEqual(p.children[0].components[0], { type: 'Image' });
  assert.equal(p.children[0].rect && Object.keys(p.children[0].rect).length, 0);
  assert.equal('rect' in p.children[1], false);
  assert.deepEqual(unpackTree(JSON.parse(JSON.stringify(p))), JSON.parse(JSON.stringify({ ...t, children: [t.children[0], { ...t.children[1], active: true }] })));
}
// modulepreload list = the runtime's static import closure + the modules it imports after boot (icons.js: on demand)
{
  const { RUNTIME_MODULES } = await import('../lib/render.js');
  const fsm = await import('node:fs'), seen = new Set();
  const go = f => { if (seen.has(f)) return; seen.add(f); for (const m of fsm.readFileSync(new URL(`../lib/${f}.js`, import.meta.url), 'utf8').matchAll(/(?:^|\n)\s*import\s[^;]*?from\s+'\.\/([\w]+)\.js'|import\('\.\/([\w]+)\.js'\)/g)) if ((m[1] || m[2]) !== 'icons') go(m[1] || m[2]); };
  go('runtime');
  const { RUNTIME_CORE, RUNTIME_OPTIONAL, modulesOf } = await import('../lib/render.js');
  for (const m of ['markdown', 'widgets', 'shapes']) go(m); // components.js imports these when the page needs them
  assert.deepEqual([...seen].sort(), [...RUNTIME_MODULES].sort());
  assert.deepEqual([...RUNTIME_CORE, ...RUNTIME_OPTIONAL].sort(), [...RUNTIME_MODULES].sort());
  // a page loads only the optional modules its components need, and preloads exactly those
  const T = (type, props = {}) => ({ id: type + Math.random().toString(36).slice(2, 6), name: type, active: true, rect: defaultRect(), components: type ? [{ type, props }] : [], children: [] });
  const pageOf = (...kids) => ({ ...T('Canvas'), children: kids });
  assert.deepEqual(modulesOf(pageOf(T('Text'), T('Button'))), []);
  assert.deepEqual(modulesOf(pageOf(T('Carousel'))), ['markdown', 'menu', 'widgets']);
  assert.deepEqual(modulesOf(pageOf(T('Markdown'), T('Shape'), T('Animator'))), ['anim', 'animator', 'markdown', 'shapes']);
  assert.deepEqual(modulesOf(pageOf(T('Image', { lightbox: true }))), ['markdown', 'menu', 'widgets']);
  const html = renderDocument(pageOf(T('Text'), T('Shape')), makeCtx({ pages: ['index'], runtime: 'always' })).html;
  assert.match(html, /id="gpsb-data" data-modules="shapes">/);
  assert.deepEqual([...html.matchAll(/modulepreload" href="gpsb\/(\w+)\.js/g)].map(m => m[1]).sort(), [...RUNTIME_CORE, 'shapes'].sort());
  assert.doesNotMatch(renderDocument(pageOf(T('Text')), makeCtx({ editor: true })).html, /data-modules/, 'the editor loads everything');
}
// NavigationMenu: a * line lists every page (home first; no 404, no collection templates)
{
  const pg = { ...newNode('Canvas'), id: 'root' };
  pg.children = [{ ...newNode('Nav'), id: 'nav', components: [{ type: 'NavigationMenu', props: { items: '*\nBlog | https://x.y/' } }] }];
  const body = renderPage(pg, makeCtx({ pages: ['team-members', 'index', '404', 'post', 'docs/getting-started'], collections: ['post'] })).body;
  assert.deepEqual([...body.matchAll(/<a href="([^"]*)">([^<]*)</g)].map(m => `${m[2]}=${m[1]}`), ['Home=index.html', 'Getting started=docs/getting-started.html', 'Team members=team-members.html', 'Blog=https://x.y/']);
}
// spawning: a page carries the prefabs its Instantiate events, prefab props (or, for behaviours the build can't read,
// values naming a prefab) and project.json spawnable name, plus those they contain or spawn; a fragment renders
// as a child with per-object classes
{
  const { spawnable, renderPage: rp } = await import('../lib/render.js');
  const pf = (name, kids = [], comps = []) => ({ ...newNode(name, comps), id: 'r' + name, children: kids });
  const prefabs = {
    Card: pf('Card', [{ ...newNode('Title', [{ type: 'Text', props: { text: '{{item.title}}' } }]), id: 't1' }, { id: 'inner', name: 'Badge', prefab: 'Badge', rect: defaultRect() }]),
    Badge: pf('Badge', [], [{ type: 'Button', props: { onClick: [{ target: '', call: 'instantiate', arg: 'Toast' }] } }]),
    Toast: pf('Toast'), Coded: pf('Coded'), Unused: pf('Unused'), Script: pf('Script'),
  };
  const pg = canvasNode();
  pg.children.push(newNode('Add', [{ type: 'Button', props: { onClick: [{ target: '', call: 'instantiate', arg: 'Card' }] } }]), newNode('B', [{ type: 'behaviour:Spawner', props: { what: 'Script', other: 'not a prefab' } }]));
  const ctx = makeCtx({ prefabs, spawnable: ['Coded', 'Nope'] });
  assert.deepEqual(spawnable(pg, ctx), ['Badge', 'Card', 'Coded', 'Script', 'Toast']);
  const doc = renderDocument(pg, ctx).html, data = JSON.parse(doc.match(/id="gpsb-data"[^>]*>(.*?)<\/script>/s)[1].replace(/\\u003c/g, '<'));
  assert.deepEqual(Object.keys(data.prefabs).sort(), ['Badge', 'Card', 'Coded', 'Script', 'Toast']);
  assert.equal(data.prefabs.Card.children[0].components[0].props.text, '{{item.title}}', 'item bindings wait for the data');
  assert.equal(data.prefabs.Card.children[0].components[0].props.size, 24, 'defaults filled');
  assert.doesNotMatch(renderDocument(canvasNode(), makeCtx({ prefabs, runtime: 'always' })).html, /"prefabs"/, 'a page that spawns nothing carries none');
  const { needsRuntime } = await import('../lib/render.js');
  assert.equal(needsRuntime(canvasNode(), makeCtx({ prefabs })), false);
  assert.equal(needsRuntime(canvasNode(), makeCtx({ prefabs, spawnable: ['Toast'] })), true, 'a spawnable list brings the runtime (code spawns them)');
  const parent = { ...newNode('List', [{ type: 'VerticalLayoutGroup', props: {} }]), id: 'list' };
  const node = { ...prefabs.Toast, id: 'toast-1' };
  const f = rp(node, makeCtx({}), null, { parent });
  assert.match(f.body, /^<div class="toast toast-toast-1" data-gpsb="toast-1"/);
  assert.match(f.css, /\.toast-toast-1 \{/);
  assert.doesNotMatch(f.css, /:root|gpsb-canvas/);
  const narrow = { ...prefabs.Toast, id: 'toast-2', components: [{ type: 'Image', props: { color: '#ff0000' } }], overrides: { Phone: { 'Image.color': '#0000ff' } } };
  assert.match(rp(narrow, makeCtx({ breakpoints: [{ name: 'Phone', maxWidth: 600 }] }), null, { parent }).css, /@media \(max-width: 600px\) \{\s*\.toast-toast-2 \{[^}]*#0000ff/, 'its breakpoint overrides as @media CSS');
}
// Link: an On Click list runs before the link is followed; with events and no Href it is a <button>
{
  const { needsRuntime } = await import('../lib/render.js');
  const pg = (props) => { const r = canvasNode(); r.children.push({ ...newNode('Go', [{ type: 'Link', props }]), id: 'go' }); return r; };
  const ev = [{ target: 'm', call: 'open', arg: '' }];
  assert.match(renderDocument(pg({ href: 'about' }), makeCtx({})).html, /<a [^>]*href="about"/);
  assert.equal(needsRuntime(pg({ href: 'about' }), makeCtx({})), false, 'a plain link stays script-free');
  assert.match(renderDocument(pg({ href: 'about', onClick: ev }), makeCtx({})).html, /<a [^>]*href="about"/);
  assert.equal(needsRuntime(pg({ href: 'about', onClick: ev }), makeCtx({})), true);
  const b = renderDocument(pg({ onClick: ev }), makeCtx({})).html;
  assert.match(b, /<button [^>]*type="button"[^>]*data-gpsb="go"|<button [^>]*data-gpsb="go"[^>]*type="button"/);
  assert.doesNotMatch(b, /<a [^>]*data-gpsb="go"/);
}
console.log('core ok');
