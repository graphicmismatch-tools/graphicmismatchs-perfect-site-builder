#!/usr/bin/env node
// graphicmismatch's perfect site builder
//   gpsb [hub] [--port N]       open the Project Hub at http://127.0.0.1:4000
//   gpsb serve [dir] [--port N] same, with <dir> registered and opened in the editor
//   gpsb new   <dir> [--template landing|business|portfolio|blog] [--theme clean|editorial|bold|warm|mono]
//                               create a project (empty, or a ready-made site)
//   gpsb build [dir] [--out D]  write the static site (default <dir>/dist)
//   gpsb preview [dir] [--port N] [--lan]
//                               build, serve the built site as a host would, rebuild and reload on changes;
//                               --lan: also to phones on this network (the printed link holds an access key)
//   gpsb audit [dir]            accessibility and SEO checks of every page (exit code 1 when there are errors)
//   gpsb types [dir]            write TypeScript typings + tsconfig.json for the project's scripts
//   gpsb add <pkg>[@range]…     npm packages (pm.js): add, remove <pkg>…, update [pkg…], install, packages, search <text>
//                               (these take the project folder as --dir D, default: the current folder)
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import * as nodeModule from 'node:module';
import { spawn as spawnProcess } from 'node:child_process';
import { renderDocument, makeCtx, pageUrl, itemUrl, collectionItems, collectionScope, pageCount, RUNTIME_OPTIONAL } from './lib/render.js';
import { publishedJSON, schemaOf, feedFields, rssFeed, sortItems, markdownCollections, resolveRedirects } from './lib/content.js';
import { registerComponent, unregisterComponent, extensionNames, builtins } from './lib/components.js';
import { parseComponent, compileComponent, isTS, compileTS, withMap, quiet } from './lib/compile.js';
import { newNode, walk, getComponent, formatJSON } from './lib/node.js';
import { expandPrefabs } from './lib/prefab.js';
import { templateFiles, TEMPLATES, startPage } from './lib/sections.js';
import { languagesOf, languageOptions } from './lib/i18n.js';
import { auditSite } from './lib/audit.js';
import * as pm from './pm.js';

const TOOL = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cmd0 = () => args.find(a => !a.startsWith('-'));
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : d; };
const LAN = args.includes('--lan') && !!args.splice(args.indexOf('--lan'), 1);
const PORT = +flag('--port', cmd0() === 'preview' ? 4100 : 4000), OUT = flag('--out'), DIR = flag('--dir'), TEMPLATE = flag('--template'), THEME = flag('--theme');
const [cmd = 'hub', dir = '.'] = args;
const ROOT = path.resolve(dir);

export const ASSET_TYPES = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'ico'],
  video: ['mp4', 'webm', 'ogv', 'mov'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'],
  json: ['json'], font: ['woff', 'woff2', 'ttf', 'otf'], text: ['txt', 'md', 'csv'],
};
const MIME = {
  html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  avif: 'image/avif', ico: 'image/x-icon', mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
};
const ext = f => path.extname(f).slice(1).toLowerCase();
const assetType = f => Object.keys(ASSET_TYPES).find(t => ASSET_TYPES[t].includes(ext(f))) ?? 'other';

async function files(dir, base = dir) {
  const out = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await files(p, base));
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}
const readJSON = async (f, d) => JSON.parse(await fsp.readFile(f, 'utf8').catch(() => JSON.stringify(d)));
// like readJSON, but a parse error is recorded in `errors` ({ file, error }) and yields `bad` instead of throwing
const tryJSON = async (root, rel, d, bad, errors) => {
  try { return await readJSON(path.join(root, rel), d); } catch (e) { errors.push({ file: rel, error: e.message }); return bad; }
};

export async function loadProject(root) {
  const p = n => path.join(root, n);
  const errors = [], dflt = { name: path.basename(root) };
  const project = await tryJSON(root, 'project.json', dflt, dflt, errors);
  const pages = {}, components = {}, behaviours = {}, clips = {}, json = {}, text = {}, assets = [];
  for (const f of await files(p('pages'))) if (f.endsWith('.json')) {
    const t = await tryJSON(root, 'pages/' + f, null, null, errors);
    if (t) pages[f.slice(0, -5)] = t;
  }
  for (const f of await files(p('components'))) if (f.endsWith('.html')) {
    const name = f.slice(0, -5);
    try { components[name] = parseComponent(name, await fsp.readFile(p('components/' + f), 'utf8')); }
    catch (e) { components[name] = { name, tag: 'gpsb-error', props: {}, error: String(e) }; }
  }
  // scripts: <Name>.js or <Name>.ts (module: the URL it's published and served as)
  const script = (dir, f, list, extra) => {
    const name = f.slice(0, -3);
    if (list[name]) return errors.push({ file: `${dir}/${f}`, error: `both ${name}.js and ${name}.ts exist: remove one` });
    list[name] = { path: `${dir}/${f}`, module: `${dir}/${name}.js`, lang: f.slice(-2), ...extra };
  };
  for (const f of await files(p('behaviours'))) if (f.endsWith('.js') || isTS(f)) script('behaviours', f, behaviours);
  const prefabs = {};
  for (const f of await files(p('prefabs'))) if (f.endsWith('.prefab.json')) {
    const t = await tryJSON(root, 'prefabs/' + f, null, null, errors);
    if (t) prefabs[f.slice(0, -12)] = t;
  }
  // extension components: top-level extensions/<Name>.js (subfolders may hold their helper modules)
  const extensions = {};
  for (const f of await files(p('extensions'))) if (/^[A-Za-z_]\w*\.[jt]s$/.test(f)) {
    const st = await fsp.stat(p('extensions/' + f));
    script('extensions', f, extensions, { size: st.size, mtime: st.mtimeMs });
  }
  for (const f of await files(p('animations'))) if (f.endsWith('.anim.json')) {
    const c = await tryJSON(root, 'animations/' + f, null, null, errors);
    if (c) clips[f.slice(0, -10)] = c;
  }
  for (const f of await files(p('assets'))) {
    const st = await fsp.stat(p('assets/' + f));
    assets.push({ path: f, type: assetType(f), size: st.size, mtime: st.mtimeMs });
    if (ext(f) === 'json') json[f] = await tryJSON(root, 'assets/' + f, null, null, errors);
    else if (['md', 'txt', 'svg'].includes(ext(f)) && st.size <= 512 * 1024) text[f] = await fsp.readFile(p('assets/' + f), 'utf8'); // Markdown and SVG component sources
  }
  // Markdown collections: content/<name>/*.md -> json['content/<name>'] (lib/content.js); content: { key: item count }
  const md = {};
  for (const f of await files(p('content'))) if (/\.(md|markdown)$/i.test(f)) md[f] = await fsp.readFile(p('content/' + f), 'utf8');
  const content = {}, contentFiles = {};
  for (const [k, items] of Object.entries(markdownCollections(md, errors, contentFiles))) { json[k] = items; content[k] = items.length; } // keys never clash: JSON assets end in .json
  for (const c of Object.values(components)) if (c.error) errors.push({ file: `components/${c.name}.html`, error: c.error });
  // npm packages (pm.js): import map entries (paths inside packages/), and what the lock lists but isn't installed
  const lock = await pm.readLock(root).catch(e => (errors.push({ file: pm.LOCK, error: e.message }), null));
  const importMap = pm.packageImports(lock);
  for (const e of await pm.problems(root)) errors.push({ file: 'packages/', error: e });
  return { project, pages, prefabs, components, behaviours, clips, json, text, assets, extensions, importMap, content, contentFiles, errors };
}

// dev server: a version per asset from size + mtime (changes whenever the file does)
const statVersions = P => Object.fromEntries(P.assets.map(a => [a.path, a.size.toString(36) + Math.floor(a.mtime).toString(36)]));
// build: content hashes, so a published asset URL only changes when its bytes do
async function hashVersions(root, P) {
  const out = {};
  for (const a of P.assets) out[a.path] = await hashFile(path.join(root, 'assets', a.path));
  return out;
}
// Register the project's extension components (replacing the previous project's) so rendering knows them.
// versions: { Name: v } (import cache key; the same value goes into page URLs). Load errors land in P.errors.
async function loadExtensions(root, P, versions) {
  packageRoots.set(path.resolve(root), P.importMap ?? {}); // bare imports of npm packages (resolve hook below)
  for (const n of extensionNames()) unregisterComponent(n);
  for (const [name, e] of Object.entries(P.extensions)) {
    try { registerComponent(name, (await import(`${pathToFileURL(path.join(root, e.path)).href}?v=${versions[name]}`)).default); }
    catch (err) { P.errors.push({ file: e.path, error: err.message + (nodeModule.registerHooks ? '' : ` (TypeScript extensions and '../gpsb/' imports need Node 22.15 or later; this is ${process.version})`) }); }
  }
}
const statExtVersions = P => Object.fromEntries(Object.entries(P.extensions).map(([n, e]) => [n, e.size.toString(36) + Math.floor(e.mtime).toString(36)]));
async function hashFile(file) {
  const h = crypto.createHash('sha1');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex').slice(0, 10);
}

