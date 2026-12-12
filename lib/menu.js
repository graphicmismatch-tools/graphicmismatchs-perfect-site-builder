// NavigationMenu's ☰ menu conveniences: a link click, Escape (focus back on ☰) or a click elsewhere closes it.
// The menu opens and closes without any script (<details>); the runtime's NavigationMenu calls wireMenu, and a page
// without the runtime loads this module alone. No imports.
export function wireMenu(el) {
  const d = el.querySelector(':scope > .gpsb-menu');
  if (!d || d.gpsbMenu) return;
  d.gpsbMenu = true;
  // data-open mirrors the state for site CSS written against it
  d.addEventListener('toggle', () => el.toggleAttribute('data-open', d.open));
  el.addEventListener('click', e => { if (e.target.closest('a')) d.open = false; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && d.open) { d.open = false; d.querySelector('summary')?.focus(); } });
  document.addEventListener('pointerdown', e => { if (!el.contains(e.target)) d.open = false; });
}
if (typeof document !== 'undefined' && !document.getElementById('gpsb-data')) for (const n of document.querySelectorAll('nav')) wireMenu(n);
