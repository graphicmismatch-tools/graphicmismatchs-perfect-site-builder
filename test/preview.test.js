// node test/preview.test.js — gpsb preview: serves the built site like a host, rebuilds and reloads on changes, --lan key
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { create, preview, cmdArg, whichWin, startEditor } from '../cli.js';

// the desktop app's server: a free port, the hub, our Host only, and it closes
{
  const ed = await startEditor({ port: 0 });
  assert.match(ed.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const hub = await fetch(ed.url);
  assert.equal(hub.status, 200);
  assert.match(await hub.text(), /Project Hub/);
  const status = host => new Promise((ok, err) => http.get({ host: '127.0.0.1', port: ed.port, path: '/', headers: { host } }, r => { r.resume(); ok(r.statusCode); }).on('error', err));
  assert.equal(await status('evil.example'), 403, 'other Host headers are refused (DNS rebinding)');
  assert.equal(await status(`127.0.0.1:${ed.port}`), 200, 'the real port is the one checked');
  await ed.close();
  await assert.rejects(fetch(ed.url), 'closed');
}

// Windows Open Externally: arguments quoted, cmd metacharacters escaped (twice for a .cmd shim)
assert.equal(cmdArg('C:\\a b\\100%.js'), '^"C:\\a^ b\\100^%.js^"');
assert.equal(cmdArg('x&y', true), '^^^"x^^^&y^^^"');
// ... and the editor command is only looked for on PATH, never in the current folder or the project
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpsb-which-')), proj = path.join(tmp, 'site'), bin = path.join(tmp, 'bin');
  fs.mkdirSync(path.join(proj, 'tools'), { recursive: true }); fs.mkdirSync(bin);
  for (const d of [proj, path.join(proj, 'tools'), bin]) fs.writeFileSync(path.join(d, 'code.cmd'), '@echo off\n');
  const env = PATH => ({ PATH, PATHEXT: '.COM;.EXE;.BAT;.CMD' }), cwd = process.cwd();
  process.chdir(proj);
  try {
    assert.equal(whichWin('code', { env: env(''), project: proj }), null, 'not the current folder');
    assert.equal(whichWin('code', { env: env(['.', proj, path.join(proj, 'tools')].join(path.delimiter)), project: proj }), null, 'nothing in the project');
    assert.equal(whichWin('code', { env: env([proj, bin].join(path.delimiter)), project: proj }), path.join(bin, 'code.cmd'), 'PATH outside the project');
    assert.equal(whichWin('code', { env: env(`"${bin}"`), project: proj }), path.join(bin, 'code.cmd'), 'a PATH entry in quotes');
    assert.equal(whichWin(path.join(proj, 'code.cmd'), { env: env(bin), project: proj }), null, 'not a full path into the project either');
  } finally { process.chdir(cwd); fs.rmSync(tmp, { recursive: true, force: true }); }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpsb-preview-'));
await create(dir, 'business', 'clean');
const logs = [], log = m => logs.push(m);
const pv = await preview(dir, path.join(dir, 'dist'), { port: 0, log });
const url = p => `http://127.0.0.1:${pv.port}${p}`;
try {
  assert.equal((await fetch(url('/'))).status, 200);
  const about = await fetch(url('/about'));
  assert.equal(about.status, 200, 'about → about.html');
  assert.match(await about.text(), /__gpsb\/reload/, 'pages get the reload script');
  assert.equal((await fetch(url('/nope'))).status, 404);
  assert.equal((await fetch(url('/../project.json'))).status !== 200, true);
  assert.equal((await fetch(url('/'), { method: 'POST' })).status, 405);

  // a saved change rebuilds and tells open tabs to reload
  const ac = new AbortController();
  const sse = await fetch(url('/__gpsb/reload'), { signal: ac.signal });
  const reader = sse.body.getReader();
  await reader.read(); // ": hi"
  const f = path.join(dir, 'pages/about.json'), t = JSON.parse(fs.readFileSync(f, 'utf8'));
  t.components[0].props.title = 'Preview changed';
  fs.writeFileSync(f, JSON.stringify(t));
  const got = await Promise.race([reader.read(), new Promise(r => setTimeout(() => r(null), 8000))]);
  assert.match(new TextDecoder().decode(got?.value), /reload/);
  ac.abort();
  assert.match(await (await fetch(url('/about'))).text(), /<title>Preview changed/);
} finally { pv.close(); }

// --lan: a key is needed once (then a cookie)
const lan = await preview(dir, path.join(dir, 'dist'), { port: 0, lan: true, log });
try {
  const u = `http://127.0.0.1:${lan.port}/`;
  assert.equal((await fetch(u)).status, 403);
  const ok = await fetch(`${u}?key=${lan.key}`);
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(u + 'about', { headers: { cookie } })).status, 200);
  assert.ok(logs.some(l => l.includes(`?key=${lan.key}`)), 'prints the link with the key');
} finally { lan.close(); }
fs.rmSync(dir, { recursive: true, force: true });
console.log('preview tests passed');

// Node API: render a page outside a build, with fresh data
{
  const { openSite } = await import('../api.js');
  const blog = fs.mkdtempSync(path.join(os.tmpdir(), 'gpsb-api-'));
  await create(blog, 'blog', 'clean');
  const site = await openSite(blog);
  assert.ok(site.pages().some(p => p.url === 'post/first-post.html'));
  assert.match(site.render('about').html, /<html/);
  const posts = [{ title: 'From the server', slug: 'live', date: '2026-12-01', tags: [], excerpt: 'x', body: 'Fresh **body**' }];
  const live = site.render('post/live.html', { json: { 'data/posts.json': { posts } } });
  assert.match(live.html, /From the server/);
  assert.match(live.html, /<strong>body<\/strong>/);
  assert.match(site.render('index', { json: { 'data/posts.json': { posts } } }).html, /From the server/);
  assert.equal(site.render('post/first-post.html', { json: { 'data/posts.json': { posts } } }), null);
  assert.equal(site.render('nope'), null);
  fs.rmSync(blog, { recursive: true, force: true });
}
console.log('node api tests passed');
process.exit(0);
