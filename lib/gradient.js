// Gradient colour values: any colour prop may hold a CSS gradient ("linear-gradient(90deg, #f36 0%, $brand 100%)",
// radial-, conic-, repeating-…). Props whose schema has `gradient: true` paint it (as a background, or Text's clipped
// text); every other colour prop gets the gradient's first colour (lib/render.js propsOf).
export const isGradient = v => /^(repeating-)?(linear|radial|conic)-gradient\(/i.test(String(v ?? '').trim());

// top-level comma-separated arguments inside the outer parentheses
const args = v => {
  const s = String(v).trim(), out = [''];
  let d = 0;
  for (const ch of s.slice(s.indexOf('(') + 1, s.lastIndexOf(')'))) {
    if (ch === ',' && !d) { out.push(''); continue; }
    d += ch === '(' ? 1 : ch === ')' ? -1 : 0;
    out[out.length - 1] += ch;
  }
  return out.map(a => a.trim());
};
const SETUP = /^(to\b|from\b|at\b|in\b|circle|ellipse|closest-|farthest-|[-+.\d])/i; // direction / shape, not a stop
// -> { type: 'linear'|'radial'|'conic', repeating, setup: '90deg' (or ''), stops: [{ color, pos: '50%' (or '') }] } | null
export function parseGradient(v) {
  if (!isGradient(v)) return null;
  const m = /^\s*(repeating-)?(\w+)-gradient/i.exec(v), a = args(v), setup = SETUP.test(a[0]) ? a.shift() : '';
  const stops = a.filter(Boolean).map(x => { const c = /^[\w-]*\((?:[^()]|\([^()]*\))*\)|^\S+/.exec(x)[0]; return { color: c, pos: x.slice(c.length).trim() }; });
  return { type: m[2].toLowerCase(), repeating: !!m[1], setup, stops };
}
export const gradientCss = g => `${g.repeating ? 'repeating-' : ''}${g.type}-gradient(${[g.setup, ...g.stops.map(s => (s.pos ? `${s.color} ${s.pos}` : s.color))].filter(Boolean).join(', ')})`;
// a colour for places that can't paint a gradient (borders, shadows, SVG fills)
export const solid = v => (isGradient(v) ? parseGradient(v).stops[0]?.color ?? 'transparent' : v);
// background declarations for a colour or gradient
export const paint = v => (isGradient(v) ? { 'background-image': v, 'background-color': 'transparent' } : { 'background-image': 'none', 'background-color': v });
// declarations that fill text with a gradient (on the text's own element: text-fill-color is inherited)
export const textPaint = v => (isGradient(v) ? `background-image: ${v}; -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;` : '');
