// Form sending: validation, honeypot, form services, messages. Shared by the runtime's Form component
// (components.js) and, on a page that has no runtime, loaded on its own: forms carrying their settings in
// data-gpsb-form (written by the build) are wired up when this module runs. No imports, so a page with a
// newsletter form loads this file only.

// honeypot field names the form services look for (url / mailto: checked here only)
export const HONEYPOT = { url: '_hp', mailto: '_hp', formspree: '_gotcha', basin: '_gotcha', getform: '_gotcha', netlify: 'bot-field' };
export const SERVICE = { formspree: 'https://formspree.io/f/', basin: 'https://usebasin.com/f/', getform: 'https://getform.io/f/' };
// a form service (or mailto) chosen but its id left empty: nowhere to send (the templates start like this)
export const unconnected = p => (SERVICE[p.provider] ? !formIdOf(p) : p.provider === 'mailto' && !String(p.formId ?? '').trim()); // the service's base alone (https://formspree.io/f/) has no id either
// the service's form id; a pasted address of the service's own form (https://formspree.io/f/xyzabcd, with or
// without https:// or www.) gives the part after its base
export function formIdOf(p) {
  const v = String(p.formId ?? '').trim(), base = SERVICE[p.provider];
  if (!base) return v;
  const m = new RegExp(`^(?:https?://)?(?:www\\.)?${base.replace(/^https:\/\//, '').replace(/\/$/, '').replace(/[.]/g, '\\.')}(?:/([^/?#]*))?/?(?:[?#].*)?$`, 'i').exec(v);
  return m ? m[1] ?? '' : v;
}
// -> the service's address for the form, or null (not a service, or no id)
export const serviceUrl = p => (SERVICE[p.provider] && formIdOf(p) ? SERVICE[p.provider] + encodeURIComponent(formIdOf(p)) : null);
export const NOT_SET_UP = "This form isn't set up yet, so nothing was sent.";
export const formPairs = data => Object.entries(data).flatMap(([k, v]) => [v].flat().map(x => [k, x]));
const formBody = data => { const fd = new FormData(); for (const [k, v] of formPairs(data)) fd.append(k, v); return fd; };
// -> [url, fetch init] for a provider
export function formRequest(p, data) {
  const json = { accept: 'application/json' };
  if (SERVICE[p.provider]) return [serviceUrl(p), { method: 'POST', body: formBody(data), headers: json }];
  if (p.provider === 'netlify') return [location.pathname, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams([['form-name', p.formId || 'contact'], ...formPairs(data).filter(([, v]) => typeof v === 'string')]) }];
  const u = new URL(p.action, location.href);
  if (p.method === 'get') { for (const [k, v] of formPairs(data)) if (typeof v === 'string') u.searchParams.append(k, v); return [u.href, { method: 'GET', headers: json }]; }
  return [u.href, { method: 'POST', body: formBody(data), headers: json }];
}
// the field controls of a form (not the honeypot, hidden inputs or captcha internals)
export const fieldsOf = form => [...form.querySelectorAll('input, select, textarea')].filter(c => !c.classList.contains('gpsb-hp') && c.type !== 'hidden' && !c.disabled);
export const hostOf = c => c.closest('[data-gpsb]');
export function clearInvalid(c) {
  if (!c?.matches?.('[aria-invalid="true"]')) return;
  c.setCustomValidity?.('');
  c.removeAttribute('aria-invalid');
  hostOf(c)?.classList.remove('gpsb-invalid');
}
// Constraint validation with each field's own message (messageOf(control)); invalid fields get aria-invalid and
// the class gpsb-invalid. -> [{ name, message, element }]
export function checkFields(form, messageOf) {
  const bad = [];
  for (const c of fieldsOf(form)) {
    const host = hostOf(c), msg = messageOf(c);
    c.setCustomValidity('');
    if (!c.checkValidity() && msg) c.setCustomValidity(msg);
    if (c.checkValidity()) { c.removeAttribute('aria-invalid'); host?.classList.remove('gpsb-invalid'); continue; }
    c.setAttribute('aria-invalid', 'true'); host?.classList.add('gpsb-invalid');
    bad.push({ name: c.name, message: c.validationMessage, element: c });
  }
  for (const w of form.querySelectorAll('.cf-turnstile, .h-captcha')) {
    const r = form.querySelector('[name="cf-turnstile-response"], [name="h-captcha-response"]');
    if (!r?.value) bad.push({ name: 'captcha', message: 'Please confirm that you are not a robot.', element: w });
  }
  return bad;
}
export const fire = (el, type, detail, cancelable = false) => el.dispatchEvent(new CustomEvent('gpsb:' + type, { detail, cancelable, bubbles: true }));

