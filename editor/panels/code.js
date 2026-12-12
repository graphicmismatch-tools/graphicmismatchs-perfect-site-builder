// Generated Code: the current page's HTML / CSS exactly as built, highlighted, with line numbers.
import * as S from '../state.js';
import { buildSite } from './toolbar.js';
import { esc, highlightHTML, highlightCSS } from '../highlight.js';

let el, view, tab = 'html', visible = false, timer, code = null;

function update() {
  clearTimeout(timer);
  if (!visible || !S.S.P) return;
  const info = el.querySelector('.code-info');
  try { code = S.generatedCode(); }
  catch (e) { code = null; view.innerHTML = `<pre class="code-err">${esc(e.stack ?? e.message)}</pre>`; info.textContent = 'render error'; return; }
  const src = code[tab] ?? '', lines = src.split('\n').length;
  info.textContent = `${S.S.page}.${tab} · ${lines} lines · ${(new Blob([src]).size / 1024).toFixed(1)} KB`;
  view.innerHTML = `<pre class="code-gut">${Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre><pre class="code-src">${(tab === 'html' ? highlightHTML : highlightCSS)(src)}\n</pre>`;
}
const refresh = () => { if (visible) { clearTimeout(timer); timer = setTimeout(update, 250); } };

async function copy() {
  if (!code) return;
  try { await navigator.clipboard.writeText(code[tab]); }
  catch {
    const r = document.createRange(); r.selectNodeContents(view.querySelector('.code-src'));
    getSelection().removeAllRanges(); getSelection().addRange(r);
    if (!document.execCommand('copy')) return S.log('Copy failed: clipboard unavailable', 'warn');
  }
  S.log(`Copied ${S.S.page}.${tab} to the clipboard`);
}

export function mount(root) {
  el = root;
  el.classList.add('code');
  el.innerHTML = `
    <div class="code-bar">
      <div class="code-tabs"><button data-t="html" class="on">HTML</button><button data-t="css">CSS</button></div>
      <span class="code-info"></span>
      <button class="code-btn" data-a="copy" title="Copy to clipboard">Copy</button>
      <button class="code-btn primary" data-a="build" title="Save and build the static site">Build Site</button>
    </div>
    <div class="code-view" tabindex="0"></div>`;
  view = el.querySelector('.code-view');
  el.querySelector('.code-bar').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.t) { tab = b.dataset.t; el.querySelectorAll('[data-t]').forEach(x => x.classList.toggle('on', x === b)); view.scrollTo(0, 0); update(); }
    if (b.dataset.a === 'copy') copy();
    if (b.dataset.a === 'build') buildSite();
  };
  // Ctrl+A selects the code instead of every object (local key)
  view.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault(); e.stopPropagation();
      const r = document.createRange(); r.selectNodeContents(view.querySelector('.code-src') ?? view);
      getSelection().removeAllRanges(); getSelection().addRange(r);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') e.stopPropagation();
  };
  // visible = laid out in some dock area as its active tab (any area can host it)
  new ResizeObserver(() => { const v = el.offsetWidth > 0; if (v && !visible) { visible = true; update(); } visible = v; }).observe(el);
  for (const ev of ['load', 'structure', 'props', 'page', 'assets', 'anim']) S.on(ev, refresh);
}
