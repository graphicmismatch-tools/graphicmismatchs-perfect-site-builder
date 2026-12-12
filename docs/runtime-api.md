# Runtime API (`window.GPSB`)

Built pages load a small runtime, `gpsb/runtime.js`. It positions the page, applies breakpoints, starts
Animators and behaviours, and exposes `window.GPSB`. A page that is plain HTML and CSS gets no script at all: no
carousels, tabs, modals, sliders or events, no behaviours or live data, and nothing that changes at a breakpoint except
its styles. Navigation menus, accordions, checkboxes, fields and language links work without it, a Form alone
loads only `gpsb/forms.js` (a few KB) to send its fields, and a menu `gpsb/menu.js` (under 1 KB) to close on a link
click, Escape or a click elsewhere. Custom code with a `<script>` or a mention of `GPSB` keeps the runtime. If your own
scripts use `GPSB` some other way (a file in `public/`, a server that takes the site over), set `"runtime": "always"`
in `project.json` so every page loads it. Behaviours get it as `this.GPSB`, extension `init` hooks get it as
an argument, and any other script on the page can use `window.GPSB` once `gpsb:ready` has fired:

```js
addEventListener('gpsb:ready', () => {
  const title = GPSB.find('Hero/Title');
  title.components.find(c => c.type === 'Text').props.text = 'Hello from a script';
  GPSB.applyNode(title);
});
```

Put such a script in Project Settings ▸ Custom Code (end of body), Page Meta ▸ Head, or an HTML component.