// The Form's submit: validate -> gpsb:submit (cancelable; detail.handle(fn) sends with your code) -> send -> gpsb:success
// or gpsb:error. The form element carries data-state (sending / success / error / invalid) for styling, and the
// Message Text shows the matching message. p: the Form's props; h: { check() -> bad fields, show(state, text),
// reset(), title() }
export async function sendForm(e, el, p, h) {
  if (p.send === 'page' && p.provider === 'url' && p.action) { // the browser posts and loads the response
    if (p.validate && h.check().length) { e.preventDefault(); el.reportValidity(); }
    return;
  }
  e.preventDefault();
  if (el.dataset.state === 'sending') return;
  const state = (s, text) => { el.dataset.state = s; h.show(s, text); };
  // never send visitors' details to a service account that isn't there (formspree.io/f/ with no id)
  if (unconnected(p)) { state('error', NOT_SET_UP); fire(el, 'error', { data: {}, error: 'not set up: Form Id is empty', status: 0, response: null, form: el }); return; }
  if (p.validate) {
    const bad = h.check();
    if (bad.length) { state('invalid', p.invalidMessage); fire(el, 'invalid', { fields: bad, form: el }); el.reportValidity(); return; }
  }
  const hp = el.querySelector(':scope > .gpsb-hp'), data = {};
  for (const [k, v] of new FormData(el)) if (k !== hp?.name) data[k] = k in data ? [data[k], v].flat() : v;
  if (hp?.value) { state('success', p.successMessage); return; } // a bot: pretend it worked, send nothing
  let handler = null;
  const detail = { data, form: el, provider: p.provider, handle: fn => { handler = fn; } };
  if (!fire(el, 'submit', detail, true)) return; // a listener called preventDefault(): it does everything itself
  if (!handler && p.provider === 'url' && !p.action) return; // nowhere to send: On Submit / gpsb:submit only
  const buttons = [...el.querySelectorAll('button[type="submit"]:not([disabled])')];
  buttons.forEach(b => (b.disabled = true));
  el.setAttribute('aria-busy', 'true');
  state('sending', p.sendingMessage);
  try {
    let response = null, status = 0;
    if (handler) response = await handler(detail.data);
    else if (p.provider === 'mailto') {
      const body = formPairs(detail.data).filter(([, v]) => typeof v === 'string').map(([k, v]) => `${k}: ${v}`).join('\n');
      location.href = `mailto:${p.formId}?subject=${encodeURIComponent(h.title())}&body=${encodeURIComponent(body)}`;
    } else {
      const [url, init] = formRequest(p, detail.data);
      const r = await fetch(url, init), text = await r.text();
      status = r.status;
      try { response = JSON.parse(text); } catch { response = text; }
      if (!r.ok) throw Object.assign(new Error((Array.isArray(response?.errors) && response.errors.map(x => x.message ?? x).join(', ')) || response?.error || `HTTP ${r.status}`), { status, response });
    }
    state('success', p.successMessage);
    if (p.resetOnSuccess) h.reset();
    fire(el, 'success', { data: detail.data, response, status, form: el });
  } catch (err) {
    state('error', p.errorMessage);
    fire(el, 'error', { data: detail.data, error: err?.message ?? String(err), status: err?.status ?? 0, response: err?.response ?? null, form: el });
  } finally {
    buttons.forEach(b => (b.disabled = false));
    el.removeAttribute('aria-busy');
  }
}

// the props a page without the runtime needs, as the build writes them into data-gpsb-form
export const STATIC_PROPS = ['provider', 'action', 'method', 'formId', 'send', 'validate', 'message', 'sendingMessage', 'successMessage', 'errorMessage', 'invalidMessage', 'resetOnSuccess'];
// the message Text's element: the closest node with that id, looking outwards from the form
const near = (el, id) => { for (let a = el; a; a = a.parentElement) { const f = a.querySelector(`[data-gpsb="${CSS.escape(id)}"]`); if (f) return f; } return null; };
export function wireStatic(el) {
  if (el.gpsbForm) return;
  let p;
  try { p = JSON.parse(el.dataset.gpsbForm); } catch { return; }
  el.gpsbForm = true;
  el.noValidate = true;
  const h = {
    check: () => checkFields(el, c => c.dataset.error),
    show(s, text) {
      const m = p.message && near(el, p.message), t = m?.querySelector(':scope > .gpsb-text');
      if (!t || text == null) return;
      m.setAttribute('role', s === 'error' || s === 'invalid' ? 'alert' : 'status');
      t.textContent = text;
    },
    reset: () => el.reset(),
    title: () => document.title,
  };
  el.addEventListener('submit', e => sendForm(e, el, p, h));
  el.addEventListener('input', e => clearInvalid(e.target));
  el.addEventListener('change', e => clearInvalid(e.target));
}
if (typeof document !== 'undefined') for (const f of document.querySelectorAll('form[data-gpsb-form]')) wireStatic(f);
