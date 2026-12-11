// Pages: new, duplicate, rename (links follow), set as home, delete. A small dialog instead of prompt(), and the menu
// both the toolbar's page button and File ▸ Page show.
import * as S from './state.js';

// the prefabs a new flowing page starts with, if the project has them
const shared = () => { const p = S.PAGE_PREFABS.filter(n => S.S.P.prefabs?.[n]); return p.length ? ` Starts with your ${p.join(' and ')} prefab${p.length > 1 ? 's' : ''}.` : ''; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// A modal asking for a page name (and, for a new page, its layout). onOk(name, layout) returns true to close.
function pageDialog({ title, value, ok, layout = false, note = '' }, onOk) {
  const ov = document.createElement('div');
  ov.className = 'prefs-overlay';
  ov.innerHTML = `
    <div class="prefs-win pg-win" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header><b>${esc(title)}</b><button class="prefs-x" title="Close (Esc)">✕</button></header>
      <section class="prefs-body">
        <label class="pg-row"><span>Name</span><input class="prefs-in pg-name" spellcheck="false" value="${esc(value)}"></label>
        <p class="prefs-note pg-help">Letters, digits, - and _. Use / for folders: <code>blog/post</code> is published as <code>blog/post.html</code>. <code>index</code> is the home page.</p>
        ${layout ? `<div class="pg-row"><span>Layout</span><div class="pg-layouts">
          <label><input type="radio" name="pg-l" value="flow" checked> <b>Flowing</b><small>Sections stack down the page, which grows with its content. Best for most pages, and works on phones.${shared()}</small></label>
          <label><input type="radio" name="pg-l" value="blank"> <b>Free</b><small>Place objects anywhere on a fixed-size board, like a slide or a poster.</small></label>
        </div></div>` : ''}
        ${note ? `<p class="prefs-note">${note}</p>` : ''}
        <p class="pg-err"></p>
        <div class="pg-foot"><button class="btn pg-cancel">Cancel</button><button class="btn primary pg-ok">${esc(ok)}</button></div>
      </section>
    </div>`;
  document.body.append(ov);
  const $ = s => ov.querySelector(s), input = $('.pg-name'), err = $('.pg-err');
  const check = () => {
    const v = input.value.trim();
    const msg = !v ? 'Enter a name.' : !S.validPageName(v) ? 'Only letters, digits, - and _ (and / between folder names).'
      : v !== value && S.S.P.pages[v] ? `There is already a page called ${v}.` : '';
    err.textContent = msg;
    $('.pg-ok').disabled = !!msg;
    return !msg;
  };
  const close = () => { removeEventListener('keydown', onKey, true); ov.remove(); };
  const submit = () => { if (check() && onOk(input.value.trim(), ov.querySelector('[name=pg-l]:checked')?.value) !== false) close(); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'Enter') { e.preventDefault(); submit(); } e.stopPropagation(); };
  addEventListener('keydown', onKey, true);
  input.oninput = check;
  $('.pg-ok').onclick = submit;
  $('.pg-cancel').onclick = $('.prefs-x').onclick = close;
  ov.onpointerdown = e => { if (e.target === ov) close(); };
  check();
  input.focus(); input.select();
  return { close };
}

const freeName = base => { let n = base, i = 2; while (S.S.P.pages[n]) n = `${base}-${i++}`; return n; };

export const newPageDialog = () => pageDialog({ title: 'New Page', value: freeName('page'), ok: 'Create', layout: true }, (name, layout) => { S.newPage(name, layout); });
export const renamePageDialog = (name = S.S.page) => pageDialog({ title: `Rename "${name}"`, value: name, ok: 'Rename',
  note: 'Links to this page on every page are updated. Renaming clears the undo history.' }, to => (to === name ? true : S.renamePage(name, to)));
export const duplicatePageDialog = (name = S.S.page) => pageDialog({ title: `Duplicate "${name}"`, value: freeName(`${name}-copy`), ok: 'Duplicate' }, to => S.duplicatePage(name, to));
export function setHomePage(name = S.S.page) {
  if (name === 'index') return;
  const old = S.S.P.pages.index ? freeName('home') : null;
  if (!confirm(`Make "${name}" the home page (index)?${old ? ` The current home page becomes "${old}".` : ''} Links follow. This clears the undo history.`)) return;
  if (old) S.renamePage('index', old);
  S.renamePage(name, 'index');
}
export function deletePage(name = S.S.page) {
  const names = Object.keys(S.S.P.pages);
  if (names.length < 2) return S.log('Cannot delete the only page', 'warn');
  if (!confirm(`Delete page "${name}"? The file is removed on the next save.`)) return;
  delete S.S.P.pages[name];
  S.S.dirty.add(`pages/${name}.json`);
  S.setPage(name !== S.S.page ? S.S.page : names.includes('index') && name !== 'index' ? 'index' : names.find(n => n !== name));
  S.log(`Deleted page ${name}`);
}

// the page operations for the current page (toolbar page button, File ▸ Page)
export const pageActions = () => {
  const one = Object.keys(S.S.P.pages).length < 2, p = S.S.page;
  return [
    { label: 'New Page…', action: newPageDialog },
    { label: `Duplicate "${p}"…`, action: () => duplicatePageDialog() },
    { label: `Rename "${p}"…`, action: () => renamePageDialog() },
    { label: 'Set as Home Page', action: () => setHomePage(), disabled: p === 'index' },
    { label: `Delete "${p}"…`, action: () => deletePage(), disabled: one },
  ];
};
