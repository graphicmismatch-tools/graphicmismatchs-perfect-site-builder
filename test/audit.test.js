// Accessibility and SEO audit (lib/audit.js).
import assert from 'node:assert/strict';
import { auditSite, parseColor, contrast, RULES } from '../lib/audit.js';
import { makeCtx } from '../lib/render.js';
import { newNode } from '../lib/node.js';
import { templateFiles, TEMPLATES, THEMES } from '../lib/sections.js';
import { expandPrefabs } from '../lib/prefab.js';

// ---------- colours ----------
assert.deepEqual(parseColor('#fff'), [255, 255, 255, 1]);
assert.deepEqual(parseColor('#00000080').slice(0, 3), [0, 0, 0]);
assert.ok(Math.abs(parseColor('#00000080')[3] - 0.5) < 0.01);
assert.deepEqual(parseColor('rgba(10, 20, 30, .5)'), [10, 20, 30, 0.5]);
assert.deepEqual(parseColor('$accent', { colors: { accent: '#ff0000' } }), [255, 0, 0, 1], 'design tokens resolve');
assert.equal(parseColor('linear-gradient(red, blue)'), null);
assert.equal(contrast([0, 0, 0, 1], [255, 255, 255, 1]).toFixed(1), '21.0');
assert.equal(contrast([119, 119, 119, 1], [255, 255, 255, 1]).toFixed(2), '4.48', '#777 on white: just under AA');

// ---------- a page with one of each problem ----------
const n = (name, comps, kids = []) => Object.assign(newNode(name, comps), { children: kids });
const text = (name, t, extra = {}) => n(name, [{ type: 'Text', props: { text: t, ...extra } }]);
const page = n('Canvas', [{ type: 'Canvas', props: { title: '', background: '#ffffff' } }], [
  text('Intro', 'Section', { tag: 'h2' }),
  text('Deep', 'Detail', { tag: 'h4' }),                                                  // h2 -> h4
  text('Pale', 'Hard to read', { color: '#bbbbbb' }),                                       // 1.9:1 on white
  text('Big pale', 'Large type', { color: '#888888', size: 32 }),                         // 3.5:1: fine for large text
  n('Dark band', [{ type: 'Image', props: { color: '#111111' } }], [text('On dark', 'Fine', { color: '#ffffff' })]),
  n('Photo', [{ type: 'Image', props: { sprite: 'img/photo.jpg', element: 'img' } }]),     // no alt
  n('Missing', [{ type: 'Image', props: { sprite: 'img/nope.png' } }]),                    // not in assets
  n('Icon link', [{ type: 'Link', props: { href: 'about' } }, { type: 'Image', props: { sprite: 'img/photo.jpg' } }]), // no text, no alt
  n('Vague', [{ type: 'Link', props: { href: 'about#team' } }], [text('Label', 'Click here')]),
  n('Broken', [{ type: 'Link', props: { href: 'contcat' } }], [text('Label', 'Contact us')]),
  n('Anchor', [{ type: 'Link', props: { href: '#prices' } }], [text('Label', 'See prices')]),
  n('File', [{ type: 'Link', props: { href: 'resume.pdf' } }], [text('Label', 'My résumé')]), // public/ file: not a page
  n('Bound', [{ type: 'Link', props: { href: 'post/{{item.slug}}' } }], [text('Label', '{{item.title}}')]), // unknown: not reported
  n('Empty button', [{ type: 'Button', props: {} }]),
  n('Field', [{ type: 'InputField', props: {} }]),
  n('Unset', [{ type: 'Form', props: { provider: 'formspree' } }]), n('Pasted', [{ type: 'Form', props: { provider: 'formspree', formId: 'https://formspree.io/f/xyzabcd' } }]), n('Url id', [{ type: 'Form', props: { provider: 'basin', formId: 'https://example.com/f/x' } }]), n('Base only', [{ type: 'Form', props: { provider: 'formspree', formId: 'https://formspree.io/f/' } }]), n('Wrong service', [{ type: 'Form', props: { provider: 'formspree', formId: 'https://usebasin.com/f/abc' } }]), n('Set', [{ type: 'Form', props: { provider: 'formspree', formId: 'abc' } }]),
  n('Signup', [{ type: 'Form', props: {} }], [n('Unnamed', [{ type: 'InputField', props: { placeholder: 'Email' } }]), n('Named', [{ type: 'InputField', props: { placeholder: 'Name', name: 'name' } }]), n('Radio', [{ type: 'Toggle', props: { group: 'g' } }])]),
  n('Frame', [{ type: 'IFrame', props: { src: 'https://example.com' } }]),
  n('Prices', [{ type: 'Element', props: { id: 'pricing' } }]),
]);
const about = n('Canvas', [{ type: 'Canvas', props: { title: 'About us', description: 'Who we are.' } }], [
  text('Heading', 'About', { tag: 'h1' }),
  n('Team', [{ type: 'Element', props: { id: 'team' } }]),
  n('Body', [{ type: 'Markdown', props: { text: '## Story\n\n[back home](index)\n\n```\n# not a heading\n```\n\n## Team' } }]),
]);
const about2 = n('Canvas', [{ type: 'Canvas', props: { title: 'About us', description: 'Again.' } }], [text('H', 'Hi', { tag: 'h1' })]);
const pages = { index: page, about, about2 };
const assets = [{ path: 'img/photo.jpg', type: 'image', size: 900 * 1024 }];
const f = auditSite({ pages, ctx: makeCtx({ pages: Object.keys(pages) }), assets });
const on = (rule, name) => f.filter(x => x.rule === rule && (!name || x.name === name));

