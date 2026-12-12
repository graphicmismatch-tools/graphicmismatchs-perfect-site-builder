// Build the docs/ folder into a static site (GitHub Pages), with the builder's own Markdown renderer (lib/markdown.js).
// Usage: node scripts/build-docs.mjs [outDir=_site]
// docs/README.md becomes index.html, every other x.md becomes x.html; links between docs follow, and links out of
// docs/ (../lib/components.js, ../CONTRACT.md) point at the file on GitHub.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { markdown } from '../lib/markdown.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs'), OUT = path.resolve(process.argv[2] ?? path.join(ROOT, '_site'));
const REPO = process.env.GITHUB_REPOSITORY ?? 'graphicmismatch-tools/graphicmismatchs-perfect-site-builder';
const BRANCH = process.env.GITHUB_REF_NAME && !process.env.GITHUB_HEAD_REF ? process.env.GITHUB_REF_NAME : 'main';
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const page = f => (f === 'README.md' ? 'index.html' : f.replace(/\.md$/, '.html'));
const href = h => {
  if (/^([a-z][\w+.-]*:|#|\/\/)/i.test(h)) return h; // absolute, or an anchor on this page
  const [p, hash = ''] = h.split('#'), abs = path.resolve(DOCS, p), inDocs = path.dirname(abs) === DOCS && /\.md$/.test(p);
  if (inDocs && fs.existsSync(abs)) return page(path.basename(abs)) + (hash ? '#' + hash : '');
  const rel = path.relative(ROOT, abs).split(path.sep).join('/');
  return `https://github.com/${REPO}/blob/${BRANCH}/${rel}${hash ? '#' + hash : ''}`;
};

const files = fs.readdirSync(DOCS).filter(f => f.endsWith('.md')).sort((a, b) => (b === 'README.md') - (a === 'README.md') || a.localeCompare(b));
const titleOf = src => /^# +(.+)$/m.exec(src)?.[1].replace(/[`*_]/g, '') ?? 'gpsb';
const docs = files.map(f => { const src = fs.readFileSync(path.join(DOCS, f), 'utf8'); return { f, src, title: f === 'README.md' ? 'Overview' : titleOf(src) }; });

const CSS = `
:root { color-scheme: light dark; --bg: #fff; --fg: #1f2328; --dim: #59636e; --line: #d1d9e0; --code: #f6f8fa; --link: #0969da; --side: #f6f8fa; }
@media (prefers-color-scheme: dark) { :root { --bg: #0d1117; --fg: #e6edf3; --dim: #9198a1; --line: #30363d; --code: #161b22; --link: #4493f8; --side: #010409; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); display: grid; grid-template-columns: 260px minmax(0, 1fr); min-height: 100vh; }
nav { background: var(--side); border-right: 1px solid var(--line); padding: 20px 16px; position: sticky; top: 0; height: 100vh; overflow: auto; font-size: 14px; }
nav b { display: block; margin-bottom: 12px; font-size: 15px; }
nav a { display: block; padding: 3px 8px; border-radius: 6px; color: var(--fg); text-decoration: none; }
nav a:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); }
nav a.on { background: color-mix(in srgb, var(--link) 15%, transparent); color: var(--link); font-weight: 600; }
main { max-width: 900px; padding: 32px 40px 80px; }
a { color: var(--link); }
h1, h2, h3 { line-height: 1.25; margin: 1.6em 0 .6em; } h1 { margin-top: 0; font-size: 2em; } h2 { padding-bottom: .3em; border-bottom: 1px solid var(--line); }
code { font: 85% ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--code); padding: .2em .4em; border-radius: 6px; }
pre { background: var(--code); padding: 14px 16px; border-radius: 6px; overflow: auto; } pre code { padding: 0; background: none; }
table { border-collapse: collapse; display: block; overflow: auto; } th, td { border: 1px solid var(--line); padding: 6px 12px; text-align: left; vertical-align: top; }
blockquote { margin: 0; padding: 0 1em; color: var(--dim); border-left: 4px solid var(--line); }
img { max-width: 100%; }
.foot { margin-top: 48px; color: var(--dim); font-size: 14px; }
@media (max-width: 800px) { body { display: block; } nav { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--line); } main { padding: 24px 18px 60px; } }`;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'style.css'), CSS.trim() + '\n');
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
for (const d of docs) {
  const nav = docs.map(x => `<a href="${page(x.f)}"${x === d ? ' class="on" aria-current="page"' : ''}>${esc(x.title)}</a>`).join('\n');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(d.f === 'README.md' ? 'gpsb documentation' : `${d.title} · gpsb documentation`)}</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<nav aria-label="Documentation"><b><a href="index.html">gpsb docs</a></b>
${nav}
<a href="https://github.com/${REPO}">Source on GitHub</a></nav>
<main>
${markdown(d.src, { href, html: true })}
<p class="foot"><a href="https://github.com/${REPO}/blob/${BRANCH}/docs/${d.f}">Edit this page on GitHub</a></p>
</main>
</body>
</html>
`;
  fs.writeFileSync(path.join(OUT, page(d.f)), html);
}
console.log(`${docs.length} page(s) -> ${OUT}`);