For a Unity-style API on top of this one (wrappers that apply their own changes, `Vector2`, coroutines, tweens), see
the [engine API](engine-api.md), which includes [tweening](engine-api.md#tweening).

## How runtime changes work

The page keeps its node tree (the same data the editor saves, with defaults filled in) in memory. To change something
on the page:

1. **Change the node data** in place: `node.rect.pos`, `node.active`, `node.components[i].props.<field>`.
2. **Call `GPSB.applyNode(node)`** to update the element(s) from it.

`applyNode` recomputes the element's style, attributes and content (including breakpoint overrides) and only touches
what changed, so it's cheap enough to call every frame. It never changes the data itself.

Inside a Repeat, every copy shares one node id. `GPSB.nodeFor(el)` gives the data of one particular copy, so you can
change copies independently: `GPSB.applyNode(GPSB.nodeFor(el), undefined, el)`.

## Reference

### Finding things

| | |
|---|---|
| `GPSB.node(id)` | Node data by id. |
| `GPSB.parent(id)` | The parent's node data. |
| `GPSB.find(path, from?)` | Node by path of names (`'Header/Logo'`), from the root or from `from`. A bare name also matches anywhere in the tree. |
| `GPSB.el(id)` | The first element of a node. |
| `GPSB.els(id)` | All elements of a node (Repeat copies share an id). |
| `GPSB.nodeFor(el)` | The node data for one element (a per-copy clone inside a Repeat, with `{{item}}` filled in). |
| `GPSB.canvas` | The root element (class `gpsb-canvas`). |

Every element also has `data-gpsb="<node id>"` and a CSS class made from its object name, so
`document.querySelector('.hero-title')` works too. When several objects on a page share a name, they all keep that
class and each also gets one with its id (`class="card card-k3x9fa"`; the generated CSS uses the second), so
`.card` finds all of them and adding or moving objects never takes a class away from another; renaming an object
changes its own.

For hooks that code outside the builder relies on (your own CSS or scripts, or a server that takes the site over
later), set them yourself: **Element ▸ Id** gives an HTML id and **Style ▸ Class Name** adds classes. The builder never
changes either one, and `data-gpsb` ids never change.

### Changing things

| | |
|---|---|
| `GPSB.applyNode(node, parent?, els?)` | Re-applies node data to its elements (default: all of them). |
| `GPSB.setActive(id, on)` | Shows or hides a node. `on` is `true`, `false` or `'toggle'`. |
| `GPSB.preload(url)` | Loads and decodes an image ahead of time, so swapping to it never flashes. |
| `GPSB.setItems(id, items)` | Replaces a Repeat's rows with these items (after its Sort By, Group By and Limit). Rows render as the build renders them; their events, widgets and behaviours are set up, and `gpsb:items` (`detail: { id, items }`) fires on the Repeat. Not for a Repeat inside another Repeat. Repeat ▸ URL calls it with the data it loads. |
| `GPSB.wire(el)` | Sets up events, widgets and behaviours for elements you added under `el` yourself. |

### Spawning prefabs

Copies of a prefab, made and removed while the page runs (Unity's Instantiate and Destroy): a toast, a new card, a
cart row, another set of form fields. For lists that come from data, use a Repeat and `GPSB.setItems` instead.

| | |
|---|---|
| `GPSB.instantiate(prefab, options?)` | Puts a copy of the prefab into the page and returns its id. Options: `parent` (node id, path, element or WebObject; default the canvas), `index` (position among the parent's children; default last), `data` (fills the prefab's `{{item.*}}` bindings; a binding the data lacks shows nothing), `overrides` (instance override keys, as the Inspector writes them: `{ '\|Image.color': '#f00' }`), `id` (your own id, an error if taken; default `card-1`, `card-2`… after the prefab's name). The copy's objects are `<id>-<id in the prefab>`, so its events, Form messages and toggle groups point at its own objects. Its behaviours start at once, and `gpsb:instantiate` (`detail: { id, prefab }`) fires on its element. |
| `GPSB.destroy(target, { delay }?)` | Removes an object (id, path, element or WebObject) and everything in it, now or after `delay` seconds. Its behaviours get `onDestroy()`, then `gpsb:destroy` fires on its element. Built objects can be removed too. An element inside a Repeat row removes that row's copy only. |

The no-code way is two event calls: **Prefab.Instantiate** (target: the parent; argument: the prefab) and
**Node.Destroy** (target: the object). Spawned copies are never saved: a reload shows the built page, and Stop in Play
mode clears them.

A page carries the prefabs it can spawn: those its Prefab.Instantiate events name, those picked in a script's `prefab`
field (`prop.prefab()`), and the ones in `"spawnable"` in `project.json`, for prefabs that only your code names:
`"spawnable": ["Toast"]` (in the editor: select the prefab in the Project window and tick **Can be spawned from
scripts** in the Inspector). Instantiating a prefab the page doesn't carry throws an error that says so. Spawning needs
the runtime: any event or script brings it, and so does a non-empty `"spawnable"` list (on every page, since code
the build can't see may spawn them), so without one, pages with nothing interactive stay script-free.

Your own `id` must start with a letter, then only letters, digits, `-` and `_` (so `GPSB.find` paths and CSS
selectors work with it); an id that is taken or doesn't fit throws. `GPSB.destroy` returns `true`, or `false` with a
console warning when there is no such object.

Inside a parent that is repeated (a Repeat row), pass the row's element as `parent`. A Repeat itself can't take
spawned children: its children are its rows. Animators inside a spawned copy don't play yet.

### Events, behaviours, animation

| | |
|---|---|
| `GPSB.invoke(target, call, arg?, sourceId?)` | Runs one event call, exactly as an event list entry would: `GPSB.invoke('menu', 'setActive', 'toggle')`, `GPSB.invoke('hero', 'Animator.play', 'Intro')`, `GPSB.invoke('logo', 'behaviour:Spin.reverse')`. `target` is a node id or path. |
| `GPSB.behaviour(id, Name)` | The instance of behaviour `Name` on node `id`, to call its methods directly. |
| `GPSB.animator(id, el?)` | The Animator controller of a node: `play(clip?)`, `stop()`, `pause()`, `resume()`, `seek(t)`, and `playing`, `time`, `clip`, `speed`. |

### Data and assets

| | |
|---|---|
| `GPSB.assets.url(path)` | The published URL of an asset (`'img/logo.svg'` → `'assets/img/logo.svg?v=…'`). Always use this rather than building asset URLs yourself. |
| `GPSB.assets.json(path)` | Fetches and parses a JSON asset. |
| `GPSB.assets.text(path)` | Fetches a text asset. |
| `GPSB.ctx.href(h)` | The URL for a page name, link or `#anchor`, as Links use. |
| `GPSB.data` | The page data (`tree`, `clips`, `pages`, …). |

### Page state

| | |
|---|---|
| `GPSB.breakpoints()` | Names of the breakpoints active at the current window width. |
| `GPSB.effective(node)` | The node with the active breakpoint overrides applied. |
| `GPSB.scale` | The Canvas Scaler's current scale (1 in constant mode). |
| `GPSB.editor` | `true` inside the editor's edit-mode preview, where scripts don't run. |

## Node data

```json
{ "id": "a1b2c3", "name": "Hero Title", "active": true,
  "rect": { "anchorMin": [0.5, 0], "anchorMax": [0.5, 0], "pivot": [0.5, 0],
            "pos": [0, 120], "size": [600, 80], "rotation": 0, "scale": [1, 1], "zIndex": 0 },
  "components": [ { "type": "Text", "props": { "text": "Hi", "size": 48 } } ],
  "children": [] }
```

Component types are built-in names (`Text`), `component:<Name>` for custom components, `behaviour:<Name>` for
behaviours, and the file name for extensions. The full format is in [CONTRACT.md](../CONTRACT.md#node).

## Property paths

Animation tracks, breakpoint overrides and `setProp` in `lib/node.js` address fields with property paths:
`rect.pos.x`, `rect.size`, `active`, `Text.text`, `Image.color`, `component:Card.title`, `behaviour:Spin.speed`,
`Countdown.until`. `<Type>[n].<field>` picks the n-th component of a type (0-based), for nodes with several.
