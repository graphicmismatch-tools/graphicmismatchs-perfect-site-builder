# The editor

The editor runs in your browser at `http://127.0.0.1:4000/editor/` once a project is open. Its default layout copies
Unity's: the toolbar at the top, the Hierarchy on the left, the Scene in the middle, the Inspector on the right, and the
Project, Console, Animation and Generated Code tabs along the bottom.

## Objects and components

A page is a tree of **WebObjects** (Unity's GameObjects). Each one has:
- a name, and an active checkbox (inactive objects aren't shown),
- a **RectTransform** that positions it (see [Layout](layout.md)),
- any number of **components** that give it a look and a job: Image, Text, Button, a layout group, an Animator, a
  behaviour script and so on.

The root of every page is the `Canvas` object. It holds page-wide settings: title, description, background colour,
page height and default font.

Each object becomes one HTML element. Its children become child elements, and sibling order is drawing order: lower in
the Hierarchy draws on top.

## Panels

### Toolbar

- **Menus:**
  - **File:** Page ▸ New, Rename, Duplicate, Set as Home, Delete (see [Pages](#pages)); save, build, Project Settings, Project Hub, recent projects.
  - **Edit:** undo, redo, undo history, select all, find & replace, cut, copy, paste (paste as child), rename,
    duplicate, delete, frame selected,
    breakpoints, play/pause/step, Preferences.
  - **Object** (add objects): Section from Library…, the basics (Text, Text Block, Image, Button, Link, Panel), then submenus:
    Layout, Media, Forms, Data, Shapes, Widgets, and your custom components; Align / Distribute; prefabs. A new object
    goes into the selected object, but a Text, Image, Button and other objects that hold no children get it as the next
    sibling instead (Create Empty Child always nests). In a free-placed parent each new object is offset from the last so
    they don't pile up at one spot. With nothing selected, on a page of stacked sections, it goes into the section
    you're looking at (never the header or footer; else the last section before the footer), and the Scene brings it
    into view and flashes it. In a section placed by hand (a hero), it goes under the last line of the section's text
    column (the layout group in it with the most texts and images) instead of at a fixed spot. A new Button or Link
    joins the row of buttons already there. New objects use the theme: Text and Text Block the `body` text style and `$text`, a
    Button `$primary` with an `$onPrimary` label, a Panel `$surface`; next to an object made the same way, a new one
    copies its colours, text style, font, size and corners. Adding a Button component to an empty object gives it a
    label.
  - **Component:** add a component to the selected object.
  - **Window:** the [Package Manager](packages.md) (npm packages), reopen closed panels, switch or save layouts.
- **Tools:** View (Q), Move (W), Rotate (E), Scale (R), Rect (T).
- **Play** runs the page with its scripts and animations. **Page switcher.** **Build Site.**

### Pages

The page switcher in the toolbar (and File ▸ Page, and the Hierarchy's page menu) has:
- **New Page…:** a name and a layout. *Flowing* (the default) stacks sections down the page, which grows with its
  content; *Free* is a fixed-size board you place objects on by hand. Use `/` for folders: `blog/hello` is published
  as `blog/hello.html`. Names use letters, digits, `-` and `_`.
- **Rename…:** links to the page (Button and Link targets, navigation menus, Markdown links, links in text) follow it.
- **Duplicate…**, **Set as Home** (it becomes `index`; the old home page is renamed and its links follow).
- **Delete…:** lists the links that point to the page and offers to point them at another page instead (or leave them:
  the Audit then lists them as broken).

The **Pages** folder of the Project window lists the same pages, with folders for names like `blog/hello`. The home
page comes first, the open page has a dot, and a collection page shows how many pages it makes (`post (12)`). Double-click one to open it. Right-click it to rename, duplicate, set it
as home or delete it. Drag it onto a folder to move it there; links to it follow. Selecting one shows its title,
description, address and how many links point to it in the Inspector.

### Hierarchy

The page tree. Click to select, Ctrl/Shift-click to select several, drag to reparent or reorder, F2 to rename.
Right-click to create objects, copy, paste (also as a child), rename, duplicate, delete, select children or set an
object inactive, or make a prefab. Prefab instances are shown in blue; an instance that differs from its prefab has a
blue bar on its row, and so does each object in it that you changed.

### Scene / Web

The real page, rendered live as it will be built.
- Drag objects to move them, or use the handles of the current tool. The Rect tool (T) resizes from edges and corners.
- A click on a button's label or icon selects the **whole button** (the outermost Button or Link around it), so a drag
  moves the button. Click again to get to the part under the pointer, or double-click its label to type. The Inspector
  of a part says *Part of button X* with a **Select** to go back to the button.
- An object a **layout group** places (most of a template's content) can't be moved freely: dragging it reorders it.
  A line shows where it will go; drop it on another layout group to move it there. Its corners still resize it.
- Text that doesn't fit its box gets a **dashed red outline** (Scene view only). Make the box bigger, or give it a
  Content Size Fitter so it grows with its text, as new Text objects have.
- The **anchor gizmo** (four small triangles) shows where the selected object is anchored. Drag it to re-anchor.
- **Snapping:** turn on Snap in the Scene toolbar, or hold Ctrl while dragging, to snap to the grid increment.
- **Smart guides** snap moved objects to their neighbours' edges and centres. Hold Alt to ignore them.
- The **resolution** dropdown previews the page at desktop, tablet and phone sizes, or a custom size. A project opens
  at 1440×900 (1280×720 on a smaller screen), zoomed so the page's width fills the view (zoom › Fit Width); after
  that, each project reopens at the zoom and position you left it, per resolution and per breakpoint. Fit and Fit
  Width never zoom past 100%: a phone or tablet page narrower than the view is shown at its real size.
- A long page opens in the Hierarchy with its sections folded; selecting an object unfolds the way to it.
- The **breakpoint** buttons choose which breakpoint your edits apply to (see [Layout](layout.md#responsive-breakpoints)).
- Scroll to zoom. Pan by dragging with the View tool (Q), the middle mouse button, or Space held down. F frames the
  selection.
- **Double-click a text** (a Text, or a button's label) to type into it right there. A small toolbar offers bold,
  italic, underline, a link (Ctrl+K) and clear formatting. Enter starts a new line; Escape, Ctrl+Enter or a click
  elsewhere finishes. The change is one undo step and, like any other edit, becomes an override when you're editing a
  breakpoint or a prefab instance. Texts filled from data (`{{…}}`) are edited in the Inspector or the Content window.

**Build Site** saves and builds; the status bar then offers **Open site** (the built site, served by the editor) and
**Show folder** (the build folder in your file manager).

**Play** switches to the Web view: scripts run, animations play, buttons work, links between pages work. What the page
does while it runs (scripts changing things, spawned objects) is never saved. Edits you make yourself while playing
(Inspector, Hierarchy, Scene) are tried out live: **Stop** undoes them, as in Unity (Edit › Redo brings them back), and
**Stop & Keep Edits**, the button next to Pause while playing (Ctrl+Alt+Shift+P), stops and keeps them as ordinary
unsaved edits. The button shows how many there are. Stop puts the page back as it was when you pressed Play, even if
you used Undo while playing. Content window edits (posts, data files) are kept either way, as Unity keeps asset edits;
after Stop they are one undo step of their own ("Keep Content edits from Play").

### Inspector

Shows the selected object's RectTransform and components.
- A **button or link** made of parts (an Image with a Link or Button and a label) starts with a Button section: its
  label, Href, colour, label colour and On Click in one place. Its Link (or Button) component below starts folded,
  marked *edited above*, so the same fields don't show twice.
- Layout plumbing (layout groups, Content Size Fitter, Layout Element, Style) starts folded on objects that are more
  than a layout. Unfold one and it stays unfolded.
- Drag a field's label left and right to scrub a number.
- **Anchor presets:** click the square at the top of the RectTransform. Shift also sets the pivot, Alt also moves the
  object.
- **⤢** next to Width / Height sizes the object to fit its children. On the Canvas's Height it makes the page as long
  as its content.
- Drop an asset from the Project panel onto an image, video, font or JSON field. Drop a Hierarchy object onto an
  object field.
- The small striped button at the end of a colour field turns it into a gradient (from the colour to a darker, or
  lighter, one) and opens the gradient editor. The bar along its top has a handle for each stop: click the bar to add a
  stop there (in the colour the gradient has at that point), drag a handle along to move it, or drag it down off the
  bar to remove it. The arrows set the direction (right, down, diagonal, radial); the type and the angle can also be
  typed. Each stop has its own picker, alpha, token and position. **Solid** goes back to the first stop. While the
  field holds a gradient it reads "Gradient · 2 stops" and its swatch shows it; click into it to see or edit the CSS. You can also type a CSS gradient into the hex box. Backgrounds (Canvas, Image, Button,
  Shape rectangles and ellipses, menu and tab bars, modal backdrops) and Text colour show gradients; other colours
  (shadows, outlines, strokes, link colours) use the gradient's first colour.
- **Add Component** at the bottom lists every component by category, with a search box. It can also create a new
  behaviour or custom component and attach it in one step.
- Each component's menu can reset it, remove it, or move it up or down.
- On a prefab instance (or an object in one) the prefab bar has **Overrides (n)**: the list of what this instance
  changes, each with **Apply** (into the prefab) and **Revert**, and **Apply All** / **Revert All**. Applying is one
  undo step.
- Right-click a field to revert a breakpoint or prefab override. Overridden fields are marked (a blue bar for
  breakpoints, bold for prefab overrides). In record mode, keyed fields are tinted red.
- A field that another component fixes is greyed out and can't be edited, with the reason: Height with a Content
  Size Fitter is *set by Content Size Fitter*, Width and Pos inside a layout group are *set by parent's Vertical Layout
  Group*, Text Size with a `font-size` in Style is *set by Style*. Change or remove what drives it to edit the field
  again. When a section has more than one such field, the reasons are lines at its top (*Pos X, Pos Y, Width: set by
  parent's Vertical Layout Group · Edit layout*); Edit layout selects the parent. A text style greys every field it
  sets, Font and Weight included. A greyed field shows only the value that applies and where it comes from
  (*40 (text style h2)*, *820 (on the page)*); hover it to see the stored value, which is used again once nothing
  sets the field.

When several objects are selected, the Inspector shows the first one, and RectTransform edits apply to all of them.

### Project

Your project's files: Assets, Pages, Prefabs, Components, Behaviours, Extensions and Animations.
- Drag files in from your desktop to import them. Drag assets out onto the Scene, Hierarchy or Inspector.
- **+ ▾** creates a folder, page, JSON file, component, behaviour script, extension component or animation clip from a
  template.
- Double-click a script, component or JSON file to edit it in the built-in code editor (syntax highlighting for
  JavaScript, TypeScript, JSON, HTML and CSS). Suggestions appear as you type, or with Ctrl+Space: words in the file,
  keywords, and members after a dot from the engine API (`this.rectTransform.`, `Time.`, `tween(…).`), from your
  own class (`this.`, `this.props.`) and from the browser (`Math.`, `this.el.`); in CSS, the properties and values
  the browser supports; inside `getComponent('…')`, the project's component types. ↑ ↓ choose, Enter or Tab inserts,
  Esc closes. Variables and fields are followed to what they were set to (`const t = this.rectTransform; t.`,
  `this.tw = tween(…)` then `this.tw.`, `new Vector2()`, `'text'`, `5`), to their TypeScript type
  (`label: HTMLElement`, `declare count: number`) or to their prop type (`speed: prop.number(1)`); numbers, strings and
  booleans offer their own methods (`toFixed`, `slice`, `includes`…). Anything else (`a + b`, a function's result)
  falls back to names used after a dot in the file. Enter between brackets (`{|}`) puts the closing one on its own
  line, with the caret indented on the line between. **Open Externally** opens the
  file in your own editor instead, and Preferences ▸ Code Editor can make that the default for every Open and Edit Script. Your own editor is VS Code's
  `code` command, or whatever `GPSB_EDITOR` names when you start gpsb (`GPSB_EDITOR=subl gpsb`); it must be a
  windowed app, not a terminal editor. gpsb reloads files when they change on disk, the built-in editor included
  (unless it has unsaved changes).
- Renaming a file updates every page, clip and prefab that refers to it.

### Animation

The dopesheet and curves editor for animation clips. See [Animation](animation.md).

### Audit

Checks every page for accessibility and SEO problems as you work: missing page titles and descriptions, skipped
heading levels or no h1, images without alt text, links and buttons with no text (or text like "click here"), input
fields without a label, embedded frames without a title, text whose contrast with its background is too low (WCAG AA,
with design tokens resolved), links to pages or `#anchors` that don't exist, files missing from `assets/`, and images
or pages that are heavy to download, an interactive element inside a link or button (or objects inside a text whose tag
is `p` or a heading), collection pages whose path finds no items or whose items share a slug, and text that doesn't
fit its box (on the open page).

Breakpoint and language overrides are checked too: a finding that only one of them has is labelled with its name
("Phone: Contrast 2.1:1…", "Français: This button has no text…").

Each finding is an **error** (broken for some visitors), a **warning** (worth fixing) or a **note**. Click one to go
to its page and select the object; the Inspector then shows the field to change. The list updates as you edit. Use the
toolbar to show only this page or one level. The build runs the same checks (see [Publishing](publishing.md#checking-your-site)).

### Console and Generated Code

The Console shows log messages from the editor and from the page (including your scripts' `console.log` and errors).
Generated Code shows the exact HTML and CSS the build will write for the current page.

## Arranging the editor

- Drag a panel tab to reorder it, move it to another area, or split an area.
- Right-click a tab to maximize it (Shift+Space), close it or move it. Window reopens closed panels.
- The layout dropdown in the toolbar offers Default, 2 by 3, 4 Split, Tall and Wide, and can save your own.
- **Preferences** (Ctrl+,): dark or light theme, accent colour, UI font size, autosave, which code editor opens
  files, and a shortcut editor.

Preferences and the project list are stored in `~/.config/gpsb/` (or `$GPSB_CONFIG_DIR`), so they apply to every
project.

## Saving and recovery

Ctrl+S saves every changed file. Unsaved changes are also kept in the browser while you work. If the editor closes
before you save, it offers to restore them next time you open the project. Preferences ▸ Saving turns on autosave.

## Shortcuts

Every shortcut can be changed in Preferences.

| Keys | Action |
|---|---|
| Q W E R T | View, Move, Rotate, Scale, Rect tool |
| Ctrl+S | Save |
| Ctrl+B | Build site |
| Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y | Undo / redo |
| Ctrl+D | Duplicate |
| Delete or Backspace | Delete |
| Ctrl+A | Select all |
| Ctrl+C / Ctrl+V | Copy / paste (through the system clipboard, so it works across pages and projects) |
| Arrow keys / Shift+arrow keys | Nudge by 1 px / 10 px |
| F | Frame selection |
| F2 | Rename |
| Ctrl+Shift+F | Find & replace |
| Ctrl+P / Ctrl+Shift+P / Ctrl+Alt+P | Play or stop / pause / step one frame |
| Alt+1, Alt+2, … | Edit the base layout, the first breakpoint, … |
| Shift+Space | Maximize the panel under the mouse |
| Ctrl+, | Preferences |
