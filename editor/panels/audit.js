// Audit: accessibility and SEO checks of the project's pages (lib/audit.js), kept up to date as you edit.
// Click a finding to go to its page and select the object it's about; the Inspector then shows the field to fix.
import * as S from '../state.js';
import { auditSite, RULES } from '/lib/audit.js';
import { openCode } from '../files.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const svg = inner => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">${inner}</svg>`;
const ICON = {
  info: svg('<circle cx="8" cy="8" r="7" fill="#a8a8a8"/><rect x="7" y="7" width="2" height="5" fill="#2a2a2a"/><rect x="7" y="4" width="2" height="2" fill="#2a2a2a"/>'),
  warning: svg('<path d="M8 1l7.5 13.5H.5z" fill="#e8b730"/><rect x="7" y="5.5" width="2" height="5" fill="#2a2a2a"/><rect x="7" y="11.5" width="2" height="2" fill="#2a2a2a"/>'),
  error: svg('<circle cx="8" cy="8" r="7" fill="#e05252"/><path d="M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6" stroke="#fff" stroke-width="1.8"/>'),
};
const LABEL = { error: 'Errors', warning: 'Warnings', info: 'Notes' };
const store = (k, v) => { try { localStorage['gpsbAudit' + k] = JSON.stringify(v); } catch { /* private mode */ } };
const stored = (k, d) => { try { return JSON.parse(localStorage['gpsbAudit' + k] ?? 'null') ?? d; } catch { return d; } };

// every finding of the project, as the build would report it
export function runAudit() {
  if (!S.S.P) return [];
  const f = auditSite({ pages: S.S.P.pages, ctx: S.ctx(), assets: S.S.P.assets, project: S.S.P.project });
  // text that doesn't fit its box: measured in the open page's preview (the Scene marks it), so this page only
  for (const el of S.S.previewWin?.document?.querySelectorAll('[data-gpsb-overflow]') ?? []) {
    const n = S.node(el.dataset.gpsb);
    if (n) f.push({ page: S.S.page, id: n.id, name: n.name, level: RULES['text-overflow'].level, rule: 'text-overflow',
      message: 'The text runs past its box (red dashed outline in the Scene). Make the box bigger, shorten the text, or add a Content Size Fitter (Vertical: Preferred) so the box grows with it.' });
  }
  const order = { error: 0, warning: 1, info: 2 };
  return f.sort((a, b) => order[a.level] - order[b.level]);
}

export function mount(el) {
  el.classList.add('aud');
  const opts = stored('Opts', { scope: 'all', error: true, warning: true, info: true });
  el.innerHTML = `
    <div class="aud-bar">
      <select class="aud-scope" title="Which pages to check"><option value="all">All pages</option><option value="page">This page</option></select>
      ${['error', 'warning', 'info'].map(l => `<button class="aud-btn lv" data-o="${l}" title="Show ${LABEL[l].toLowerCase()}">${ICON[l]}<span>0</span></button>`).join('')}
      <span class="aud-grow"></span>
      <span class="aud-when"></span>
      <button class="aud-btn" data-a="run" title="Check again">Re-check</button>
    </div>
    <div class="aud-list" tabindex="0"></div>`;
  const $ = s => el.querySelector(s), list = $('.aud-list'), bar = $('.aud-bar'), scope = $('.aud-scope');
  scope.value = opts.scope;
  let findings = [], stale = true, timer = 0, picked = '';

  const visible = () => !!el.offsetWidth;
  function run() {
    clearTimeout(timer);
    if (!S.S.P) return;
    try { findings = runAudit(); } catch (e) { findings = []; S.log(`Audit: ${e.message}`, 'error', { stack: e.stack }); }
    stale = false;
    $('.aud-when').textContent = `checked ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    draw();
  }
  // edits re-check while the window is showing (debounced); otherwise the next time it's shown
  const later = () => { stale = true; if (visible()) { clearTimeout(timer); timer = setTimeout(run, 500); } };

  function draw() {
    const inScope = findings.filter(f => opts.scope === 'all' || f.page === S.S.page || f.page === 'project.json'); // project-wide ones always show
    for (const b of bar.querySelectorAll('.lv')) {
      b.classList.toggle('on', !!opts[b.dataset.o]);
      b.querySelector('span').textContent = inScope.filter(f => f.level === b.dataset.o).length;
    }
    const shown = inScope.filter(f => opts[f.level]);
    if (!shown.length) {
      list.innerHTML = `<div class="aud-empty">${inScope.length ? 'Nothing to show with these filters.' : `<b>No problems found</b>${opts.scope === 'all' ? ' on any page' : ' on this page'}.`}
        <p>The audit checks page titles and descriptions, headings, alt text, link and button text, form labels, text contrast, broken links and anchors, missing files, and heavy images. The build runs it too.</p></div>`;
      return;
    }
    const pages = Map.groupBy(shown, f => f.page);
    list.innerHTML = [...pages].map(([page, fs]) => `
      ${opts.scope === 'all' ? `<div class="aud-page">${esc(page)}<span>${fs.length}</span></div>` : ''}
      ${fs.map(f => {
        const k = `${f.page}|${f.id}|${f.rule}`;
        return `<div class="aud-row ${f.level}${k === picked ? ' sel' : ''}" data-k="${esc(k)}" data-page="${esc(f.page)}" data-id="${esc(f.id)}" title="${esc(f.rule)}">${ICON[f.level]}
          <div class="aud-txt"><div><b>${esc(RULES[f.rule]?.title ?? f.rule)}</b> <span class="aud-obj">${esc(f.name)}</span></div><div class="aud-msg">${esc(f.message)}</div></div></div>`;
      }).join('')}`).join('');
  }

  function go(row) {
    picked = row.dataset.k;
    list.querySelectorAll('.sel').forEach(x => x.classList.remove('sel'));
    row.classList.add('sel');
    const { page, id } = row.dataset;
    if (page === 'project.json') return openCode('project.json'); // a project setting (redirects): open the file
    if (S.S.prefabEdit) S.closePrefab();
    if (page !== S.S.page) S.setPage(page);
    if (!S.node(id)) return S.log(`Audit: that object is no longer on ${page}`, 'warn');
    S.select(id); S.emit('frame');
  }
  list.onclick = e => { const r = e.target.closest('.aud-row'); if (r) go(r); };
  list.onkeydown = e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Enter') return;
    e.preventDefault(); e.stopPropagation();
    const rows = [...list.querySelectorAll('.aud-row')], i = rows.findIndex(r => r.classList.contains('sel'));
    const r = e.key === 'Enter' ? rows[i] : rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (r) { go(r); r.scrollIntoView({ block: 'nearest' }); }
  };
  bar.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.a === 'run') run();
    if (b.dataset.o) { opts[b.dataset.o] = !opts[b.dataset.o]; store('Opts', opts); draw(); }
  };
  scope.onchange = () => { opts.scope = scope.value; store('Opts', opts); draw(); };

  for (const ev of ['load', 'structure', 'props', 'content', 'assets', 'saved']) S.on(ev, later);
  S.on('page', () => { if (opts.scope === 'page') draw(); });
  S.on('show-tab', name => { if (name === 'audit' && stale) requestAnimationFrame(run); });
  S.on('layout', () => { if (stale && visible()) run(); });
  S.on('audit', run); // Build asks for a fresh check
  draw();
}
