// Syntax highlighting for the Generated Code panel and the code editor: one tokenizing pass per language over the raw
// text, every piece escaped exactly once. Classes c-* are styled in panels/code.css.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const tok = (cls, s) => (s ? (cls ? `<span class="c-${cls}">${esc(s)}</span>` : esc(s)) : '');

const HTML_RE = /(<!--[\s\S]*?-->)|(<\/?)([\w-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)(\s*\/?>)|([^<]+)|(<)/g;
const ATTR_RE = /(\s+)([^\s=>/]+)(?:(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+))?/g;
const markup = src => src.replace(HTML_RE, (m, com, open, name, attrs, close, text, lt) =>
  com ? tok('com', com)
  : name ? tok('pun', open) + tok('tag', name) + attrs.replace(ATTR_RE, (_, ws, a, eq, v) => esc(ws) + tok('att', a) + tok('pun', eq) + tok('str', v)) + tok('pun', close)
  : esc(text ?? lt));
// <script> / <style> bodies are highlighted as JS / CSS (components are mostly these)
const BLOCK_RE = /(<(script|style)\b[^>]*>)([\s\S]*?)(?=<\/\2\s*>|$)/gi;
export const highlightHTML = src => {
  let out = '', i = 0;
  for (const m of src.matchAll(BLOCK_RE)) {
    out += markup(src.slice(i, m.index) + m[1]) + (m[2].toLowerCase() === 'style' ? highlightCSS : highlightJS)(m[3]);
    i = m.index + m[0].length;
  }
  return out + markup(src.slice(i));
};

const CSS_RE = /(\/\*[\s\S]*?\*\/)|(@[\w-]+)([^{;]*)|([^{};@]+)(?=\{)|([\w-]+)(\s*:\s*)([^;{}]*)|([\s\S])/g;
const VAL_RE = /(#[\da-f]{3,8}\b)|("(?:[^"\\]|\\.)*"|'[^']*')|(-?(?:\d*\.)?\d+(?:%|[a-z]+)?)|([\w-]+(?=\())|([\w-]+|[\s\S])/gi;
const value = v => v.replace(VAL_RE, (m, hex, str, num, fn) => tok(hex || num ? 'num' : str ? 'str' : fn ? 'fn' : '', m));
// @media prelude: keyword + highlighted params (feature names, px values)
export const highlightCSS = src => src.replace(CSS_RE, (m, com, at, pre, sel, prop, colon, val, ch) =>
  com ? tok('com', com) : at ? tok('kw', at) + pre.replace(/([\w-]+)(\s*:)|[^()\s:]+|[\s\S]/g, (x, f, c) => (f ? tok('prop', f) + tok('pun', c) : value(x))) : sel ? tok('sel', sel) : ch ? tok(/[{};]/.test(ch) ? 'pun' : '', ch)
  : tok('prop', prop) + tok('pun', colon) + value(val));

// JS, TypeScript and JSON. Quotes end at the line break so an unclosed one only colours its own line.
// ponytail: no regex-literal detection; a quote inside /…/ can mis-colour the rest of that line
export const JS_KW = new Set(('abstract as async await break case catch class const continue debugger declare default delete do else enum export ' +
  'extends false finally for from function get if implements import in instanceof interface keyof let namespace new null of private ' +
  'protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while yield').split(' '));
const JS_RE = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^'\\\n]|\\.)*'?|"(?:[^"\\\n]|\\.)*"?|`(?:[^`\\]|\\[\s\S])*`?)|(\b(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?n?)\b)|([A-Za-z_$][\w$]*)(?=(\s*\()?)|([^\w$'"`/]+|[\s\S])/gi;
export const highlightJS = src => src.replace(JS_RE, (m, com, str, num, id, call) =>
  tok(com ? 'com' : str ? 'str' : num ? 'num' : id ? (JS_KW.has(id) ? 'kw' : call ? 'fn' : /^[A-Z]/.test(id) ? 'tag' : '') : /^[\s{}()[\];,.:]+$/.test(m) && /\S/.test(m) ? 'pun' : '', m));

// by file name; anything else (Markdown, text) is shown plain
export const highlight = (path, src) => (/\.(html?|svg|xml)$/i.test(path) ? highlightHTML : /\.css$/i.test(path) ? highlightCSS : /\.(m?[jt]s|json)$/i.test(path) ? highlightJS : esc)(src);
