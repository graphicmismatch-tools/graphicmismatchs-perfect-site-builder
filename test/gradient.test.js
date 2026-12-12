// Gradient colour values (lib/gradient.js, render.js tokenize).
import assert from 'node:assert/strict';
import { parseGradient, gradientCss, solid } from '../lib/gradient.js';
import { renderPage, makeCtx, nodeStyle } from '../lib/render.js';
import { newNode } from '../lib/node.js';

const G = 'linear-gradient(90deg, #ff3366 0%, rgba(0, 0, 255, .5) 50%, $brand)';
const g = parseGradient(G);
assert.deepEqual(g, { type: 'linear', repeating: false, setup: '90deg', stops: [{ color: '#ff3366', pos: '0%' }, { color: 'rgba(0, 0, 255, .5)', pos: '50%' }, { color: '$brand', pos: '' }] });
assert.equal(gradientCss(g), G);
assert.equal(solid('radial-gradient(circle at top, red, blue)'), 'red');
assert.equal(solid('#123456'), '#123456');

const pg = newNode('Canvas', [{ type: 'Canvas', props: {} }]);
const img = newNode('Img', [{ type: 'Image', props: { color: G } }]);
const sh = newNode('Sh', [{ type: 'Shadow', props: { color: G } }]);
const tx = newNode('Tx', [{ type: 'Text', props: { color: '$sunset', text: 'Hi' } }]);
pg.children.push(img, sh, tx);
const ctx = makeCtx({ tokens: { colors: { brand: '#00ff00', sunset: 'linear-gradient(red, $brand)' } } });

const is = nodeStyle(img, pg, ctx);
assert.equal(is['background-image'], 'linear-gradient(90deg, #ff3366 0%, rgba(0, 0, 255, .5) 50%, var(--gpsb-color-brand))', 'gradient: true paints');
assert.equal(is['background-color'], 'transparent');
assert.match(nodeStyle(sh, pg, ctx).filter, /drop-shadow\(0px 4px 8px #ff3366\)/, 'others get the first stop');
assert.equal(nodeStyle(tx, pg, ctx).color, 'red', 'Text: solid colour on the node (gradient token resolved)');
const out = renderPage(pg, ctx);
assert.match(out.body, /<span class="gpsb-text" style="background-image: linear-gradient\(red, var\(--gpsb-color-brand\)\); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;">Hi<\/span>/);
assert.deepEqual(out.data.tokens, { colors: { sunset: 'linear-gradient(red, $brand)' } }, 'gradient tokens reach the runtime');
assert.match(out.css, /--gpsb-color-sunset: linear-gradient\(red, var\(--gpsb-color-brand\)\);/, 'a gradient token\'s variable holds its stops\' variables');
console.log('gradient tests passed');