// Project scripts imported in Node (extensions, at build time and by the dev server): .ts files are compiled on load,
// './x.js' finds x.ts, '../gpsb/<file>.js' (the runtime as published next to the site's scripts) is this tool's lib/,
// and a package name resolves through the project's import map, as in the browser.
const packageRoots = new Map(); // project root -> import map entries (pm.packageImports)
const projectOf = f => [...packageRoots.keys()].find(r => f.startsWith(r + path.sep));
function packageFile(spec, parentURL) {
  const root = parentURL?.startsWith('file:') && projectOf(fileURLToPath(parentURL));
  if (!root) return null;
  const map = packageRoots.get(root), key = spec in map ? spec : Object.keys(map).filter(k => k.endsWith('/') && spec.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  return key && path.join(root, pm.DIR, map[key] + spec.slice(key.length));
}
if (nodeModule.registerHooks) quiet(() => nodeModule.registerHooks({
  resolve(spec, ctx, next) {
    if (!/^(\.{0,2}\/|[a-z][\w+.-]*:)/i.test(spec) && !nodeModule.isBuiltin(spec)) { const f = packageFile(spec, ctx.parentURL); if (f) return next(pathToFileURL(f).href, ctx); }
    if (/^\.\.?\//.test(spec) && ctx.parentURL?.startsWith('file:')) {
      const u = new URL(spec, ctx.parentURL), f = fileURLToPath(u);
      if (!fs.existsSync(f)) {
        const ts = f.replace(/\.js$/, '.ts'), lib = path.join(TOOL, 'lib', path.basename(f));
        if (ts !== f && fs.existsSync(ts)) return next(pathToFileURL(ts).href + u.search, ctx);
        if (path.basename(path.dirname(f)) === 'gpsb' && fs.existsSync(lib)) return next(pathToFileURL(lib).href, ctx);
      }
    }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    // package files reached through imports are ES modules (gpsb.esm.js bundles, "module" builds without "type": "module")
    if (url.startsWith('file:') && /\.js$/.test(new URL(url).pathname)) { const f = fileURLToPath(new URL(url).href.split('?')[0]), r = projectOf(f); if (r && f.startsWith(path.join(r, pm.DIR) + path.sep)) return next(url, { ...ctx, format: 'module' }); }
    if (!url.startsWith('file:') || !isTS(new URL(url).pathname)) return next(url, ctx);
    const f = fileURLToPath(new URL(url).href.split('?')[0]);
    return { format: 'module', shortCircuit: true, source: withMap(compileTS(fs.readFileSync(f, 'utf8'), f)) };
  },
}));

// behaviours/ and extensions/ -> the site: .ts compiled to .js (+ .js.map), .d.ts left out, everything else as-is
async function copyScripts(from, to) {
  for (const f of await files(from)) {
    if (f.endsWith('.d.ts')) continue;
    const dst = path.join(to, f);
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    if (!isTS(f)) { await fsp.copyFile(path.join(from, f), dst); continue; }
    let r;
    try { r = compileTS(await fsp.readFile(path.join(from, f), 'utf8'), f); } catch (e) { throw new Error(`${path.basename(from)}/${f}: ${e.message}`); }
    const js = dst.slice(0, -3) + '.js';
    await fsp.writeFile(js, withMap(r, path.basename(js) + '.map'));
    await fsp.writeFile(js + '.map', JSON.stringify(r.map));
  }
}

// packages/ -> the site: the runtime packages the lock lists, without typings (types-only packages, *.d.ts)
async function copyPackages(root, out) {
  const lock = await pm.readLock(root);
  for (const [name, p] of Object.entries(lock?.packages ?? {})) {
    if (p.typesOnly) continue;
    await fsp.cp(path.join(root, pm.DIR, name), path.join(out, pm.DIR, name), { recursive: true, filter: f => !/\.d\.[mc]?ts$/.test(f) });
  }
}

// ---------- TypeScript typings ----------
// .gpsb/types/gpsb/*.d.ts: the engine API (scripts import it as '../gpsb/engine.js'; tsconfig rootDirs maps that here)
// and project.d.ts (typed getComponent for every component this project has). .gpsb/tsconfig.json: the compiler
// settings gpsb maintains, with `paths` to the installed packages' types; the project's tsconfig.json (written if
// there is none) extends it. The dev server rewrites them when the editor (re)loads a project that uses TypeScript;
// `gpsb types` on demand.
const TSCONFIG = { extends: './.gpsb/tsconfig.json' };
// what this file used to contain (an earlier gpsb): replaced by TSCONFIG
const OLD_TSCONFIG = JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', lib: ['ES2022', 'DOM', 'DOM.Iterable'], strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, rootDirs: ['.', '.gpsb/types'] }, include: ['behaviours', 'extensions', '.gpsb/types'] });
function baseTsconfig(lock) {
  const paths = {}, untyped = [], pkgs = lock?.packages ?? {};
  const typesOf = name => { const t = pkgs[name]?.types ? name : pkgs['@types/' + (name.startsWith('@') ? name.slice(1).replace('/', '__') : name)]?.types ? '@types/' + (name.startsWith('@') ? name.slice(1).replace('/', '__') : name) : null; return t && `../${pm.DIR}/${t}/${pkgs[t].types}`; };
  for (const [name, p] of Object.entries(pkgs)) {
    if (name.startsWith('@types/')) continue;
    const t = typesOf(name);
    if (t) paths[name] = [t]; else if (!p.typesOnly) untyped.push(name);
    paths[`${name}/*`] = [`../${pm.DIR}/${name}/*`];
  }
  return {
    config: {
      compilerOptions: {
        target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, rootDirs: ['..', 'types'],
        typeRoots: [`../${pm.DIR}/@types`], paths,
      },
      include: ['../behaviours', '../extensions', 'types'],
    },
    // packages without types (and no @types package) are typed `any` rather than an error
    untyped: `// Generated by gpsb: packages that ship no types. Do not edit.\n${untyped.map(n => `declare module ${JSON.stringify(n)};\ndeclare module ${JSON.stringify(n + '/*')};\n`).join('')}export {};\n`,
  };
}
const usesTS = (root, P) => fs.existsSync(path.join(root, 'tsconfig.json')) || [...Object.values(P.behaviours), ...Object.values(P.extensions)].some(s => s.lang === 'ts');
const writeIfChanged = async (f, text) => { if ((await fsp.readFile(f, 'utf8').catch(() => null)) !== text) await fsp.writeFile(f, text); };
export async function writeTypes(root, P) {
  const dir = path.join(root, '.gpsb/types/gpsb');
  await fsp.mkdir(dir, { recursive: true });
  await writeIfChanged(path.join(root, '.gpsb/.gitignore'), '*\n');
  const libTypes = (await fsp.readdir(path.join(TOOL, 'lib'))).filter(f => f.endsWith('.d.ts'));
  for (const f of libTypes) await writeIfChanged(path.join(dir, f), await fsp.readFile(path.join(TOOL, 'lib', f), 'utf8'));
  await writeIfChanged(path.join(dir, 'project.d.ts'), projectTypes(P));
  for (const f of await fsp.readdir(dir)) if (f.endsWith('.d.ts') && f !== 'project.d.ts' && !libTypes.includes(f)) await fsp.rm(path.join(dir, f)); // from an older gpsb
  const base = baseTsconfig(await pm.readLock(root).catch(() => null));
  await writeIfChanged(path.join(root, '.gpsb/tsconfig.json'), JSON.stringify(base.config, null, 2) + '\n');
  await writeIfChanged(path.join(root, '.gpsb/types/packages.d.ts'), base.untyped);
  const tc = path.join(root, 'tsconfig.json'), cur = await fsp.readFile(tc, 'utf8').catch(() => null);
  let old = false;
  try { old = cur != null && JSON.stringify(JSON.parse(cur)) === OLD_TSCONFIG; } catch { /* the user's own */ }
  if (cur == null || old) await fsp.writeFile(tc, JSON.stringify(TSCONFIG, null, 2) + '\n');
}
const tsType = s => {
  const t = s.type ?? '';
  if (t === 'number' || t === 'int') return 'number';
  if (t === 'bool') return 'boolean';
  if (t === 'color') return 'Color';
  if (t === 'vec2') return 'Vector2';
  if (t === 'vec4') return 'Vector4';
  if (t === 'enum') return (s.options ?? []).map(o => JSON.stringify(o)).join(' | ') || 'string';
  if (t === 'node') return s.component ? `ComponentRef<${JSON.stringify(s.component)}> | null` : 'WebObject | null';
  if (t === 'event') return 'WebEvent';
  if (t === 'list') return `Array<${tsType({ type: s.of ?? 'string' }).replace(/^Color$|^Vector[24]$/, 'string')}>`;
  return 'string';
};
function projectTypes(P) {
  const comps = { ...Object.fromEntries(Object.entries(builtins).map(([n, d]) => [n, d.props])), ...Object.fromEntries(Object.entries(P.components).map(([n, c]) => ['component:' + n, c.props])) };
  const body = Object.entries(comps).map(([n, props]) => `    ${JSON.stringify(n)}: {\n${Object.entries(props ?? {}).map(([k, s]) => `      ${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${tsType(s)};`).join('\n')}\n    };`).join('\n');
  return `// Generated by gpsb from this project's components (built-in, extensions, components/*.html). Do not edit.\n`
    + `import type { Color, Vector2, Vector4, WebObject, WebEvent, ComponentRef } from './engine.js';\n\n`
    + `declare module './engine.js' {\n  interface ComponentTypes {\n${body}\n  }\n}\nexport {};\n`;
}

const ctxFor = (P, extra) => makeCtx({ importMap: P.importMap, pages: Object.keys(P.pages), customs: P.components, json: P.json, text: P.text, clips: P.clips, breakpoints: P.project.breakpoints, inject: P.project.inject, tokens: P.project.tokens, runtime: P.project.runtime, prefabs: P.prefabs, spawnable: P.project.spawnable, ...extra });

// The output folder is deleted before every build: refuse anything that is not a previous build or a fresh folder.
// project.json `keep`: paths in the output folder that builds leave alone, gitignore-style: `name/` is a folder,
// `name` a file; paths may be nested (`.git/`, `CNAME`, `.well-known/`, `docs/notes.txt`)
const keepOf = project => (Array.isArray(project.keep) ? project.keep : []).filter(k => typeof k === 'string')
  .map(k => k.trim().replace(/^\/+/, '')).filter(k => k && !k.split('/').includes('..'))
  .map(k => ({ path: k.replace(/\/+$/, ''), dir: k.endsWith('/') }));
const isKept = (keep, rel, dir) => keep.some(k => k.path === rel && k.dir === dir);
const holdsKept = (keep, rel) => keep.some(k => k.path.startsWith(rel + '/')); // a folder with kept paths inside
// delete everything in `dir` except kept paths (folders holding kept paths are cleared around them)
async function clearOut(dir, keep, rel = '') {
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const r = rel ? `${rel}/${e.name}` : e.name, p = path.join(dir, e.name);
    if (isKept(keep, r, e.isDirectory())) continue;
    if (e.isDirectory() && holdsKept(keep, r)) await clearOut(p, keep, r);
    else await fsp.rm(p, { recursive: true, force: true });
  }
}
async function checkOut(root, out, keep) {
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  if (inside(root, out)) throw new Error(`refusing to build into ${out}: it contains the project`);
  for (const d of ['pages', 'assets', 'components', 'behaviours', 'animations', 'packages', 'content'])
    if (inside(out, path.join(root, d))) throw new Error(`refusing to build into ${out}: it is inside the project's ${d}/ folder`);
  const ents = (await fsp.readdir(out, { withFileTypes: true }).catch(() => [])).filter(e => !isKept(keep, e.name, e.isDirectory()) && !(e.isDirectory() && holdsKept(keep, e.name)));
  if (ents.length && !['gpsb', 'psb'].some(d => ['runtime.js', 'base.css'].some(f => fs.existsSync(path.join(out, d, f))))) // psb/: built before the rename
    throw new Error(`refusing to build into ${out}: it is not empty and does not look like a previous build`);
}

// lib/ modules user code imports from gpsb/ (behaviours, extensions, compiled components)
const PUBLIC_API = ['engine', 'component', 'anim'];
// module names -> the lib/ files to ship: them and every module they import, statically or on demand (icons.js);
// the optional modules (markdown, widgets, shapes, animator…) only when a page's list has them
async function shippedModules(names) {
  const optional = new Set(RUNTIME_OPTIONAL.map(m => m + '.js'));
  const files = new Set(), todo = [...names].map(n => n + '.js');
  while (todo.length) {
    const f = todo.pop();
    if (files.has(f)) continue;
    files.add(f);
    const src = await fsp.readFile(path.join(TOOL, 'lib', f), 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\b[^'"`;]*?from\s*'\.\/([\w-]+\.js)'/gm)) todo.push(m[1]);
    for (const m of src.matchAll(/\bimport\(\s*'\.\/([\w-]+\.js)'\s*\)/g)) if (!optional.has(m[1])) todo.push(m[1]);
  }
  if (files.has('icons.js')) files.add('icons.LICENSE.txt'); // the icons' licence goes with them
  return [...files].sort();
}
export async function build(root, out = path.join(root, 'dist')) {
  root = path.resolve(root); out = path.resolve(out);
  const restored = await pm.install(root); // packages the lock lists but packages/ lacks (a fresh clone): downloaded
  const P = await loadProject(root), keep = keepOf(P.project);
  P.json = publishedJSON(P.json); // drafts and items scheduled for later stay off the site
  await checkOut(root, out, keep);
  const extensionVersions = {};
  for (const [n, e] of Object.entries(P.extensions)) extensionVersions[n] = await hashFile(path.join(root, e.path));
  await loadExtensions(root, P, extensionVersions);
  const hooks = await buildHooks(root);
  // a broken page/clip/extension/project.json would silently drop content from the site: fail. Bad components/assets: warn.
  const fatal = P.errors.filter(e => !/^(components|assets)\//.test(e.file)); // a content/ item that can't be read would be missing from the site
  if (fatal.length) throw new Error('cannot build:\n' + fatal.map(e => `  ${e.file}: ${e.error}`).join('\n'));
  const warnings = [...P.errors.map(e => `${e.file}: ${e.error}`), ...restored.warnings.map(w => `packages: ${w}`)];
  for (const [name, tree] of Object.entries(P.pages)) { // prefab instances -> real nodes
    expandPrefabs(tree, P.prefabs);
    for (const [n] of walk(tree)) if (n._missing) warnings.push(`pages/${name}.json: ${n.name} uses ${n._missing === 'cycle' ? 'a prefab that contains itself' : 'a missing prefab'} (${n.prefab})`);
  }
  const audit = auditOf(P); // reported, never fatal
  await clearOut(out, keep); // the previous build
  await fsp.mkdir(path.join(out, 'gpsb'), { recursive: true });
  await fsp.copyFile(path.join(TOOL, 'lib', 'base.css'), path.join(out, 'gpsb', 'base.css'));
  if (fs.existsSync(path.join(root, 'assets'))) await fsp.cp(path.join(root, 'assets'), path.join(out, 'assets'), { recursive: true });
  for (const d of ['behaviours', 'extensions']) if (fs.existsSync(path.join(root, d))) await copyScripts(path.join(root, d), path.join(out, d));
  await copyPackages(root, out);
  await fsp.mkdir(path.join(out, 'components'), { recursive: true });
  for (const name of Object.keys(P.components)) {
    if (P.components[name].error) continue; // reported in warnings
    const src = await fsp.readFile(path.join(root, 'components', name + '.html'), 'utf8');
    for (const [f, code] of Object.entries(compileComponent(name, src))) await fsp.writeFile(path.join(out, 'components', f), code);
  }
  const site = siteUrl(P.project), clean = !!P.project.cleanUrls, files = [], used = new Set();
  const opts = { assetVersions: await hashVersions(root, P), extensionVersions, cleanUrls: clean, minify: !!P.project.minify };
  const base = ctxFor(P, opts), outputs = outputsOf(P, extra => ctxFor(P, { ...opts, ...extra }), clean, site), collections = collectionsOf(P);
  // RSS feeds: collection pages with Canvas.feed (absolute links: needs the site URL)
  const feeds = [];
  for (const name of Object.keys(P.pages)) {
    const f = feedOf(P, name, base, site, clean);
    if (!f) continue;
    if (!site) continue; // the Audit says so (feed-site-url)
    await fsp.mkdir(path.join(out, name), { recursive: true });
    await fsp.writeFile(path.join(out, f.href), f.xml);
    feeds.push({ title: f.title, href: f.href });
  }
  for (const o of outputs) {
    let r = renderDocument(o.tree, ctxFor(P, { ...opts, collections, feeds, prefix: o.prefix, currentPage: o.name, ...o.extra }), { name: o.name.split('/').pop(), cssHref: o.cssHref, scope: o.scope });
    if (hooks.transformPage) r = { ...r, ...(await hooks.transformPage({ name: o.name, html: r.html, css: r.css, project: P.project, item: o.scope?.item }) ?? {}) };
    await fsp.mkdir(path.join(out, path.dirname(o.file)), { recursive: true });
    await fsp.writeFile(path.join(out, o.file), r.html);
    await fsp.writeFile(path.join(out, path.dirname(o.file), o.cssFile), r.css);
    files.push(o.file);
    for (const m of r.modules ?? []) used.add(m);
  }
  // gpsb/: only the modules some page loads, with what they import; with the runtime also the scripting API that
  // behaviours, extensions and components import (engine.js, component.js, anim.js)
  if (used.has('runtime')) for (const m of PUBLIC_API) used.add(m);
  for (const f of await shippedModules(used)) await fsp.copyFile(path.join(TOOL, 'lib', f), path.join(out, 'gpsb', f));
  // project.json redirects { "old": "new" } (page names, page/<slug>): the old address of a renamed page or item
  // forwards visitors and search engines to the new one
  const builtNames = new Set(outputs.map(o => o.name)), redir = resolveRedirects(P.project.redirects, n => builtNames.has(n));
  for (const p of redir.problems) warnings.push(`project.json redirects: ${p.from} ${p.why}; not written`);
  for (const [from, to] of Object.entries(redir.map)) {
    if (!/^[\w-]+(\/[\w-]+)*$/.test(from)) { warnings.push(`project.json redirects: "${from}" is not a page name or page/slug`); continue; }
    const o = pageOutput(from, clean, site);
    if (files.includes(o.file)) { warnings.push(`project.json redirects: ${from} is a page again, so it is not redirected`); continue; }
    const href = makeCtx({ pages: Object.keys(P.pages), collections, cleanUrls: clean, prefix: o.prefix }).href(to) || './';
    await fsp.mkdir(path.join(out, path.dirname(o.file)), { recursive: true });
    await fsp.writeFile(path.join(out, o.file), redirectPage(href, site ? new URL(href, site + o.file).href : null));
  }
  // search engines: sitemap of the indexable pages (needs the public site URL), robots.txt pointing at it
  if (site) {
    const urls = outputs.filter(o => o.name !== '404' && !o.tree.components?.find(c => c.type === 'PageMeta')?.props?.noindex)
      .map(o => `  <url><loc>${escXml(site + o.url)}</loc></url>`);
    await fsp.writeFile(path.join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
  }
  await fsp.writeFile(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\n${site ? `\nSitemap: ${site}sitemap.xml\n` : ''}`);
  // public/: copied to the site root as-is, last (CNAME, _redirects, .well-known/, your own robots.txt...)
  if (fs.existsSync(path.join(root, 'public'))) await fsp.cp(path.join(root, 'public'), out, { recursive: true });
  await hooks.afterBuild?.({ out, root, project: P.project, pages: Object.keys(P.pages), files });
  return { out, pages: Object.keys(P.pages), files, warnings, audit }; // pages: the page files; files: every HTML page written
}

// Accessibility and SEO findings (lib/audit.js) for a loaded project whose prefab instances are expanded
const auditOf = P => auditSite({ pages: P.pages, ctx: ctxFor(P, { collections: collectionsOf(P) }), assets: P.assets, project: P.project });
export async function audit(root) {
  const P = await loadProject(path.resolve(root));
  for (const tree of Object.values(P.pages)) expandPrefabs(tree, P.prefabs);
  return { findings: auditOf(P), errors: P.errors };
}
const auditLine = f => `${f.level === 'error' ? 'error' : f.level === 'warning' ? 'warning' : 'note'}: ${f.page.endsWith('.json') ? f.page : `pages/${f.page}.json`} › ${f.name}: ${f.message} [${f.rule}]`;
const auditSummary = fs => { const n = l => fs.filter(f => f.level === l).length; return `${n('error')} error(s), ${n('warning')} warning(s), ${n('info')} note(s)`; };

// Every page the site is made of: normal pages, one per item (or group) of each collection page, the further pages of
// paged ones, and all of it again under /<code>/ for each further language (lib/i18n.js):
// [{ name, tree, scope, file, url, prefix, cssHref, cssFile, extra }] (extra: the language's render options, with
// `alternates`, the same page in each language). The build writes them all; the dev server renders the one asked for.
// mk(extra) -> a render ctx.
function outputsOf(P, mk, clean, site) {
  const langs = languagesOf(P.project);
  if (!langs.length) return pagesOf(P, mk({}), clean, site).map(o => ({ ...o, extra: {} }));
  const all = langs.map((L, i) => {
    const dir = i ? `${L.code}/` : '', extra = { ...languageOptions(P.project, P.json, L.code), langDir: dir };
    return { L, dir, outs: pagesOf(P, mk(extra), clean, site).filter(o => !(i && o.name === '404')).map(o => ({
      ...o, extra, file: dir + o.file, url: dir + o.url, prefix: !dir || o.prefix.startsWith('/') ? o.prefix : '../' + o.prefix })) };
  });
  for (const { outs } of all) for (const o of outs) {
    const name = o.name;
    o.extra = { ...o.extra, alternates: all.map(({ L, dir, outs: os }, i) => {
      const t = os.find(x => x.name === name), url = t ? t.url : dir; // a page missing in that language: its home
      return { code: L.code, name: L.name, href: o.prefix + url || './', abs: site ? site + url : null, current: os.includes(o), default: !i };
    }) };
  }
  return all.flatMap(x => x.outs);
}
function pagesOf(P, base, clean, site) {
  const outputs = [];
  for (const [name, tree] of Object.entries(P.pages)) {
    const items = collectionItems(tree, base);
    if (!items) outputs.push({ name, tree, scope: null, ...pageOutput(name, clean, site), url: pageUrl(name, clean).replace(/^index\.html$/, '') });
    else items.forEach((it, i) => outputs.push({ name: `${name}/${it.slug}`, tree, scope: collectionScope(items, i, name), ...itemOutput(name, it.slug, clean), url: itemUrl(name, it.slug, clean) }));
  }
  // a page with a paged Repeat (pageSize) continues on <page>/2.html, /3.html… (page/2.html for the home page);
  // scope.pagination = { page, pages, urls, prev, next } (URLs relative to the page, '' = none) for Pagination / bindings
  for (const o of [...outputs]) {
    const n = pageCount(o.tree, base, o.scope);
    if (n < 2) continue;
    const dir = o.url.replace(/(\.html|\/)$/, '') || 'page';
    const urls = Array.from({ length: n }, (_, i) => (!i ? o.url : clean ? `${dir}/${i + 1}/` : `${dir}/${i + 1}.html`));
    const pagination = (k, prefix) => {
      const u = i => (i < 0 || i >= n ? '' : prefix + urls[i] || './');
      return { page: k + 1, pages: n, urls: urls.map((_, i) => u(i)), prev: u(k - 1), next: u(k + 1) };
    };
    const scope = o.scope;
    o.scope = { ...scope, pagination: pagination(0, o.prefix) };
    for (let k = 1; k < n; k++) {
      const prefix = o.prefix.startsWith('/') ? o.prefix : '../'.repeat(urls[k].split('/').length - 1), css = clean ? 'page.css' : `${k + 1}.css`;
      outputs.push({ name: `${o.name}/${k + 1}`, tree: o.tree, url: urls[k], prefix, cssHref: css, cssFile: css, file: clean ? `${urls[k]}index.html` : urls[k],
        scope: { ...scope, pagination: pagination(k, prefix) } });
    }
  }
  return outputs;
}

// The RSS feed of a collection page with Canvas.feed: { title, href (site-relative), xml } or null. Newest 50 items.
function feedOf(P, name, base, site, clean) {
  const tree = P.pages[name], c = getComponent(tree, 'Canvas')?.props;
  if (!c?.collection || !c.feed || c.groupBy) return null;
  const schema = schemaOf(P.json, c.collection), href = `${name}/feed.xml`, title = c.feedTitle || P.project.name || name;
  const items = sortItems((collectionItems(tree, base) ?? []).map(it => ({ ...feedFields(it.item, schema), link: site + itemUrl(name, it.slug, clean) })), '-date').slice(0, 50);
  const language = getComponent(tree, 'PageMeta')?.props?.language;
  return { title, href, xml: rssFeed({ title, link: site, description: P.project.description, language, self: site + href }, items) };
}

// a page that forwards to href (relative to it); canonical: the target's absolute URL, when the site URL is known
const redirectPage = (href, canonical) => { const e = escXml(href); return `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="robots" content="noindex">` +
  `${canonical ? `<link rel="canonical" href="${escXml(canonical)}">` : ''}<meta http-equiv="refresh" content="0; url=${e}"><title>Moved</title></head>\n` +
  `<body><p>This page has moved to <a href="${e}">${e}</a>.</p><script>const h = ${JSON.stringify(href).replace(/</g, '\\u003c')}; location.replace(h.includes('#') ? h : h + location.hash)</script></body></html>\n`; };
// names of the pages that are collection templates
const collectionsOf = P => Object.keys(P.pages).filter(n => getComponent(P.pages[n], 'Canvas')?.props?.collection);
const escXml = s => s.replace(/[<>&'"]/g, c => `&#${c.charCodeAt(0)};`);
// project.siteUrl normalised to end in '/', or '' when unset/invalid
export function siteUrl(project) {
  try { const u = new URL(project.siteUrl); u.search = u.hash = ''; return u.href.endsWith('/') ? u.href : u.href + '/'; } catch { return ''; }
}
// where a page is written and the URL prefix its links/assets need. The 404 page is served for any missing path,
// so it uses root-relative URLs (the site URL's path, default /).
function pageOutput(name, clean, site) {
  if (name === '404') { const root = site ? new URL(site).pathname : '/'; return { file: '404.html', prefix: root, cssHref: `${root}404.css`, cssFile: '404.css' }; }
  const up = '../'.repeat(name.split('/').length - 1), css = name.split('/').pop() + '.css'; // nested pages (pages/a/b.json)
  if (clean && name !== 'index') return { file: `${name}/index.html`, prefix: up + '../', cssHref: css, cssFile: css };
  return { file: `${name}.html`, prefix: up, cssHref: css, cssFile: css };
}
// one item of a collection page: post/<slug>.html, or post/<slug>/index.html with clean URLs
function itemOutput(page, slugv, clean) {
  const up = '../'.repeat(page.split('/').length), css = page.split('/').pop() + '.css'; // the template may be nested too
  return clean ? { file: `${page}/${slugv}/index.html`, prefix: up + '../', cssHref: css, cssFile: css }
    : { file: `${page}/${slugv}.html`, prefix: up, cssHref: `${slugv}.css`, cssFile: `${slugv}.css` };
}

// Optional build.js in the project root (Node only, never copied to the site):
//   export function transformPage({ name, html, css, project }) -> { html?, css? }
//   export async function afterBuild({ out, root, project, pages })
async function buildHooks(root) {
  const f = path.join(root, 'build.js');
  if (!fs.existsSync(f)) return {};
  return import(`${pathToFileURL(f).href}?v=${(await fsp.stat(f)).mtimeMs}`);
}

// a new project: empty, or one of lib/sections.js TEMPLATES (pages made of sections, a theme, sample content)
export async function create(root, template = 'empty', theme) {
  if (fs.existsSync(path.join(root, 'project.json'))) throw new Error(`${root} already has a project.json`);
  for (const d of ['pages', 'assets', 'components', 'behaviours', 'animations']) await fsp.mkdir(path.join(root, d), { recursive: true });
  if (template && template !== 'empty') {
    for (const [f, text] of Object.entries(templateFiles(template, path.basename(root), theme))) {
      await fsp.mkdir(path.dirname(path.join(root, f)), { recursive: true });
      await fsp.writeFile(path.join(root, f), text);
    }
    return;
  }
  await fsp.writeFile(path.join(root, 'project.json'), JSON.stringify({ name: path.basename(root) }, null, 2));
  await fsp.writeFile(path.join(root, 'pages/index.json'), formatJSON(startPage(path.basename(root)))); // a flowing page
}

// ---------- user config: project registry + editor preferences (shared by every project and port) ----------
const CONFIG_HOME = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config');
const CONFIG = process.env.GPSB_CONFIG_DIR ?? path.join(CONFIG_HOME, 'gpsb');
// carry the project list + preferences over from the folder used before the gpsb rename
function migrateConfig() {
  const old = path.join(CONFIG_HOME, 'perfect-site-builder');
  if (process.env.GPSB_CONFIG_DIR || fs.existsSync(CONFIG) || !fs.existsSync(old)) return;
  try { fs.cpSync(old, CONFIG, { recursive: true }); } catch (e) { console.warn(`could not copy settings from ${old}: ${e.message}`); }
}
const cfgFile = n => path.join(CONFIG, n);
const readCfg = (n, d) => readJSON(cfgFile(n), d);
const writeCfg = async (n, v) => { await fsp.mkdir(CONFIG, { recursive: true }); await fsp.writeFile(cfgFile(n), JSON.stringify(v, null, 2)); };
const isProject = d => fs.existsSync(path.join(d, 'project.json'));

async function register(dir, touch = false) {
  const list = (await readCfg('projects.json', [])).filter(x => x.path !== dir);
  const prev = (await readCfg('projects.json', [])).find(x => x.path === dir);
  list.unshift({ path: dir, added: prev?.added ?? Date.now(), lastOpened: touch ? Date.now() : prev?.lastOpened ?? null });
  await writeCfg('projects.json', list);
}
async function projectList() {
  const out = [];
  for (const x of await readCfg('projects.json', [])) {
    const exists = isProject(x.path);
    const info = { ...x, exists, name: path.basename(x.path), open: x.path === root };
    if (exists) {
      const pj = await readJSON(path.join(x.path, 'project.json'), {});
      const pages = (await files(path.join(x.path, 'pages'))).filter(f => f.endsWith('.json'));
      const st = await fsp.stat(path.join(x.path, 'project.json'));
      Object.assign(info, { name: pj.name || info.name, pages: pages.length, assets: (await files(path.join(x.path, 'assets'))).filter(f => !path.basename(f).startsWith('.')).length, modified: st.mtimeMs });
    }
    out.push(info);
  }
  return out.sort((a, b) => (b.lastOpened ?? 0) - (a.lastOpened ?? 0));
}

// ---------- dev server (hub + editor) ----------
let root = null, watcher = null; // project currently open in the editor; watcher: { close() } for all its fs watchers
const notOpen = () => Object.assign(new Error('no project open'), { code: 409 });
function safe(rel, write = false) {
  if (!root) throw notOpen();
  const p = path.resolve(root, String(rel ?? ''));
  if (p !== root && !p.startsWith(root + path.sep)) throw Object.assign(new Error('path outside project'), { code: 403 });
  if (write && p === root) throw Object.assign(new Error('refusing to modify the project folder itself'), { code: 403 }); // e.g. an empty path
  return p;
}
const send = (res, code, body, type = 'text/plain') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
const sendJSON = (res, v) => send(res, 200, JSON.stringify(v), MIME.json);
const readBody = req => new Promise((ok, err) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); req.on('error', err); });
const bodyJSON = async req => JSON.parse(String(await readBody(req)) || '{}');
const absDir = p => { if (!p || !path.isAbsolute(String(p))) throw Object.assign(new Error('absolute path required'), { code: 400 }); return path.resolve(String(p)); };

async function sendFile(res, file) {
  const st = await fsp.stat(file).catch(() => null);
  if (!st?.isFile()) return send(res, 404, 'not found');
  // no-cache (not no-store): the browser keeps the file and revalidates it, so a page can reuse an image it already
  // has (sprite swaps, re-applied styles) instead of re-downloading it and drawing nothing meanwhile; edits still show
  const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  // versioned URLs (?v=, see assetVersions) never change content: cache for good, no revalidation per use
  const cache = /[?&]v=/.test(res.req.url) ? 'public, max-age=31536000, immutable' : 'no-cache';
  const head = { 'content-type': MIME[ext(file)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': cache, etag, 'last-modified': st.mtime.toUTCString() };
  if (res.req.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
  // single byte range (media seeking; Safari needs it to play video at all)
  const m = /^bytes=(\d*)-(\d*)$/.exec(res.req.headers.range ?? '');
  let start = 0, end = st.size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], end); } else start = Math.max(0, st.size - +m[2]);
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${st.size}` });
  } else res.writeHead(200, { ...head, 'content-length': st.size });
  if (!st.size) return res.end();
  fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

async function openProject(dir) {
  if (!isProject(dir)) throw Object.assign(new Error(`no project.json in ${dir}`), { code: 400 });
  root = dir;
  await register(dir, true);
  watcher?.close();
  watcher = watchProject(dir);
  // like Unity opening a project: download packages the lock lists but packages/ lacks (the watcher tells the editor)
  pm.install(dir, { log: m => console.log(`packages: ${m}`) }).then(r => r.warnings.forEach(w => console.warn(`packages: ${w}`)), e => console.error(`packages: ${e.message}`));
}

// Hot reload: tell editors about changed project files. Only the source folders are watched recursively (plus the root
// itself for project.json/build.js): the output folder and .git can be big and change under a recursive watcher (a
// rebuild, a commit), which made it fail. A watcher that errors is restarted.
const SOURCES = ['pages', 'assets', 'components', 'behaviours', 'extensions', 'animations', 'prefabs', 'public', 'packages', 'content'];
function watchProject(dir, onChange = f => { for (const c of clients) c.write(`data: ${JSON.stringify({ file: f })}\n\n`); }) {
  const ws = new Map(); // folder ('' = root) -> FSWatcher
  let t, closed = false;
  const pending = new Set(); // every file changed in the debounce window (a save-all, a formatter), not just the last
  const changed = f => {
    if (f.split(path.sep).some(p => p.startsWith('.'))) return;
    pending.add(f.split(path.sep).join('/'));
    clearTimeout(t);
    t = setTimeout(() => { const files = [...pending]; pending.clear(); for (const file of files) onChange(file); }, 100);
  };
  const watch = d => {
    if (closed || ws.has(d) || (d && !fs.existsSync(path.join(dir, d)))) return;
    try {
      const w = fs.watch(path.join(dir, d), { recursive: !!d }, (_, f) => {
        if (!f) return;
        changed(d ? path.join(d, f) : f);
        if (!d && SOURCES.includes(f)) watch(f); // a source folder created later
      });
      w.on('error', () => { w.close(); ws.delete(d); setTimeout(() => watch(d), 500); });
      ws.set(d, w);
    } catch { /* the folder went away; watched again if it comes back */ }
  };
  ['', ...SOURCES].forEach(watch);
  return { close: () => { closed = true; for (const w of ws.values()) w.close(); } };
}

async function hubApi(req, res, p, q) {
  if (p === '/api/hub/projects') return sendJSON(res, { projects: await projectList(), open: root, home: os.homedir() });
  if (p === '/api/hub/ls') { // directory browser for New / Add
    let dir = absDir(q.get('path') || os.homedir());
    if (!(await fsp.stat(dir).catch(() => null))?.isDirectory()) dir = os.homedir(); // e.g. a remembered folder was deleted
    const ents = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    const dirs = ents.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => ({ name: e.name, project: isProject(path.join(dir, e.name)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return sendJSON(res, { path: dir, parent: path.dirname(dir) === dir ? null : path.dirname(dir), project: isProject(dir), dirs, sep: path.sep });
  }
  if (req.method !== 'POST') return send(res, 405, 'POST only');
  const b = await bodyJSON(req);
  if (p === '/api/hub/open') { await openProject(absDir(b.path)); return sendJSON(res, { ok: true, open: root }); }
  if (p === '/api/hub/add') {
    const d = absDir(b.path);
    if (!isProject(d)) throw Object.assign(new Error(`no project.json in ${d}`), { code: 400 });
    await register(d); return sendJSON(res, { ok: true });
  }
  if (p === '/api/hub/remove') { // forget only; files stay on disk
    const d = absDir(b.path);
    await writeCfg('projects.json', (await readCfg('projects.json', [])).filter(x => x.path !== d));
    if (root === d) { root = null; watcher?.close(); }
    return sendJSON(res, { ok: true });
  }
  if (p === '/api/hub/create') {
    const name = String(b.name ?? '').trim();
    if (!/^[\w.-][\w .-]*$/.test(name)) throw Object.assign(new Error('invalid project name'), { code: 400 });
    const d = path.join(absDir(b.dir), name);
    if (fs.existsSync(d) && (await fsp.readdir(d)).length) throw Object.assign(new Error(`${d} exists and is not empty`), { code: 409 });
    if (b.template === 'showcase') {
      await fsp.cp(path.join(TOOL, 'example'), d, { recursive: true, filter: f => !f.includes(`${path.sep}dist`) });
      const pj = path.join(d, 'project.json');
      await fsp.writeFile(pj, JSON.stringify({ ...await readJSON(pj, {}), name }, null, 2));
    } else {
      if (b.template && b.template !== 'empty' && !TEMPLATES[b.template]) throw Object.assign(new Error(`unknown template ${b.template}`), { code: 400 });
      await create(d, b.template, b.theme);
    }
    await register(d);
    return sendJSON(res, { ok: true, path: d });
  }
  send(res, 404, 'not found');
}
// Package Manager window (editor/packages.js); every change answers with the new list
async function packagesApi(req, res, p, q) {
  if (!root) throw notOpen();
  if (req.method === 'GET') {
    if (p === '/api/packages') return sendJSON(res, await pm.list(root));
    if (p === '/api/packages/outdated') return sendJSON(res, await pm.outdated(root));
    if (p === '/api/packages/search') return sendJSON(res, await pm.search(root, q.get('q') ?? ''));
    if (p === '/api/packages/info') return sendJSON(res, await pm.info(root, q.get('name') ?? ''));
    return send(res, 404, 'not found');
  }
  const b = await bodyJSON(req), op = { add: () => pm.add(root, b.specs ?? []), remove: () => pm.remove(root, b.names ?? []), update: () => pm.update(root, b.names ?? []) }[p.slice(14)];
  if (!op) return send(res, 404, 'not found');
  const r = await op().catch(e => { throw Object.assign(e, { code: 400 }); });
  return sendJSON(res, { ...r, list: await pm.list(root) });
}

// Open a project file in the user's code editor. The command comes from the environment only, never from the page or
// prefs: project scripts run in the editor page, so anything it can write must not choose a program to run.
// No OS default opener: on Windows that runs .js files (Windows Script Host). Terminal editors ($EDITOR) need a TTY.
// Windows: find a command on PATH (with PATHEXT), so an .exe runs without a shell; a .cmd/.bat shim (VS Code's `code`)
// needs cmd.exe, with every argument quoted and its metacharacters (% & | …) escaped, twice: cmd reads the line, then
// the batch file reads it again (as the cross-spawn package does). Only PATH is searched, never the current folder,
// and nothing inside the open project counts: a code.cmd there (downloaded, or written through the editor) must not
// stand in for your editor.
export function whichWin(cmd, { env = process.env, project = root } = {}) {
  const inProject = f => project && !path.relative(path.resolve(project), path.resolve(f)).startsWith('..') && !path.isAbsolute(path.relative(path.resolve(project), path.resolve(f)));
  if (/[\\/]/.test(cmd)) return path.isAbsolute(cmd) && fs.existsSync(cmd) && !inProject(cmd) ? cmd : null; // a full path you gave
  const exts = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const names = exts.some(x => cmd.toLowerCase().endsWith(x.toLowerCase())) ? [cmd] : [...new Set(exts.flatMap(x => [cmd + x.toLowerCase(), cmd + x]))];
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1'))) // cmd accepts "C:\Tools"
    if (dir && path.isAbsolute(dir) && !inProject(dir)) for (const n of names) { const f = path.join(dir, n); if (fs.existsSync(f)) return f; }
  return null;
}
const cmdMeta = s => s.replace(/([()\][%!^"`<>&|;, *?])/g, '^$1');
export const cmdArg = (a, shim) => { const q = cmdMeta(`"${String(a).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`); return shim ? cmdMeta(q) : q; };
const notFound = cmd => `"${cmd}" not found. Install VS Code's \`code\` command, or start gpsb with GPSB_EDITOR set to your editor (e.g. GPSB_EDITOR=subl)`;
function openExternal(file) {
  const [cmd, ...args] = (process.env.GPSB_EDITOR?.trim() || 'code').match(/"[^"]*"|\S+/g).map(a => a.replace(/^"(.*)"$/, '$1'));
  let bin = cmd, argv = [...args, file], opts = {};
  if (process.platform === 'win32') {
    const found = whichWin(cmd);
    if (!found) return Promise.reject(Object.assign(new Error(notFound(cmd)), { code: 400 })); // never let cmd search the project
    if (/\.(cmd|bat)$/i.test(found)) {
      argv = ['/d', '/s', '/c', `"${[cmdArg(found), ...argv.map(a => cmdArg(a, true))].join(' ')}"`];
      bin = process.env.comspec || 'cmd.exe'; opts = { windowsVerbatimArguments: true, windowsHide: true, env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } };
    } else bin = found;
  }
  return new Promise((ok, err) => {
    const c = spawn(bin, argv, { cwd: root, detached: true, stdio: 'ignore', ...opts });
    c.on('spawn', () => { c.unref(); ok(); });
    c.on('error', e => err(Object.assign(new Error(e.code === 'ENOENT' ? notFound(cmd) : `${cmd}: ${e.message}`), { code: 400 })));
  });
}

const clients = new Set();
function serve(initial, { port = PORT, log = console.log } = {}) {
  migrateConfig();
  let PORT = port; // the real one once listening (port 0: any free port, as the desktop app asks)
  const server = http.createServer(async (req, res) => {
    try {
      // only our own pages may talk to us: block DNS rebinding (Host) and cross-site writes (custom header)
      if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(res, 403, 'bad host');
      if (req.method !== 'GET' && req.headers['x-gpsb'] !== '1') return send(res, 403, 'missing x-gpsb header');
      // writes from an editor tab must target the project it loaded (another may have been opened since)
      if (req.method !== 'GET' && p0(req).startsWith('/api/') && !p0(req).startsWith('/api/hub/') && p0(req) !== '/api/prefs' && req.headers['x-gpsb-project'] !== encodeURIComponent(root ?? ''))
        return send(res, 409, 'a different project is open now; reload the editor');
      const u = new URL(req.url, 'http://x');
      const p = decodeURIComponent(u.pathname);
      const q = u.searchParams;
      if (p === '/' || p === '/hub') return sendFile(res, path.join(TOOL, 'editor/hub.html'));
      if (p === '/editor' || p === '/editor/') {
        if (!root) { res.writeHead(302, { location: '/' }); return res.end(); }
        // the editor imports the project's scripts itself (props, methods, extensions): give it the packages' import map
        const imports = Object.fromEntries(Object.entries(pm.packageImports(await pm.readLock(root).catch(() => null))).map(([k, v]) => [k, '/project/packages/' + pm.packageUrl(v)]));
        const html = (await fsp.readFile(path.join(TOOL, 'editor/index.html'), 'utf8')).replace('</head>', `  <script type="importmap">${JSON.stringify({ imports }).replace(/</g, '\\u003c')}</script>\n</head>`);
        return send(res, 200, html, MIME.html);
      }
      if (p.startsWith('/editor/') || p.startsWith('/lib/')) {
        const f = path.resolve(TOOL, '.' + p);
        if (!f.startsWith(TOOL + path.sep)) return send(res, 403, 'forbidden');
        return sendFile(res, f);
      }
      if (p.startsWith('/api/hub/')) return await hubApi(req, res, p, q);
      if (p.startsWith('/api/packages')) return await packagesApi(req, res, p, q);
      if (p === '/api/prefs') {
        if (req.method === 'PUT') { await writeCfg('prefs.json', await bodyJSON(req)); return sendJSON(res, { ok: true }); }
        return sendJSON(res, await readCfg('prefs.json', {}));
      }
      if (p === '/preview') { res.writeHead(302, { location: '/preview/' }); return res.end(); }
      if (p.startsWith('/preview/')) { if (!root) throw notOpen(); return await sendBuilt(req, res, OUT ? path.resolve(OUT) : path.join(root, 'dist'), p.slice(8)); } // the last build
      if (p.startsWith('/project/gpsb/')) return sendFile(res, path.join(TOOL, 'lib', path.basename(p)));
      const comp = p.match(/^\/project\/components\/(.+?)(\.script)?\.js$/);
      if (comp) {
        const src = await fsp.readFile(safe(`components/${comp[1]}.html`), 'utf8').catch(e => { if (e.code === 409) throw e; return null; });
        if (src == null) return send(res, 404, 'no component');
        const out = compileComponent(comp[1], src);
        return send(res, 200, out[comp[1] + (comp[2] ?? '') + '.js'] ?? '', MIME.js);
      }
      // a TypeScript script, served under its published .js name (a syntax error comes back as a script that throws it)
      const ts = p.match(/^\/project\/((?:behaviours|extensions)\/.+)\.js$/);
      if (ts && !fs.existsSync(safe(ts[1] + '.js')) && fs.existsSync(safe(ts[1] + '.ts'))) {
        const src = await fsp.readFile(safe(ts[1] + '.ts'), 'utf8');
        let js;
        try { js = withMap(compileTS(src, ts[1] + '.ts')); } catch (e) { js = `throw new SyntaxError(${JSON.stringify(`${ts[1]}.ts: ${e.message}`)});\n`; }
        return send(res, 200, js, MIME.js);
      }
      // pages rendered on the fly (Links / IFrames in the editor preview, Play mode): pages, collection items, tag pages,
      // further pages of paged lists, RSS feeds; as the build would write them (drafts included)
      const rel = p.match(/^\/project\/((?:[\w-]+\/)*[\w-]+\.(?:html|xml))$/)?.[1], top = rel?.split(/[/.]/)[0];
      if (rel && (fs.existsSync(safe(`pages/${top}.json`)) || fs.existsSync(safe(`pages/${top}`)) || top === 'page' || /^[a-z]{2,3}(-[\w]+)*$/.test(top))) {
        const P = await loadProject(root), extensionVersions = statExtVersions(P);
        await loadExtensions(root, P, extensionVersions);
        for (const t of Object.values(P.pages)) expandPrefabs(t, P.prefabs);
        const cx = extra => ctxFor(P, { assetVersions: statVersions(P), extensionVersions, collections: collectionsOf(P), ...extra });
        const feed = rel.match(/^(.+)\/feed\.xml$/)?.[1], site = `http://${req.headers.host}/project/`;
        if (feed && P.pages[feed]) { const f = feedOf(P, feed, cx(), site, false); if (f) return send(res, 200, f.xml, 'application/rss+xml; charset=utf-8'); }
        const o = outputsOf(P, cx, false, '').find(x => x.file === rel);
        if (o) return send(res, 200, renderDocument(o.tree, cx({ prefix: o.name === '404' ? '' : o.prefix, ...o.extra }), { name: o.name.split('/').pop(), cssHref: null, scope: o.scope }).html, MIME.html);
      }
      if (p.startsWith('/project/')) { // project files; public/ is served at the root as on the built site (public/vendor/x.js -> vendor/x.js)
        const f = safe(p.slice(9)), pub = safe('public/' + p.slice(9));
        return sendFile(res, !fs.existsSync(f) && fs.existsSync(pub) ? pub : f);
      }
      if (p === '/api/project') {
        if (!root) throw notOpen();
        const P = await loadProject(root);
        if (usesTS(root, P)) { // keep the IDE typings in step with the project's components
          await loadExtensions(root, P, statExtVersions(P));
          await writeTypes(root, P).catch(e => P.errors.push({ file: '.gpsb/types', error: e.message }));
        }
        return sendJSON(res, { root, ...P });
      }
      if (p === '/api/file') {
        const f = safe(q.get('path'), req.method !== 'GET');
        if (req.method === 'PUT') {
          await fsp.mkdir(path.dirname(f), { recursive: true });
          await new Promise((ok, err) => req.pipe(fs.createWriteStream(f)).on('finish', ok).on('error', err));
          return sendJSON(res, { ok: true });
        }
        if (req.method === 'DELETE') { await fsp.rm(f, { recursive: true, force: true }); return sendJSON(res, { ok: true }); }
        return sendFile(res, f);
      }
      if (p === '/api/rename' && req.method === 'POST') {
        const to = safe(q.get('to'), true), from = safe(q.get('from'), true);
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.rename(from, to);
        return sendJSON(res, { ok: true });
      }
      if (p === '/api/reveal' && req.method === 'POST') { // Show folder: the built site in the system's file manager
        if (!root) throw notOpen();
        const dir = OUT ? path.resolve(OUT) : path.join(root, 'dist');
        if (!fs.existsSync(dir)) return sendJSON(res, { ok: false, path: dir, error: 'not built yet' });
        const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
        const ok = await new Promise(done => { try { const c = spawnProcess(cmd, [dir], { detached: true, stdio: 'ignore' }); c.on('error', () => done(false)); c.on('spawn', () => { c.unref(); done(true); }); } catch { done(false); } });
        return sendJSON(res, { ok, path: dir });
      }
      if (p === '/api/open-external' && req.method === 'POST') { await openExternal(safe(q.get('path'))); return sendJSON(res, { ok: true }); }
      if (p === '/api/build' && req.method === 'POST') { if (!root) throw notOpen(); return sendJSON(res, await build(root, OUT && path.resolve(OUT))); }
      if (p === '/api/events') { // file-change notifications (external edits -> editor reload)
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(': hi\n\n');
        clients.add(res); req.on('close', () => clients.delete(res));
        return;
      }
      send(res, 404, 'not found');
    } catch (e) {
      send(res, [400, 403, 409].includes(e.code) ? e.code : 500, String(e.message ?? e));
    }
  });
  const p0 = req => decodeURIComponent(new URL(req.url, 'http://x').pathname);
  return new Promise((ok, err) => {
    server.once('error', err);
    server.listen(PORT, '127.0.0.1', async () => {
      PORT = server.address().port;
      if (initial) await openProject(initial);
      log(`graphicmismatch's perfect site builder\n  hub:     http://127.0.0.1:${PORT}/${initial ? `\n  project: ${initial}\n  editor:  http://127.0.0.1:${PORT}/editor/` : ''}`);
      ok({ url: `http://127.0.0.1:${PORT}/`, port: PORT, close: () => new Promise(done => { watcher?.close(); for (const c of clients) c.end(); server.close(() => done()); server.closeAllConnections?.(); }) });
    });
  });
}
// The editor's server for the desktop app (desktop/main.mjs): on a free port, the hub (or `initial` open).
// -> { url, port, close() }
export const startEditor = ({ port = 0, initial = null, log = () => {} } = {}) => serve(initial, { port, log });

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (cmd === 'new') create(ROOT, TEMPLATE, THEME).then(() => console.log(`created ${ROOT}\nnext: gpsb serve ${dir}`), e => { console.error(e.message); process.exit(1); });
  else if (cmd === 'build') build(ROOT, OUT && path.resolve(OUT)).then(r => {
    for (const w of r.warnings) console.warn('warning: ' + w);
    for (const f of r.audit.filter(f => f.level === 'error')) console.log('audit ' + auditLine(f)); // stdout: findings never fail a build
    if (r.audit.length) console.log(`audit: ${auditSummary(r.audit)} (gpsb audit ${dir} lists them all)`);
    console.log(`built ${r.files.length} page(s) from ${r.pages.length} page file(s) -> ${r.out}`);
  }, e => { console.error(e.message); process.exit(1); });
  else if (cmd === 'audit') audit(ROOT).then(r => {
    for (const e of r.errors) console.warn(`warning: ${e.file}: ${e.error}`);
    for (const f of r.findings) console.log(auditLine(f));
    console.log(r.findings.length ? `audit: ${auditSummary(r.findings)}` : 'audit: no problems found');
    if (r.findings.some(f => f.level === 'error')) process.exitCode = 1;
  }, e => { console.error(e.message); process.exit(1); });
  else if (['add', 'remove', 'update', 'install', 'packages', 'search'].includes(cmd)) packagesCli(cmd).catch(e => { console.error(e.message); process.exit(1); });
  else if (cmd === 'types') loadProject(ROOT).then(async P => { await loadExtensions(ROOT, P, statExtVersions(P)); await writeTypes(ROOT, P); console.log(`wrote ${path.join(ROOT, '.gpsb/types')} and tsconfig.json`); }).catch(e => { console.error(e.message); process.exit(1); });
  else if (cmd === 'preview') {
    if (!isProject(ROOT)) { console.error(`no project.json in ${ROOT} (run: gpsb new ${dir})`); process.exit(1); }
    preview(ROOT, OUT && path.resolve(OUT)).catch(e => { console.error(e.message); process.exit(1); });
  } else if (cmd === 'serve' || cmd === 'hub') {
    if (cmd === 'serve' && !isProject(ROOT)) { console.error(`no project.json in ${ROOT} (run: gpsb new ${dir})`); process.exit(1); }
    serve(cmd === 'serve' ? ROOT : null).catch(e => { console.error(e.code === 'EADDRINUSE' ? `port ${PORT} is in use (try --port N)` : e.message); process.exit(1); });
  } else { console.log('usage: gpsb [hub] | gpsb serve [dir] [--port N] | gpsb new <dir> [--template T] [--theme T] | gpsb build [dir] [--out D] | gpsb preview [dir] [--lan] | gpsb audit [dir] | gpsb types [dir]\n'
    + '       gpsb add <pkg>[@range]… | remove <pkg>… | update [pkg…] | install | packages | search <text>   [--dir <project>]'); process.exit(1); }
}

// Node API (api.js): the site as data, to render pages outside a build, e.g. from a server with fresh data.
// openSite(root, { drafts }) → { project, errors, pages() → [{ name, url, file }], render(page, { json, cssHref }) }.
// render: page = a URL ('about.html', 'blog/hello.html'), output file or name ('about', 'blog/hello'); `json` replaces
// JSON sources ({ 'data/posts.json': [...] }), so collection pages and Repeats show it. → { html, css } or null.
export async function openSite(projectRoot, { drafts = false } = {}) {
  const r = path.resolve(projectRoot), P = await loadProject(r);
  if (!drafts) P.json = publishedJSON(P.json);
  const extensionVersions = statExtVersions(P);
  await loadExtensions(r, P, extensionVersions);
  for (const t of Object.values(P.pages)) expandPrefabs(t, P.prefabs);
  const clean = !!P.project.cleanUrls, site = siteUrl(P.project), assetVersions = statVersions(P);
  const outputs = json => {
    const Q = json ? { ...P, json: { ...P.json, ...(drafts ? json : publishedJSON(json)) } } : P;
    const cx = extra => ctxFor(Q, { assetVersions, extensionVersions, collections: collectionsOf(Q), cleanUrls: clean, ...extra });
    return { cx, outs: outputsOf(Q, cx, clean, site) };
  };
  return {
    project: P.project, errors: P.errors,
    pages: () => outputs().outs.map(o => ({ name: o.name, url: o.url, file: o.file })),
    render(page, { json, cssHref } = {}) {
      const { cx, outs } = outputs(json), want = String(page).replace(/^\/+/, '');
      const o = outs.find(x => x.file === want || x.url === want || x.name === want);
      return o ? renderDocument(o.tree, cx({ prefix: o.prefix, ...o.extra }), { name: o.name.split('/').pop(), cssHref: cssHref ?? o.cssHref, scope: o.scope }) : null;
    },
  };
}

// a built site's file for a URL path, as static hosts resolve it: about → about.html, a folder → its index.html,
// 404.html (status 404) when nothing matches. `inject` goes before </body> of HTML pages.
async function sendBuilt(req, res, out, pathname, inject = '') {
  const f = path.resolve(out, decodeURIComponent(pathname).replace(/^\/+/, ''));
  if (f !== out && !f.startsWith(out + path.sep)) return send(res, 403, 'forbidden');
  const isFile = async x => (await fsp.stat(x).catch(() => null))?.isFile();
  let file = null, code = 200;
  for (const c of [f, path.join(f, 'index.html'), f + '.html']) if (await isFile(c)) { file = c; break; }
  if (!file && await isFile(path.join(out, '404.html'))) { file = path.join(out, '404.html'); code = 404; }
  if (!file) return send(res, 404, 'not found (build the site first?)');
  if (ext(file) !== 'html') return sendFile(res, file);
  const html = (await fsp.readFile(file, 'utf8')).replace(/<\/body>(?![\s\S]*<\/body>)/, `${inject}</body>`);
  res.writeHead(code, { 'content-type': MIME.html, 'cache-control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : html);
}

// gpsb preview: the built site, served the way a static host serves it (about → about.html, folder → index.html,
// 404.html for missing pages), rebuilt when a source file changes; open tabs reload. Read-only: no editor API.
// --lan listens on every interface; a visitor needs the key from the printed link once (then a cookie).
export async function preview(projectRoot, out = path.join(projectRoot, 'dist'), { port = PORT, lan = LAN, log = console.log } = {}) {
  const key = crypto.randomBytes(9).toString('base64url'), tabs = new Set();
  let building = null, again = false;
  const rebuild = async () => {
    if (building) { again = true; return building; }
    building = (async () => {
      do {
        again = false;
        try {
          const r = await build(projectRoot, out);
          for (const w of r.warnings) log('warning: ' + w);
          log(`built ${r.files.length} page(s)${r.audit.length ? ` (audit: ${auditSummary(r.audit)})` : ''}`);
          for (const t of tabs) t.write('data: reload\n\n');
        } catch (e) { log(e.message); }
      } while (again);
      building = null;
    })();
    return building;
  };
  await rebuild();
  const w = watchProject(projectRoot, f => { if ([...SOURCES, 'project.json', 'build.js'].includes(f.split('/')[0])) rebuild(); });
  const reload = '<script>new EventSource("/__gpsb/reload").onmessage = () => location.reload();</script>';
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x');
      if (lan) {
        const cookie = /(?:^|;\s*)gpsb_preview=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
        if (u.searchParams.get('key') === key) res.setHeader('set-cookie', `gpsb_preview=${key}; Path=/; HttpOnly; SameSite=Strict`);
        else if (cookie !== key) return send(res, 403, 'Open the link gpsb preview printed (it holds the access key).');
      } else if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) return send(res, 403, 'bad host');
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'read-only');
      if (u.pathname === '/__gpsb/reload') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(': hi\n\n'); tabs.add(res); req.on('close', () => tabs.delete(res));
        return;
      }
      await building;
      return await sendBuilt(req, res, out, u.pathname, reload);
    } catch (e) { send(res, 500, e.message); }
  });
  await new Promise((ok, err) => { server.once('error', err); server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', ok); });
  const at = server.address().port;
  const urls = [`http://127.0.0.1:${at}/${lan ? `?key=${key}` : ''}`];
  if (lan) for (const a of Object.values(os.networkInterfaces()).flat()) if (a && a.family === 'IPv4' && !a.internal) urls.push(`http://${a.address}:${at}/?key=${key}`);
  log(`preview of ${out}\n${urls.map(x => '  ' + x).join('\n')}\nrebuilds when you save; Ctrl+C stops`);
  return { port: at, key, close: () => { w.close(); for (const t of tabs) t.end(); server.close(); } };
}

async function packagesCli(cmd) {
  const proj = path.resolve(DIR ?? (cmd === 'install' || cmd === 'packages' ? dir : '.')), names = args.slice(1);
  if (cmd === 'search') {
    for (const r of await pm.search(proj, names.join(' '))) console.log(`${r.name.padEnd(32)} ${r.version.padEnd(10)} ${r.description.slice(0, 70)}`);
    return;
  }
  if (!isProject(proj)) throw new Error(`no project.json in ${proj} (use --dir <project>)`);
  if (cmd === 'packages') {
    const [l, o] = await Promise.all([pm.list(proj), pm.outdated(proj).catch(() => ({}))]);
    if (!l.packages.length) return console.log('no packages (add one with: gpsb add <name>)');
    for (const x of l.packages.sort((a, b) => b.direct - a.direct || a.name.localeCompare(b.name))) {
      const up = o[x.name]?.latest && o[x.name].latest !== x.version ? ` (latest ${o[x.name].latest})` : '';
      console.log(`${x.direct ? '' : '  '}${x.name.padEnd(x.direct ? 32 : 30)} ${x.version.padEnd(10)} ${x.typesOnly ? 'types' : x.format}${x.installed ? '' : ' NOT INSTALLED'}${x.direct ? up : ''}`);
    }
    return;
  }
  if ((cmd === 'add' || cmd === 'remove') && !names.length) throw new Error(`usage: gpsb ${cmd} <package>…`);
  const log = m => console.log(m);
  const r = await (cmd === 'add' ? pm.add(proj, names, { log }) : cmd === 'remove' ? pm.remove(proj, names, { log }) : cmd === 'update' ? pm.update(proj, names, { log }) : pm.install(proj, { log }));
  for (const w of r.warnings) console.warn('warning: ' + w);
  console.log([r.installed.length && `installed ${r.installed.join(', ')}`, r.removed.length && `removed ${r.removed.join(', ')}`].filter(Boolean).join('; ') || 'packages are up to date');
}
