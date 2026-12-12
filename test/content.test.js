// Collections: lib/content.js, binding filters, Repeat sort/group/paging, and a built blog (drafts, tag pages, pages, RSS).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findCollections, fieldsOf, inferType, statusOf, publishedJSON, sortItems, groupItems, slugify, titleOf, rssFeed, feedFields, inferSchema, parseFrontMatter, markdownCollections, toMarkdownFile, boundFields, guessType } from '../lib/content.js';
import { bind, makeCtx, repeatItems, collectionItems, collectionScope, pageCount, renderPage, wordCount } from '../lib/render.js';
import { showIf } from '../lib/components.js';
import { newNode } from '../lib/node.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- content.js ----------
const posts = [
  { title: 'B', date: '2024-02-01', tags: ['JS', 'Café'], draft: true },
  { title: 'A', date: '2024-03-01', tags: ['js'], cover: 'img/a.png', body: 'x\ny' },
  { title: 'C', tags: [], publishAt: '2999-01-01T00:00:00Z' },
];
const json = { 'data/p.json': { posts, site: { name: 'x' } }, 'data/team.json': [{ name: 'Ann' }], 'data/p.schema.json': { path: 'posts', fields: { title: { type: 'string' } } }, 'data/empty.json': { list: [] } };
assert.deepEqual(findCollections(json).map(c => [c.file, c.path, c.items.length, !!c.schema]), [['data/p.json', 'posts', 3, true], ['data/team.json', '', 1, false]]);
assert.deepEqual(fieldsOf(posts, json['data/p.schema.json']).map(f => `${f.name}:${f.type}`), ['title:string', 'date:date', 'tags:tags', 'cover:image', 'body:markdown']);
assert.equal(inferType('x', [1, 2]), 'number');
assert.equal(inferType('x', [true]), 'bool');
assert.equal(inferType('when', ['2024-01-01T10:00']), 'datetime');
assert.equal(inferType('link', ['https://a.b']), 'url');
assert.equal(inferType('meta', [{ a: 1 }]), 'json');
assert.equal(inferType('draft', []), 'bool');
assert.deepEqual(inferSchema({ path: 'posts', items: posts }).fields.date, { type: 'date' });
assert.deepEqual(posts.map(p => statusOf(p, null)), ['draft', 'published', 'scheduled']);
assert.equal(statusOf({ hidden: true }, { draft: 'hidden' }), 'draft', 'schema field names');
const pub = publishedJSON(json);
assert.deepEqual(pub['data/p.json'].posts.map(p => p.title), ['A']);
assert.equal(pub['data/team.json'], json['data/team.json'], 'unchanged files are the same object');
assert.equal(pub['data/p.json'].site, json['data/p.json'].site);
assert.equal(json['data/p.json'].posts.length, 3, 'the source is not modified');
assert.deepEqual(sortItems(posts, '-date').map(p => p.title), ['A', 'B', 'C'], 'empty last, descending');
assert.deepEqual(sortItems(posts, 'date').map(p => p.title), ['B', 'A', 'C'], 'empty last, ascending');
assert.deepEqual(sortItems([{ n: 'item 10' }, { n: 'item 9' }], 'n').map(x => x.n), ['item 9', 'item 10'], 'natural order');
assert.deepEqual(groupItems(posts, 'tags').map(g => `${g.name}/${g.slug}/${g.count}`), ['Café/cafe/1', 'JS/js/2']);
assert.equal(slugify('Café Life & C++'), 'cafe-life-c');
assert.equal(titleOf({ name: 'Ann' }), 'Ann');
assert.equal(titleOf({ x: '' }), '(untitled)');
const rss = rssFeed({ title: 'T & co', link: 'https://x/', self: 'https://x/f.xml' }, [{ title: '<A>', link: 'https://x/a', date: '2024-03-01', description: 'd', categories: ['js'] }]);
assert.match(rss, /<title>T &#38; co<\/title>/);
assert.match(rss, /<title>&#60;A&#62;<\/title>\n\s+<link>https:\/\/x\/a<\/link>/);
assert.match(rss, /<pubDate>Fri, 01 Mar 2024 00:00:00 GMT<\/pubDate>/);
assert.deepEqual(feedFields({ title: 'A', summary: 's', date: 'd', tags: ['x'] }), { title: 'A', description: 's', date: 'd', categories: ['x'] });

// ---------- binding filters ----------
const ctx = makeCtx({ json: { 'p.json': { posts } } });
const sc = { item: { title: 'Café Life', date: '2024-03-01', tags: ['a', 'b'], n: '' } };
assert.equal(bind('{{item.title | slug}}', ctx, sc), 'cafe-life');
assert.equal(bind('{{item.title | upper}} {{item.tags | length}}', ctx, sc), 'CAFÉ LIFE 2');
assert.equal(bind('{{item.date | date}}', ctx, sc), 'March 1, 2024');
assert.equal(bind('{{item.date | date: short}}', { ...ctx, lang: 'de' }, sc), '01.03.24');
assert.equal(bind('{{item.tags | join: " / "}}', ctx, sc), 'a / b');
assert.equal(bind('{{item.tags | first | upper}}', ctx, sc), 'A');
assert.equal(bind('{{item.n | default: none}} {{item.missing | default: -}}', ctx, sc), 'none -');
assert.equal(bind('{{item.title | nope}} [{{item.missing | upper}}] [{{item.excerpt}}]', ctx, sc), '{{item.title | nope}} [] []', 'unknown filters stay as written; a field the item lacks shows nothing');
assert.equal(bind('{{item.x}} {{data/none.json:a}}', ctx, null), '{{item.x}} {{data/none.json:a}}', 'without an item, or from a file, a binding that finds nothing stays');
assert.equal(bind('{{p.json:posts[1].title | lower}}', ctx), 'a');

// ---------- Repeat: sort, group, paging ----------
const rp = { source: 'p.json', path: 'posts', sortBy: '-date', groupBy: '', limit: 0, pageSize: 2 };
assert.deepEqual(repeatItems(rp, ctx, null).map(p => p.title), ['A', 'B']);
assert.deepEqual(repeatItems(rp, ctx, { pagination: { page: 2 } }).map(p => p.title), ['C']);
assert.deepEqual(repeatItems({ ...rp, pageSize: 0, groupBy: 'tags' }, ctx, null).map(g => g.slug), ['cafe', 'js']);
const page = newNode('C', [{ type: 'Canvas', props: {} }]);
page.children.push(newNode('L', [{ type: 'Repeat', props: rp }]));
assert.equal(pageCount(page, ctx), 2);
const tpl = newNode('T', [{ type: 'Canvas', props: { collection: 'p.json', collectionPath: 'posts', groupBy: 'tags' } }]);
assert.deepEqual(collectionItems(tpl, ctx).map(x => [x.slug, x.item.count]), [['cafe', 1], ['js', 2]]);

// ---------- a built blog: test/fixtures/blog ----------
const OUT = path.join(ROOT, '.tmp/content-blog');
fs.rmSync(OUT, { recursive: true, force: true });
const b = spawnSync(process.execPath, ['cli.js', 'build', 'test/fixtures/blog', '--out', OUT], { cwd: ROOT, encoding: 'utf8' });
assert.equal(b.status, 0, b.stderr);
const read = f => fs.readFileSync(path.join(OUT, f), 'utf8'), text = f => read(f).replace(/<script[^]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const has = f => fs.existsSync(path.join(OUT, f));
assert.ok(has('post/rivers.html') && !has('post/secret.html') && !has('post/future.html'), 'drafts and scheduled posts are not published');
assert.ok(has('tags/travel.html') && has('tags/travel/2.html') && has('tags/cafe-life.html') && has('blog/2.html') && !has('blog/3.html'));
assert.match(text('blog.html'), /Rivers · April 12, 2026 Mountains · March 1, 2026 ← Previous 1 2 Next →/);
assert.match(text('blog/2.html'), /Café mornings · February 10, 2026 First light · January 5, 2026/);
assert.match(read('blog/2.html'), /<a class="gpsb-pg-prev" href="..\/blog.html">← Previous<\/a><a class="gpsb-pg-n" href="..\/blog.html">1<\/a><a class="gpsb-pg-n" href="..\/blog\/2.html" aria-current="page">2<\/a><span class="gpsb-pg-next" aria-disabled="true">/);
assert.match(text('blog.html'), /Café Life \(1\) Photography \(2\) Travel \(3\)/, 'tag cloud: drafts not counted');
assert.match(read('post/rivers.html'), /href="..\/tags\/travel.html"[^]*href="..\/tags\/photography.html"/);
assert.match(text('post/rivers.html'), /Apr 12, 2026 · Travel\/Photography/);
assert.match(text('tags/travel.html'), /Travel: 3 posts Rivers Mountains/);
assert.match(text('tags/travel/2.html'), /First light/);
const feed = read('post/feed.xml');
assert.deepEqual([...feed.matchAll(/<item>\s*<title>([^<]+)/g)].map(m => m[1]), ['Rivers', 'Mountains', 'Café mornings', 'First light']);
assert.match(read('index.html'), /<link rel="alternate" type="application\/rss\+xml" title="Field Notes" href="post\/feed.xml">/);
assert.match(read('sitemap.xml'), /blog\/2.html[^]*tags\/travel\/2.html/);
const clean = spawnSync(process.execPath, ['-e', `
  const { build } = await import('./cli.js');
  const fs = await import('node:fs');
  fs.cpSync('test/fixtures/blog', '.tmp/content-clean', { recursive: true });
  fs.writeFileSync('.tmp/content-clean/project.json', JSON.stringify({ name: 'x', siteUrl: 'https://x.example/', cleanUrls: true }));
  await build('.tmp/content-clean', '.tmp/content-clean-out');`], { cwd: ROOT, encoding: 'utf8', input: '' });
assert.equal(clean.status, 0, clean.stderr);
const c2 = fs.readFileSync(path.join(ROOT, '.tmp/content-clean-out/blog/2/index.html'), 'utf8');
assert.match(c2, /<a class="gpsb-pg-prev" href="..\/..\/blog\/">/, 'clean URLs');
assert.ok(fs.existsSync(path.join(ROOT, '.tmp/content-clean-out/tags/travel/2/index.html')));
fs.rmSync(path.join(ROOT, '.tmp/content-clean'), { recursive: true, force: true });
// ---------- reading time, neighbours, Show If ----------
assert.equal(wordCount('# Title\n\nSome **bold** words, a [link](https://example.com/x) and <b>html</b>.\n\n```\ncode is not counted\n```'), 8);
const rc = makeCtx();
assert.equal(bind('{{item.body | words}} words, {{item.body | readingTime}} min', rc, { item: { body: 'word '.repeat(450) } }), '450 words, 2 min');
assert.equal(bind('{{item.body | readingTime: 100}}', rc, { item: { body: 'word '.repeat(450) } }), '5', 'words a minute as the argument');
assert.equal(bind('{{item.body | readingTime}}', rc, { item: { body: 'Short.' } }), '1', 'at least a minute');
const three = [{ slug: 'a', item: { title: 'A' }, index: 0 }, { slug: 'b', item: { title: 'B' }, index: 1 }, { slug: 'c', item: { title: 'C' }, index: 2 }];
assert.deepEqual(collectionScope(three, 1, 'post'), { item: { title: 'B' }, index: 1, prev: { title: 'A' }, next: { title: 'C' }, prevLink: 'post/a', nextLink: 'post/c' });
assert.deepEqual(collectionScope(three, 0, 'post'), { item: { title: 'A' }, index: 0, next: { title: 'B' }, prevLink: '', nextLink: 'post/b' });
assert.equal(bind('{{prev.title}}', rc, collectionScope(three, 0, 'post')), '', 'no previous item: shows nothing');
for (const [p, want] of [[{ value: 'x' }, true], [{ value: '' }, false], [{ value: 'false' }, false], [{ value: '{{prev.title}}' }, false], [{ value: ' ', when: 'not set' }, true],
  [{ value: 'yes', when: 'equals', to: 'yes' }, true], [{ value: 'no', when: 'equals', to: 'yes' }, false], [{ value: 'no', when: 'not equals', to: 'yes' }, true]])
  assert.equal(showIf({ when: 'set', ...p }), want, JSON.stringify(p));
const card = Object.assign(newNode('Older', [{ type: 'Link', props: { href: '{{nextLink}}' } }, { type: 'VerticalLayoutGroup', props: {} }, { type: 'ShowIf', props: { value: '{{nextLink}}' } }]), { children: [] });
const pg = Object.assign(newNode('Page', [{ type: 'Canvas', props: {} }]), { children: [card] });
const cssOf = sc => renderPage(pg, makeCtx({ pages: [], collections: ['post'] }), sc).css.match(/\.older \{[^}]*\}/)[0];
assert.match(cssOf(collectionScope(three, 2, 'post')), /display: none/, 'hidden on the last item, even with a layout group');
assert.doesNotMatch(cssOf(collectionScope(three, 1, 'post')), /display: none/);
assert.match(renderPage(pg, makeCtx({ pages: [], collections: ['post'] }), collectionScope(three, 1, 'post')).body, /href="post\/c\.html"/, 'nextLink resolves to the item page');

// ---------- Markdown files as collection items ----------
assert.deepEqual(parseFrontMatter('---\ntitle: "Hi: there"\ndate: 2026-05-01\ndraft: false\nn: 3\ntags: [a, "b, c"]\nauthors:\n  - Ann\n  - Bo\nnone:\n# comment\n---\n\n# Body\n'),
  { data: { title: 'Hi: there', date: '2026-05-01', draft: false, n: 3, tags: ['a', 'b, c'], authors: ['Ann', 'Bo'], none: null }, body: '# Body\n' });
assert.deepEqual(parseFrontMatter('Just text'), { data: {}, body: 'Just text' });
// text stays text: no comment cutting, no number guessing; blocks and nested fields
assert.deepEqual(parseFrontMatter('---\ntitle: C# tips #1\nversion: 1.10\nzip: 01234\nn: 3\n---\n').data, { title: 'C# tips #1', version: '1.10', zip: '01234', n: 3 });
assert.deepEqual(parseFrontMatter('---\nsummary: >\n  one\n  two\ncode: |-\n  a\n    b\nauthor:\n  name: Ann\n  links:\n    - x\nsteps:\n  - name: A\n    n: 1\n  - name: B\n---\n').data,
  { summary: 'one two\n', code: 'a\n  b', author: { name: 'Ann', links: ['x'] }, steps: [{ name: 'A', n: 1 }, { name: 'B' }] });
assert.throws(() => parseFrontMatter('---\na: {x: 1}\n---\n'), /line 2/);
assert.throws(() => parseFrontMatter('---\na: 1\na: 2\n---\n'), /set twice/);
assert.throws(() => parseFrontMatter('---\ntitle: x\n'), /no closing/);
assert.deepEqual(parseFrontMatter('---\r\ntitle: Windows\r\n---\r\nbody'), { data: { title: 'Windows' }, body: 'body' });
const mdErrs = [];
assert.deepEqual(markdownCollections({ 'posts/b.md': '---\ntitle: B\n---\nbb', 'posts/a.md': '---\ntitle: A\nslug: custom\n---\naa', 'loose.md': 'x', 'posts/bad.md': '---\n: what\n---\n', 'posts/c.md': '---\nslug: b\n---\n' }, mdErrs),
  { 'content/posts': [{ slug: 'custom', title: 'A', body: 'aa' }, { slug: 'b', title: 'B', body: 'bb' }] });
assert.deepEqual(mdErrs.map(e => e.file), ['content/loose.md', 'content/posts/bad.md', 'content/posts/c.md']);
assert.match(mdErrs[2].error, /slug "b" is already used/);
{ // file names compared as URLs: "Hello World.md" and "hello-world.md" would be one page
  const e = []; markdownCollections({ 'p/Hello World.md': 'a', 'p/hello-world.md': 'b' }, e);
  assert.match(e[0]?.error ?? '', /slug "hello-world" is already used .*"Hello World".*hello-world/);
}
// comments after true/false/null/numbers/quoted text and lists are left out; after plain text they are part of it
assert.deepEqual(parseFrontMatter('---\ndraft: true # not ready\nn: 3 # c\nq: "a" # c\nt: [a, b] # c\nx: C# tips #1\n---\n').data,
  { draft: true, n: 3, q: 'a', t: ['a', 'b'], x: 'C# tips #1' });
// list items: a ` # …` after an unquoted item is a comment
assert.deepEqual(parseFrontMatter('---\ntags:\n  - Travel   # main\n  - "a # b"\n---\n').data, { tags: ['Travel', 'a # b'] });
{ // saving with the file's text: only changed fields are rewritten, the rest keeps its lines (comments, >, block lists)
  const orig = '---\n# my post\ntitle: Hello\ndraft: true # not yet\nsummary: >\n  folded\n  text\n\ntags:\n- a\n- b\n---\n\nBody\n';
  const it = { slug: 'hello', ...parseFrontMatter(orig).data, body: parseFrontMatter(orig).body };
  assert.equal(toMarkdownFile(it, 'hello', orig), orig, 'unchanged: byte for byte');
  assert.equal(toMarkdownFile({ ...it, draft: false, title: 'Hi', n: 2 }, 'hello', orig), orig.replace('title: Hello', 'title: Hi').replace('draft: true', 'draft: false').replace('- b\n---', '- b\nn: 2\n---'));
  const { tags, ...noTags } = it;
  assert.doesNotMatch(toMarkdownFile({ ...noTags, body: 'New' }, 'hello', orig), /tags|- a|Body/);
  assert.deepEqual(parseFrontMatter(toMarkdownFile({ ...it, tags: ['x'] }, 'hello', orig)).data.tags, ['x']);
}
// a draft field holding anything but false/no/off/0/empty keeps the item a draftassert.deepEqual(['cover', 'excerpt', 'tags', 'website', 'date', 'featured', 'name'].map(guessType), ['image', 'text', 'tags', 'url', 'date', 'bool', 'string']);

assert.deepEqual(['yes', 'true', 1, 'maybe', false, 'false', 'no', '', 0, null].map(d => statusOf({ draft: d })),
  ['draft', 'draft', 'draft', 'draft', 'published', 'published', 'published', 'published', 'published', 'published']);

const MD = path.join(ROOT, '.tmp/content-md');
fs.rmSync(MD, { recursive: true, force: true });
for (const d of ['pages', 'content/notes']) fs.mkdirSync(path.join(MD, d), { recursive: true });
fs.writeFileSync(path.join(MD, 'project.json'), JSON.stringify({ name: 'md' }));
const note = (f, fm, body) => fs.writeFileSync(path.join(MD, 'content/notes', f), `---\n${fm}\n---\n${body}`);
note('first.md', 'title: First note\ndate: 2026-01-02\ntags: [Life]', 'Hello **world**, from a file.');
note('second.md', 'title: Second note\ndate: 2026-03-04\ntags:\n  - Work\n  - Life', '## Part one\n\nMore words here.');
note('wip.md', 'title: Not ready\ndate: 2026-04-01\ndraft: true', 'Secret.');
const mdNode = (name, comps, kids = []) => Object.assign(newNode(name, comps), { children: kids });
fs.writeFileSync(path.join(MD, 'pages/note.json'), JSON.stringify(mdNode('Canvas', [{ type: 'Canvas', props: { title: '{{item.title}}', collection: 'content/notes', sortBy: '-date' } }], [
  mdNode('Title', [{ type: 'Text', props: { text: '{{item.title}}', tag: 'h1' } }]),
  mdNode('Body', [{ type: 'Markdown', props: { text: '{{item.body}}' } }]),
  mdNode('Older', [{ type: 'Link', props: { href: '{{nextLink}}' } }, { type: 'ShowIf', props: { value: '{{nextLink}}' } }], [mdNode('L', [{ type: 'Text', props: { text: 'Older: {{next.title}}' } }])]),
])));
fs.writeFileSync(path.join(MD, 'pages/index.json'), JSON.stringify(mdNode('Canvas', [{ type: 'Canvas', props: { title: 'Notes' } }], [
  mdNode('List', [{ type: 'Repeat', props: { source: 'content/notes', sortBy: '-date' } }], [mdNode('Item', [{ type: 'Link', props: { href: 'note/{{item.slug}}' } }, { type: 'Text', props: { text: '{{item.title}} ({{item.tags | join}})' } }])]),
])));
const mb = spawnSync(process.execPath, ['cli.js', 'build', MD], { cwd: ROOT, encoding: 'utf8' });
assert.equal(mb.status, 0, mb.stderr);
assert.equal(mb.stderr, '', 'no warnings');
assert.deepEqual(fs.readdirSync(path.join(MD, 'dist/note')).filter(f => f.endsWith('.html')).sort(), ['first.html', 'second.html'], 'one page per file; the draft left out');
const second = fs.readFileSync(path.join(MD, 'dist/note/second.html'), 'utf8');
assert.match(second, /<title>Second note<\/title>/);
assert.match(second, /<h2 id="part-one">Part one<\/h2>/, 'the body is Markdown');
assert.match(second, /href="\.\.\/note\/first\.html"[^]*Older: First note/, 'neighbours in date order');
const mdIndex = fs.readFileSync(path.join(MD, 'dist/index.html'), 'utf8');
assert.match(mdIndex, /href="note\/second\.html"[^]*Second note \(Work, Life\)[^]*href="note\/first\.html"[^]*First note \(Life\)/);
assert.doesNotMatch(mdIndex, /Not ready/);
note('broken.md', 'title: [unclosed', 'x');
fs.writeFileSync(path.join(MD, 'content/notes/bad.md'), '---\n: nope\n---\n');
const mb2 = spawnSync(process.execPath, ['cli.js', 'build', MD], { cwd: ROOT, encoding: 'utf8' });
assert.equal(mb2.status, 1, 'an item that cannot be read fails the build (it would be missing from the site)');
assert.match(mb2.stderr, /content\/notes\/bad\.md: front matter line 2: expected key: value/);
assert.match(mb2.stderr, /content\/notes\/broken\.md: front matter line 2: a list must end with \]/);
fs.rmSync(MD, { recursive: true, force: true });

console.log('content ok');
{ // the fields pages bind for a collection: template pages (not inner Repeats over other data) and Repeats over it
  const T = (type, props, children = []) => ({ components: [{ type, props }], children });
  const tpl = T('Canvas', { collection: 'content/posts', title: '{{item.title}}' }, [T('Text', { text: '{{item.excerpt}}' }), T('Repeat', { path: 'item.tags' }, [T('Text', { text: '{{item.zzz}}' })])]);
  const home = T('Canvas', {}, [T('Repeat', { source: 'content/posts' }, [T('Image', { sprite: '{{item.cover}}' })]), T('Repeat', { source: 'data/x.json' }, [T('Text', { text: '{{item.other}}' })])]);
  assert.deepEqual(boundFields({ tpl, home }, 'content/posts').map(f => f.name + (f.list ? '[]' : '')), ['title', 'excerpt', 'tags[]', 'cover']);
  const joined = T('Canvas', { collection: 'content/posts' }, [T('Text', { text: 'Tagged {{item.topics | join: ", "}}' })]);
  assert.deepEqual(boundFields({ joined }, 'content/posts'), [{ name: 'topics', list: true }], 'a filtered binding counts, as a list');
}
{ // redirects: chains flattened (the last #anchor kept), loops and targets the site doesn't have reported
  const { resolveRedirects } = await import('../lib/content.js');
  const built = n => ['index', 'about', 'post/new'].includes(n);
  const r = resolveRedirects({ a: 'b', b: 'about#team', c: 'post/new', x: 'y', y: 'x', d: 'post/draft', e: 'https://ex.com/', f: 'b#top' }, built);
  assert.deepEqual(r.map, { a: 'about#team', b: 'about#team', c: 'post/new', e: 'https://ex.com/', f: 'about#team' });
  assert.deepEqual(r.problems.map(p => p.from + ':' + /loop|doesn't have/.exec(p.why)?.[0]), ['x:loop', 'y:loop', "d:doesn't have"]);
}
