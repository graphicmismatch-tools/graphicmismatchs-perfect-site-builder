# Getting started

## Install

gpsb has no dependencies. You only need [Node.js](https://nodejs.org) 22 or newer.

```sh
git clone https://github.com/graphicmismatch-tools/graphicmismatchs-perfect-site-builder.git gpsb
cd gpsb
npm link            # optional: makes the `gpsb` command available everywhere
```

Without `npm link`, run `node cli.js` from the gpsb folder wherever these docs say `gpsb`.

**Or use the desktop app** (no Node needed): see [below](#the-desktop-app).

## The desktop app

The desktop app is the Project Hub and the editor in their own window. Download it from the
[Releases](https://github.com/graphicmismatch-tools/graphicmismatchs-perfect-site-builder/releases) page:

| System | Download | Then |
|---|---|---|
| macOS (Apple silicon or Intel) | `PerfectSiteBuilder-…-mac-arm64.dmg` or `…-mac-x64.dmg` | Open it and drag the app to Applications. The app isn't notarized by Apple: the first time, right-click it › Open › Open (or allow it in System Settings › Privacy & Security). |
| Windows | `PerfectSiteBuilder-…-win-x64.exe` (or `…-arm64.exe`) | Run the installer. It isn't code-signed, so SmartScreen may warn: More info › Run anyway. It installs for your user and adds a Start menu entry. |
| Linux | `PerfectSiteBuilder-…-linux-x86_64.AppImage` (or `arm64`), or the `.deb` | AppImage: `chmod +x` it and run it. Debian / Ubuntu: `sudo apt install ./PerfectSiteBuilder-…-linux-amd64.deb`, then start it from your applications menu. |

Start **Perfect Site Builder** like any app: it opens the Project Hub, where you create or open a project. The app runs
the same editor as `gpsb serve`, inside its own window: links to other sites open in your browser, and the built site's
preview opens in an app window. Closing the window quits the app (it asks first when there are unsaved changes).
Opening it again while it runs brings the window to the front. You can also start it with a project folder,
`perfect-site-builder path/to/site` on Linux for example, to open that project directly.

The app keeps the hub's project list and your preferences in the same place as the command line (so both see the same
projects), and uses port 47615 on 127.0.0.1 (another free port if that one is taken). Open Externally uses the same
editor setting (`code`, or `GPSB_EDITOR` when it's set where the app starts).

The command-line tool (`gpsb build`, `gpsb audit`, …) is not part of the app: for builds in scripts or CI, use Node as
above. The app's own source is in `desktop/` (Electron); `npm install && npm start` there runs it from the repository,
and `npm run dist` packages it.

## Commands

| Command | What it does |
|---|---|
| `gpsb` or `gpsb hub` | Opens the Project Hub at <http://127.0.0.1:4000>. |
| `gpsb serve <dir>` | Same, with `<dir>` registered and opened in the editor. |
| `gpsb new <dir>` | Creates an empty project in `<dir>`. Add `--template landing\|business\|portfolio\|blog` for a ready-made site, and `--theme clean\|editorial\|bold\|warm\|mono` to restyle it. |
| `gpsb build <dir>` | Writes the static site to `<dir>/dist`. Add `--out <folder>` to write somewhere else. |

`serve` and `hub` accept `--port <n>`. The server only listens on `127.0.0.1`, so it can't be reached from other machines.

To look around first, open the demo project: `gpsb serve example`.

## Create a project

1. Start the desktop app, or run `gpsb` and open <http://127.0.0.1:4000> in your browser.
2. Click **New project**. Pick a template:
   - **Empty**: one blank page.
   - **Landing page**, **Business**, **Portfolio**, **Blog**: a complete site made of [sections](sections-and-themes.md),
     with sample text and pictures to replace. Pick a **Theme** for its colours and fonts, or keep the template's own.
     Portfolio and Blog keep their projects and posts in a collection you edit in Window ▸ Content.
   - **Showcase**: a copy of the demo project, with components, behaviours and animations to learn from.
3. Choose a folder with the built-in folder browser and give the project a name.

The project opens in the editor. Later you can reopen it from the Hub, or from File ▸ Open Recent.

## Build your first page

1. **Add a background.** In the Hierarchy, select `Canvas`. In the Inspector, set Canvas ▸ Background to a colour.
2. **Add a heading.** Choose Object ▸ Text. A Text object appears in the middle of the page.
   - In the Inspector, type your heading into Text ▸ Text, set Size to 48 and Tag to `h1`.
   - In the RectTransform, click the anchor preset square and pick **top centre**. Hold Alt while clicking to move
     the object there too. Now it stays centred at the top however wide the window is.
3. **Add a button.** Choose Object ▸ Button. Change its label (the Text child) to "About".
4. **Make the button go somewhere.** Create a second page with File ▸ Page ▸ New Page…, name it `about` and pick Free. Go back to
   `index` with the page switcher in the toolbar. Select the button and, under Button ▸ On Click (), click **+**.
   Leave the target empty (the button itself), pick **Node.Navigate** and type `about` as the argument.
5. **Try it.** Press Play (Ctrl+P). The Web view runs the page the way visitors will see it. Click the button.
   Press Play again to stop.
6. **Save** with Ctrl+S. Pages are stored as JSON in `pages/`.

## Build and publish

Click **Build Site** in the toolbar (or run `gpsb build <dir>`). The site is written to `dist/`:

```
dist/
  index.html  index.css
  about.html  about.css
  assets/     gpsb/     components/     behaviours/   ...
```

`dist/` is a plain static site: upload it to any host (GitHub Pages, Netlify, Cloudflare Pages, S3, your own server).
See [Publishing](publishing.md) for site URLs, clean URLs, 404 pages and more.

## What's in a project

```
project.json              name, breakpoints, design tokens, publishing settings
pages/**/*.json           one file per page (pages/blog/post.json -> blog/post.html)
assets/**                 images, video, audio, fonts, JSON and text files
animations/*.anim.json    animation clips
prefabs/*.prefab.json     reusable objects
components/*.html         custom components
behaviours/*.js           behaviour scripts
extensions/*.js           extension components
public/**                 copied to the site root unchanged (CNAME, _redirects, .well-known/)
build.js                  optional build hooks
```

Everything is plain text, so a project works well in git. The editor watches the folder and picks up changes you make
in your own text editor.

## Next steps

- Learn the panels and shortcuts in [The editor](editor.md).
- Learn how positioning works in [Layout](layout.md). It's the part that differs most from other site builders.