assert.equal(on('page-title').length, 1, 'index has no title');
assert.equal(on('page-description').map(x => x.page).join(), 'index');
assert.equal(on('no-h1').map(x => x.page).join(), 'index');
assert.equal(on('heading-skip', 'Deep').length, 1);
assert.equal(on('heading-skip').length, 1, 'Markdown headings count, fenced code does not');
assert.equal(on('contrast').map(x => x.name).join(), 'Pale', 'large text and text on a dark band pass');
assert.match(on('contrast')[0].message, /1\.\d\d:1 between #bbbbbb and #ffffff/);
assert.equal(on('img-alt').map(x => x.name).join(), 'Photo');
assert.equal(on('missing-asset').map(x => x.name).join(), 'Missing');
assert.equal(on('heavy-image').length, 2, 'every object showing the 900 KB photo');
assert.equal(on('link-name').map(x => x.name).join(), 'Icon link');
assert.equal(on('link-text').map(x => x.name).join(), 'Vague');
assert.equal(on('broken-link').map(x => x.name).join(), 'Broken', 'a file name and a bound URL are not reported');
assert.equal(on('missing-anchor').map(x => x.name).join(), 'Anchor', 'about#team exists; #prices does not');
assert.equal(on('button-name').map(x => x.name).join(), 'Empty button');
assert.equal(on('field-label').map(x => x.name).join(), 'Field');
assert.equal(on('form-unconnected').map(x => x.name).join(), 'Unset,Base only'); // the service's base with no id sends nothing
assert.ok(on('form-unconnected').every(x => x.level === 'info') && /Not set up yet/.test(on('form-unconnected')[0].message), "a form that isn't set up yet is a note");
assert.equal(on('form-id').map(x => x.name).join(), 'Url id,Wrong service');
assert.equal(on('form-id', 'Wrong service')[0].message, 'This looks like a basin form address: set Provider to basin.'); // a pasted address of the service's own form is fine
assert.equal(on('field-unnamed').map(x => x.name).join(), 'Unnamed'); // only inside a Form; a radio's group names it
assert.equal(on('iframe-title').map(x => x.name).join(), 'Frame');
assert.equal(on('duplicate-title').map(x => x.page).sort().join(), 'about,about2');
assert.ok(f.every(x => RULES[x.rule] && x.level === RULES[x.rule].level && x.page && x.id && x.message), 'every finding is complete');
assert.deepEqual([...new Set(f.map(x => x.level))], ['error', 'warning', 'info'].filter(l => f.some(x => x.level === l)), 'errors first');
assert.equal(f.filter(x => x.page === 'about').length, 1, 'about: only its duplicate title');

// collection pages: a path that finds nothing, an empty list, duplicate slugs
{
  const col = (path, extra = {}) => n('Canvas', [{ type: 'Canvas', props: { title: '{{item.title}}', description: 'D', collection: 'data/posts.json', collectionPath: path, ...extra } }], [text('T', '{{item.title}}', { tag: 'h1' })]);
  const json = { 'data/posts.json': { posts: [{ slug: 'a' }, { slug: 'b' }, { slug: 'A' }], none: [] } };
  const run = pg => auditSite({ pages: { post: pg }, ctx: makeCtx({ pages: ['post'], collections: ['post'], json }), assets: [{ path: 'data/posts.json', type: 'json', size: 10 }] }).filter(x => ['collection-empty', 'duplicate-slug'].includes(x.rule));
  assert.match(run(col('post')).map(x => x.rule + ': ' + x.message).join(), /^collection-empty: .*"post" finds no list/);
  assert.match(run(col('none')).map(x => x.message).join(), /is empty/);
  assert.match(run(col('posts')).map(x => x.rule + ': ' + x.message).join(), /^duplicate-slug: .*"a"/);
  assert.equal(run(col('posts', { groupBy: 'tags' })).length, 0, 'groups are slugged by name');
  // no breakpoints in project.json: the default ones are audited; an h1 hidden at Tablet leaves Tablet without one
  const hid = n('Canvas', [{ type: 'Canvas', props: { title: 'T', description: 'D' } }], [Object.assign(text('H', 'Hello', { tag: 'h1' }), { overrides: { Tablet: { active: false } } })]);
  assert.deepEqual(auditSite({ pages: { index: hid }, ctx: makeCtx({ pages: ['index'] }) }).map(f => `${f.rule} ${f.variant}`), ['no-h1 Tablet']);
  // fields some items lack, unclear drafts; a Markdown collection needs no path
  const j2 = { 'data/p.json': [{ title: 'A', excerpt: 'x', draft: 'yes' }, { title: 'B' }, { title: 'C', draft: false }], 'content/notes': [{ slug: 'n' }] };
  const run2 = (pg, rules) => auditSite({ pages: { post: pg }, ctx: makeCtx({ pages: ['post'], collections: ['post'], json: j2 }), assets: [] }).filter(x => rules.includes(x.rule));
  const tpl = n('Canvas', [{ type: 'Canvas', props: { title: '{{item.title}}', description: 'D', collection: 'data/p.json' } }],
    [text('T', '{{item.title}}', { tag: 'h1' }), text('E', '{{item.excerpt}}'), text('S', '{{item.sub | default: -}}')]);
  const f2 = run2(tpl, ['binding-missing', 'draft-unclear']);
  assert.deepEqual(f2.map(x => x.rule + ':' + x.name), ['binding-missing:E', 'draft-unclear:Canvas'], JSON.stringify(f2));
  assert.match(f2[0].message, /\{\{item\.excerpt\}\} finds no field in 2 of 3 items .*"B", "C"/);
  const rep = n('Canvas', [{ type: 'Canvas', props: { title: 'T', description: 'D' } }], [n('List', [{ type: 'Repeat', props: { source: 'data/p.json' } }], [text('E', '{{item.excerpt}}')])]);
  assert.deepEqual(run2(rep, ['binding-missing']).map(x => x.name), ['E'], 'Repeats over a file are checked too');
  const md = n('Canvas', [{ type: 'Canvas', props: { title: 'T', description: 'D', collection: 'content/notes', collectionPath: 'posts' } }]);
  assert.match(run2(md, ['collection-empty'])[0].message, /leave Collection Path empty/);
}

// breakpoints and languages: their overrides are checked too, and reported with their name
{
  const pale = Object.assign(text('Tagline', 'Readable', { color: '#111111' }), { overrides: { Phone: { 'Text.color': '#cccccc' } } });
  const btn = Object.assign(n('Go', [{ type: 'Button', props: {} }], [Object.assign(text('Label', 'Go', {}), { overrides: { 'lang:fr': { 'Text.text': '' } } })]));
  const pg = n('Canvas', [{ type: 'Canvas', props: { title: 'T', description: 'D', background: '#ffffff' } }], [text('H', 'Title', { tag: 'h1' }), pale, btn]);
  const f = auditSite({ pages: { pg }, ctx: makeCtx({ pages: ['pg'], breakpoints: [{ name: 'Phone', maxWidth: 600 }] }), assets: [], project: { languages: [{ code: 'en', name: 'English' }, { code: 'fr', name: 'Français' }] } });
  assert.deepEqual(f.map(x => `${x.rule}@${x.variant}:${x.name}`).sort(), ['button-name@Français:Go', 'contrast@Phone:Tagline']);
  assert.match(f.find(x => x.rule === 'contrast').message, /^Phone: Contrast/);
}

// nesting: interactive inside a link or button; objects inside a <p>
{
  const pg = n('Canvas', [{ type: 'Canvas', props: { title: 'T', description: 'D' } }], [text('H', 'Title', { tag: 'h1' }),
    n('Card link', [{ type: 'Link', props: { href: '#x' } }], [text('Name', 'Card'), n('Buy', [{ type: 'Button', props: {} }], [text('L', 'Buy')])]),
    n('Para', [{ type: 'Text', props: { text: 'Hi', tag: 'p' } }], [text('Inner', 'x')]),
    n('Div', [{ type: 'Text', props: { text: 'Hi', tag: 'div' } }], [text('Inner2', 'x')])]);
  const f = auditSite({ pages: { pg }, ctx: makeCtx({ pages: ['pg'] }), assets: [] }).filter(x => x.rule === 'invalid-nesting');
  assert.deepEqual(f.map(x => x.name), ['Buy', 'Para']);
}

// inactive objects and colours behind an image aren't judged
const hidden = n('Canvas', [{ type: 'Canvas', props: { title: 'H', description: 'D' } }], [text('T', 'Title', { tag: 'h1' }),
  Object.assign(text('Off', 'Pale', { color: '#eeeeee' }), { active: false }),
  n('Hero', [{ type: 'Image', props: { sprite: 'img/photo.jpg' } }], [text('Over photo', 'Pale', { color: '#eeeeee' })])]);
assert.equal(auditSite({ pages: { hidden }, ctx: makeCtx({ pages: ['hidden'] }), assets }).filter(x => x.rule === 'contrast').length, 0);

// ---------- the starter templates pass their own audit in every theme (placeholder pictures and the forms' service aside) ----------
for (const t of Object.keys(TEMPLATES)) for (const th of Object.keys(THEMES)) {
  const files = templateFiles(t, 'Site', th), P = { pages: {}, json: {}, assets: [] };
  for (const [file, body] of Object.entries(files)) {
    if (file.startsWith('pages/')) P.pages[file.slice(6, -5)] = JSON.parse(body);
    else if (file.startsWith('assets/')) { P.assets.push({ path: file.slice(7), type: /\.svg$/.test(file) ? 'image' : 'json', size: body.length }); if (file.endsWith('.json')) P.json[file.slice(7)] = JSON.parse(body); }
  }
  const prefabs = Object.fromEntries(Object.entries(files).filter(([f]) => f.startsWith('prefabs/')).map(([f, b]) => [f.slice(8, -12), JSON.parse(b)]));
  for (const tree of Object.values(P.pages)) expandPrefabs(tree, prefabs);
  const project = JSON.parse(files['project.json']);
  const cols = Object.keys(P.pages).filter(p => P.pages[p].components.find(c => c.type === 'Canvas')?.props?.collection);
  const found = auditSite({ pages: P.pages, ctx: makeCtx({ pages: Object.keys(P.pages), collections: cols, json: P.json, tokens: project.tokens }), assets: P.assets, project })
    .filter(x => x.rule !== 'form-unconnected' && x.rule !== 'feed-site-url'); // notes until the owner picks a form service and a Site URL
  assert.deepEqual(found.map(x => `${x.page} › ${x.name}: ${x.message}`), [], `template ${t} / theme ${th}`);
}

// an RSS feed without the project's Site URL: a note (the build leaves the feed out)
{
  const feedPage = Object.assign(newNode('Posts', [{ type: 'Canvas', props: { collection: 'posts.json', feed: true } }]), { children: [] });
  const run = project => auditSite({ pages: { post: feedPage }, ctx: makeCtx({ pages: ['post'], collections: ['post'] }), project }).filter(x => x.rule === 'feed-site-url');
  assert.equal(run({}).length, 1);
  assert.equal(run({})[0].level, 'info');
  assert.equal(run({ siteUrl: 'https://example.com/' }).length, 0);
}
console.log('audit tests passed');

// ---------- spawning: Instantiate events, prefab fields and project.json spawnable must name existing prefabs ----------
{
  const pg = n('Canvas', [{ type: 'Canvas', props: { title: 'S', description: 'D' } }], [
    n('Good', [{ type: 'Button', props: { onClick: [{ target: '', call: 'instantiate', arg: 'Card' }] } }], [text('L', 'Add')]),
    n('Bad', [{ type: 'Button', props: { onClick: [{ target: '', call: 'instantiate', arg: 'Crad' }, { target: '', call: 'instantiate', arg: '' }] } }], [text('L', 'Add')]),
  ]);
  const f = auditSite({ pages: { index: pg }, ctx: makeCtx({ pages: ['index'], prefabs: { Card: n('Card', []) } }), assets: [], project: { spawnable: ['Card', 'Gone'] } }).filter(x => x.rule === 'prefab-missing');
  assert.deepEqual(f.map(x => `${x.name}: ${x.message}`), [
    'Bad: Button › onClick: Prefab.Instantiate names "Crad", which the project doesn\'t have.',
    'Bad: Button › onClick: Prefab.Instantiate has no prefab picked.',
    'spawnable: "Gone" in project.json › spawnable is not a prefab of the project.']);
  console.log('audit spawning ok');
}
