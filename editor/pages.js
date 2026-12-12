// Pages: new, duplicate, rename (links follow), set as home, delete. A small dialog instead of prompt(), and the menu
// both the toolbar's page button and File ▸ Page show.
import * as S from './state.js';

// the prefabs a new flowing page starts with, if the project has them
const shared = () => { const p = S.PAGE_PREFABS.filter(n => S.S.P.prefabs?.[n]); return p.length ? ` Starts with your ${p.join(' and ')} prefab${p.length > 1 ? 's' : ''}.` : ''; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// A modal asking for a page name (and, for a new page, its layout). onOk(name, layout, { redirect }) returns false to
// stay open. redirect: offer to keep the old address working. validate(v) -> error text (default: a new page name);
// help: the line under the field.
function pageDialog({ title, value, ok, layout = false, note = '', redirect = false, validate, help, label = 'Name' }, onOk) {
  const ov = document.createElement('div');
  ov.className = 'prefs-overlay';
  ov.innerHTML = `
    <div class="prefs-win pg-win" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header><b>${esc(title)}</b><button class="prefs-x" title="Close (Esc)">✕</button></header>
      <section class="prefs-body">
        <label class="pg-row"><span>${esc(label)}</span><input class="prefs-in pg-name" spellcheck="false" value="${esc(value)}"></label>
        <p class="prefs-note pg-help">${help ?? 'Letters, digits, - and _. Use / for folders: <code>blog/post</code> is published as <code>blog/post.html</code>. <code>index</code> is the home page.'}</p>
        ${layout ? `<div class="pg-row"><span>Layout</span><div class="pg-layouts">
          <label><input type="radio" name="pg-l" value="flow" checked> <b>Flowing</b><small>Sections stack down the page, which grows with its content. Best for most pages, and works on phones.${shared()}</small></label>
          <label><input type="radio" name="pg-l" value="blank"> <b>Free</b><small>Place objects anywhere on a fixed-size board, like a slide or a poster.</small></label>
        </div></div>` : ''}
        ${note ? `<p class="prefs-note">${note}</p>` : ''}
        ${redirect ? `<label class="pg-redir"><input type="checkbox" class="pg-r" checked> Keep the old address working <small>(the build writes a page there that forwards visitors and search engines to the new one)</small></label>` : ''}
        <p class="pg-err"></p>
        <div class="pg-foot"><button class="btn pg-cancel">Cancel</button><button class="btn primary pg-ok">${esc(ok)}</button></div>
      </section>
    </div>`;
  document.body.append(ov);
  const $ = s => ov.querySelector(s), input = $('.pg-name'), err = $('.pg-err');
  const check = () => {
    const v = input.value.trim();
    const msg = !v ? 'Enter a name.' : validate ? validate(v) : !S.validPageName(v) ? 'Only letters, digits, - and _ (and / between folder names).'
      : v !== value && S.S.P.pages[v] ? `There is already a page called ${v}.` : '';
    err.textContent = msg;
    $('.pg-ok').disabled = !!msg;
    return !msg;
  };
  const close = () => { removeEventListener('keydown', onKey, true); ov.remove(); };
  const submit = () => { if (check() && onOk(input.value.trim(), ov.querySelector('[name=pg-l]:checked')?.value, { redirect: !!ov.querySelector('.pg-r')?.checked }) !== false) close(); };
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

// dir: a folder for it ('blog/'), from the Project window's Pages folder
export const newPageDialog = dir => pageDialog({ title: 'New Page', value: freeName((typeof dir === 'string' ? dir : '') + 'page'), ok: 'Create', layout: true }, (name, layout) => { S.newPage(name, layout); });
export const renamePageDialog = (name = S.S.page) => { const n = S.retargetPageLinks(name, '', { dry: true }).length; return pageDialog({ title: `Rename "${name}"`, value: name, ok: 'Rename', redirect: name !== 'index' && name !== '404',
  note: `${n ? `The ${n} link${n > 1 ? 's' : ''} to this page ${n > 1 ? 'are' : 'is'} updated` : 'No links point to this page'}. Renaming clears the undo history.` }, (to, _, o) => (to === name ? true : S.renamePage(name, to, o))); };
// A collection item's new slug (its address page/<slug>): links follow, and the old address can forward to the new one.
// onOk(slug, { redirect }) applies it. used: slugs already taken.
// published: false for a draft or scheduled item, which has no address yet to keep working (no redirect is offered)
export function itemSlugDialog({ page, from, to, used, title, published = true }, onOk) {
  const n = page ? S.retargetPageLinks(`${page}/${from}`, '', { dry: true }).length : 0;
  return pageDialog({ title: `Change the address of "${title}"`, value: to, ok: 'Change', label: 'Slug', redirect: !!page && published,
    help: page ? (published ? `The item is published at <code>${esc(page)}/&lt;slug&gt;</code>, now <code>${esc(page)}/${esc(from)}</code>.` : `Its address will be <code>${esc(page)}/&lt;slug&gt;</code>; now <code>${esc(page)}/${esc(from)}</code>.`) : 'Lower-case letters, digits and -.',
    validate: v => (v !== S.slugify(v) ? `Use lower-case letters, digits and - (${S.slugify(v)})` : v !== from && used.has(v) ? `Another item has the slug ${v}.` : ''),
    note: page ? `${n ? `The ${n} link${n > 1 ? 's' : ''} to it ${n > 1 ? 'are' : 'is'} updated.` : 'No links point to it.'}${published ? '' : ' It is not on the published site yet, so its old address needs no redirect.'}` : '' }, (v, _, o) => (v === from ? true : onOk(v, o)));
}
export const duplicatePageDialog = (name = S.S.page) => pageDialog({ title: `Duplicate "${name}"`, value: freeName(`${name}-copy`), ok: 'Duplicate' }, to => S.duplicatePage(name, to));
export function setHomePage(name = S.S.page) {
  if (name === 'index') return;
  const old = S.S.P.pages.index ? freeName('home') : null;
  if (!confirm(`Make "${name}" the home page (index)?${old ? ` The current home page becomes "${old}".` : ''} Links follow. This clears the undo history.`)) return;
  if (old) S.renamePage('index', old);
  S.renamePage(name, 'index');
}
// Delete: the links to the page (on every page and prefab) are listed, and can be pointed at another page instead
export function deletePage(name = S.S.page) {
  const names = Object.keys(S.S.P.pages);
  if (names.length < 2) return S.log('Cannot delete the only page', 'warn');
  const links = S.retargetPageLinks(name, '', { dry: true }).filter(l => l.page !== name), others = names.filter(n => n !== name).sort((a, b) => (b === 'index') - (a === 'index') || a.localeCompare(b));
  const ov = document.createElement('div');
  ov.className = 'prefs-overlay';
  ov.innerHTML = `
    <div class="prefs-win pg-win" role="dialog" aria-modal="true" aria-label="Delete page">
      <header><b>Delete "${esc(name)}"</b><button class="prefs-x" title="Close (Esc)">✕</button></header>
      <section class="prefs-body">
        <p class="prefs-note">The file <code>pages/${esc(name)}.json</code> is removed when you save.</p>
        ${links.length ? `<p><b>${links.length} link${links.length > 1 ? 's' : ''}</b> point${links.length > 1 ? '' : 's'} to this page:</p>
        <ul class="pg-links">${links.slice(0, 12).map(l => `<li>${esc(l.page)} › ${esc(l.name)} <code>${esc(l.href)}</code></li>`).join('')}${links.length > 12 ? `<li>and ${links.length - 12} more</li>` : ''}</ul>
        <div class="pg-layouts">
          <label><input type="radio" name="pg-d" value="move" checked> <span><b>Point them to</b> <select class="prefs-in pg-to">${others.map(n => `<option>${esc(n)}</option>`).join('')}</select></span></label>
          <label><input type="radio" name="pg-d" value="keep"> <b>Leave them</b><small>They stay broken: Window ▸ Audit lists them.</small></label>
        </div>` : '<p class="prefs-note">No links point to it.</p>'}
        <div class="pg-foot"><button class="btn pg-cancel">Cancel</button><button class="btn primary pg-ok">Delete</button></div>
      </section>
    </div>`;
  document.body.append(ov);
  const $ = s => ov.querySelector(s);
  const close = () => { removeEventListener('keydown', onKey, true); ov.remove(); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } e.stopPropagation(); };
  addEventListener('keydown', onKey, true);
  $('.pg-cancel').onclick = $('.prefs-x').onclick = close;
  ov.onpointerdown = e => { if (e.target === ov) close(); };
  $('.pg-ok').onclick = () => {
    const to = links.length && ov.querySelector('[name=pg-d]:checked').value === 'move' ? $('.pg-to').value : null;
    close();
    delete S.S.P.pages[name];
    S.S.dirty.add(`pages/${name}.json`);
    const moved = to ? S.retargetPageLinks(name, to, { whole: true }) : 0;
    S.setPage(name !== S.S.page ? S.S.page : names.includes('index') && name !== 'index' ? 'index' : others[0]);
    S.log(`Deleted page ${name}${moved ? `; ${moved} link(s) now go to ${to}` : links.length ? `; ${links.length} link(s) to it are broken (Window › Audit)` : ''}. Save to write the files.`, links.length && !to ? 'warn' : 'info');
  };
  $('.pg-ok').focus();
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
