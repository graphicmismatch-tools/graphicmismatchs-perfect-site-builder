// MonoBehaviour-style scripts (behaviours/<Name>.js) + UnityEvent dispatch. Browser only.
import { walk, getComponent } from './node.js';
import { componentDef, control } from './components.js';
import { onFrame } from './frame.js';

const fail = (name, what, e) => console.error(`[behaviour ${name}] ${what}:`, e);

export async function boot(GPSB) {
  const instances = [], meta = {};
  let done;
  const ready = new Promise(r => (done = r));

  GPSB.behaviour = (id, name) => instances.find(i => i.node.id === id && i.name === name)?.inst ?? null;

  // one event entry; target: '' (= source), node id, or path relative to the source node
  GPSB.invoke = (targetId, call, arg = '', sourceId, srcEl = null) => {
    const id = !targetId ? sourceId : GPSB.node(targetId) ? targetId : (GPSB.find(targetId, GPSB.node(sourceId)) ?? GPSB.find(targetId))?.id;
    if (!id) return console.warn(`[invoke] ${call}: no target "${targetId}"`);
    const els = GPSB.els(id), media = () => els.map(el => el.matches('video,audio') ? el : el.querySelector('video,audio')).filter(Boolean);
    const a = String(arg ?? '');
    if (call === 'setActive') return GPSB.setActive(id, a === 'toggle' ? 'toggle' : a !== 'false');
    if (call === 'navigate') return void (location.href = GPSB.ctx.href(a));
    if (call === 'scrollTo') return els[0]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // Prefab.Instantiate: a copy of the prefab (arg) in the target; Node.Destroy: removes the target
    if (call === 'instantiate') { try { return GPSB.instantiate(a, { parent: els.length > 1 ? srcEl?.closest(`[data-gpsb="${CSS.escape(id)}"]`) ?? els[0] : id }); } catch (e) { return console.error('[invoke] Prefab.Instantiate:', e.message); } }
    // after the event has finished (as Unity destroys at the end of the frame): handlers further up still see the object
    if (call === 'destroy') { const t = els.length > 1 && srcEl ? srcEl.closest(`[data-gpsb="${CSS.escape(id)}"]`) ?? id : id; return void setTimeout(() => GPSB.destroy(t)); }
    if (call.startsWith('Media.')) {
      for (const m of media()) {
        const play = call === 'Media.play' || (call === 'Media.toggle' && m.paused);
        if (play) m.play().catch(e => console.warn('[invoke] media:', e.message)); else m.pause();
      }
      return;
    }
    if (call.startsWith('Animator.')) {
      const c = GPSB.animator?.(id);
      if (!c) return console.warn(`[invoke] ${call}: no Animator on ${GPSB.node(id)?.name}`);
      const m = call.slice(9);
      return m === 'play' ? c.play(a || undefined) : c[m]?.();
    }
    const b = call.match(/^behaviour:([^.]+)\.(.+)$/);
    if (b) return ready.then(() => {
      const inst = GPSB.behaviour(id, b[1]);
      if (typeof inst?.[b[2]] !== 'function') return console.warn(`[invoke] ${call}: not found on ${GPSB.node(id)?.name}`);
      try { return inst[b[2]](a); } catch (e) { fail(b[1], b[2], e); }
    });
    // a component's own calls (def.methods): Form.submit, Modal.open, Carousel.next…
    const cm = call.match(/^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/), node = GPSB.node(id);
    const ci = cm ? (node?.components ?? []).findIndex(c => c.type === cm[1]) : -1, method = ci >= 0 && componentDef(cm[1], GPSB.ctx.customs)?.methods?.[cm[2]];
    if (method) { for (const el of els) try { method(el, a, GPSB, ci); } catch (e) { console.error(`[invoke] ${call}:`, e); } return; }
    console.warn(`[invoke] unknown call "${call}"`);
  };

  // load modules (failures are logged and skipped)
  const mods = {};
  await Promise.all((GPSB.data.behaviours ?? []).map(name =>
    import(new URL(`../behaviours/${encodeURIComponent(name)}.js`, import.meta.url))
      .then(m => { mods[name] = m; meta[name] = { props: m.props ?? m.default?.props ?? {} }; }, e => fail(name, 'load', e))));

  // behaviours, form state, component init and event props for the elements under `root` (the page at boot; rows a
  // Repeat adds later through GPSB.setItems)
  // self: root is new too (a spawned prefab), not a container whose own element is wired already
  const wire = (root, self = false) => {
    const els = id => GPSB.els(id).filter(el => (self || el !== root) && root.contains(el)), added = [];
    for (let i = instances.length; i--;) if (!instances[i].inst.el.isConnected) instances.splice(i, 1); // rows replaced
    for (const [node] of walk(GPSB.data.tree)) {
      for (const [ci, c] of (node.components ?? []).entries()) {
        if (!c.type.startsWith('behaviour:')) continue;
        const name = c.type.slice(10), mod = mods[name];
        if (!mod?.default) continue;
        for (const el of els(node.id)) {
          const n = GPSB.nodeFor(el), np = (n.components[ci].props ??= {}); // per-element data, shared with the animator
          for (const [k, s] of Object.entries(meta[name].props)) np[k] ??= structuredClone(s.default);
          let inst;
          try { inst = new mod.default(); } catch (e) { fail(name, 'constructor', e); continue; }
          const parent = GPSB.parent(node.id);
          Object.assign(inst, {
            el, node: n, GPSB, props: np,
            find: path => GPSB.find(path, n),
            apply: () => GPSB.applyNode(n, parent, el),
            animator: animatorOf(GPSB, node, el),
            setActive: on => { n.active = !!on; GPSB.applyNode(n, parent, el); },
          });
          inst._gpsbReady?.(); // engine Behaviour: typed prop fields (gpsb/engine.js)
          if (inst.onClick) el.addEventListener('click', e => { try { inst.onClick(e); } catch (err) { fail(name, 'onClick', err); } });
          added.push({ name, node: n, inst });
        }
      }
    }

    // event props (Button.onClick, Toggle.onValueChanged, custom component events) -> DOM event `on` (default click).
    // Form controls first write the edited value back into the element's node data (def.state), so events, behaviours
    // and later re-applies see it; an entry with an empty arg receives that value.
    for (const [node] of walk(GPSB.data.tree)) {
      for (const [ci, c] of (node.components ?? []).entries()) {
        if (c.type.startsWith('behaviour:')) continue;
        const def = componentDef(c.type, GPSB.ctx.customs, meta), st = def?.state;
        const own = (el, e) => e.target === el || e.target === control(el); // not a nested component's event
        const value = el => (st ? String(st.read(el, GPSB)) : '');
        if (st) for (const el of els(node.id)) for (const ev of st.events ?? ['input', 'change']) el.addEventListener(ev, e => {
          if (!own(el, e)) return;
          if (st.prop) (GPSB.nodeFor(el).components[ci].props ??= {})[st.prop] = st.read(el, GPSB);
          st.changed?.(el, GPSB);
        });
        if (def?.init) for (const el of els(node.id)) try { def.init({ el, GPSB, ci }); } catch (e) { console.error(`[${c.type}] init:`, e); }
        for (const [k, s] of Object.entries(def?.props ?? {})) {
          if (s.type !== 'event') continue;
          for (const el of els(node.id)) el.addEventListener(s.on ?? 'click', e => { // per-element props: {{item.*}} resolved
            if (s.on && !own(el, e)) return;
            for (const x of [GPSB.nodeFor(el).components[ci].props?.[k] ?? []].flat())
              if (x?.call) GPSB.invoke(x.target, x.call, st && !x.arg ? value(el) : x.arg, node.id, el);
          });
        }
      }
    }

    instances.push(...added);
    for (const { name, inst } of added) {
      try { const r = inst.start?.(); if (r?.catch) r.catch(e => fail(name, 'start', e)); } catch (e) { fail(name, 'start', e); }
    }
  };
  // per-frame hooks on the shared frame loop (gpsb/frame.js): update, then coroutines and tweens, then lateUpdate.
  // dt = Time.deltaTime (scaled by Time.timeScale, at most 0.1 s). Registered once some instance has the hook,
  // so instances added later (GPSB.setItems) tick too; ones whose element left the page stop.
  const ticking = new Set();
  const tick = () => {
    for (const [hook, order] of [['update', 0], ['lateUpdate', 30]]) {
      if (ticking.has(hook) || !instances.some(i => typeof i.inst[hook] === 'function')) continue;
      ticking.add(hook);
      onFrame(dt => {
        for (const i of instances) {
          if (i.dead || typeof i.inst[hook] !== 'function') continue;
          if (!i.inst.el.isConnected) { i.dead = true; continue; }
          try { i.inst[hook](dt); } catch (e) { i.dead = true; fail(i.name, `${hook} (disabled)`, e); }
        }
      }, order);
    }
  };
  wire(document);
  GPSB.wire = (root, self) => { wire(root, self); tick(); };
  // an object leaving the page (GPSB.destroy): its behaviours get onDestroy() and stop
  GPSB.unwire = root => {
    for (let i = instances.length; i--;) {
      const x = instances[i];
      if (root !== x.inst.el && !root.contains(x.inst.el)) continue;
      x.dead = true; instances.splice(i, 1);
      try { x.inst.onDestroy?.(); } catch (e) { fail(x.name, 'onDestroy', e); }
    }
  };
  // the page going away (leaving it; Stop in the editor's Play mode): every behaviour's onDestroy, as when Unity unloads a scene
  addEventListener('pagehide', e => { if (!e.persisted) GPSB.unwire(document.documentElement); });
  done();
  tick();
}

function animatorOf(GPSB, node, el) {
  if (!GPSB.animator) return null;
  for (let n = node; n; n = GPSB.parent(n.id)) if (getComponent(n, 'Animator')) return GPSB.animator(n.id, el) ?? null;
  return null;
}
