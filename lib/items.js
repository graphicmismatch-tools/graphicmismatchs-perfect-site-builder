// List helpers the page runtime needs too (Repeat sorting and grouping, the | slug filter): kept apart from
// content.js (collections, schemas, front matter, RSS), which only the build and the editor load.
export const at = (o, p) => String(p ?? '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean).reduce((v, k) => v?.[k], o);
// URL-safe name for a value ("Café Life" -> cafe-life): group (tag) page slugs and the `| slug` binding filter
export const slugify = s => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';

// sort by fields: "date", "-date" (descending), "category,-date"; numbers, dates and text compare naturally
export function sortItems(items, spec) {
  const keys = String(spec ?? '').split(',').map(s => s.trim()).filter(Boolean).map(s => (s[0] === '-' ? [s.slice(1), -1] : [s.replace(/^\+/, ''), 1]));
  if (!keys.length) return items;
  const empty = v => v == null || v === '';
  const cmp = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }));
  return [...items].sort((x, y) => {
    for (const [k, d] of keys) {
      const a = at(x, k), b = at(y, k);
      if (empty(a) || empty(b)) { if (empty(a) !== empty(b)) return empty(a) ? 1 : -1; continue; } // empty values last either way
      const r = cmp(a, b);
      if (r) return r * d;
    }
    return 0;
  });
}
// group items by a field (an array field puts an item in each of its groups):
// [{ name, slug, count, items }] in alphabetical order. Tag pages and tag clouds.
export function groupItems(items, field) {
  const groups = new Map();
  for (const it of items) {
    for (const v of [at(it, field)].flat()) {
      if (v == null || v === '') continue;
      const name = String(v), key = slugify(name);
      if (!groups.has(key)) groups.set(key, { name, slug: key, count: 0, items: [] });
      const g = groups.get(key); g.count++; g.items.push(it);
    }
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}
