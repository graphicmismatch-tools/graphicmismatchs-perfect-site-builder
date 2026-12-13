// The desktop app: the editor's server (cli.js startEditor) runs inside this process, and the hub and editor show in
// a native window. No terminal and no browser tab. One copy runs at a time; opening it again focuses the window.
import { app, BrowserWindow, Menu, dialog, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The builder itself: packed next to the app (resources/gpsb, electron-builder extraResources), or the repository
// around this folder while developing (npm start)
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = app.isPackaged ? path.join(process.resourcesPath, 'gpsb') : path.resolve(HERE, '..');
// A fixed port keeps the page's origin the same between launches (crash recovery and view settings are stored per
// origin); a free one if something else has it
const PORT = 47615;
const DOCS = 'https://graphicmismatch-tools.github.io/graphicmismatchs-perfect-site-builder/';
const REPO = 'https://github.com/graphicmismatch-tools/graphicmismatchs-perfect-site-builder';

// macOS apps started from the Finder get a bare PATH: add the usual places, so Open Externally finds `code`
if (process.platform === 'darwin') {
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/Applications/Visual Studio Code.app/Contents/Resources/app/bin'];
  process.env.PATH = [...new Set([...(process.env.PATH ?? '').split(':'), ...extra])].filter(Boolean).join(':');
}

// a project folder given on the command line (or dropped on the app icon): open it straight in the editor
const projectArg = argv => argv.slice(app.isPackaged ? 1 : 2).map(a => path.resolve(a)).find(a => !a.startsWith('-') && fs.existsSync(path.join(a, 'project.json')));

let server = null, win = null;

function createWindow(url) {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, show: false,
    title: 'Perfect Site Builder', backgroundColor: '#191919', autoHideMenuBar: process.platform !== 'darwin',
    icon: path.join(HERE, 'build/icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  const ours = u => { try { return new URL(u).origin === new URL(server.url).origin; } catch { return false; } };
  // our own pages (the built site's preview, Open Built Site's blank window first) open as app windows; links out
  // go to the system browser
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (u === 'about:blank' || u === '' || ours(u)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1280, height: 860, backgroundColor: '#ffffff', autoHideMenuBar: true } };
    if (/^https?:|^mailto:/.test(u)) shell.openExternal(u);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, u) => { if (!ours(u)) { e.preventDefault(); if (/^https?:/.test(u)) shell.openExternal(u); } });
  // the editor asks before leaving with unsaved changes (beforeunload); a window has no browser dialog for it
  win.webContents.on('will-prevent-unload', e => {
    const r = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1,
      message: 'Leave with unsaved changes?', detail: 'Changes you have not saved will be lost. (Ctrl+S / Cmd+S saves.)' });
    if (r === 0) e.preventDefault(); // preventDefault here ignores the page's beforeunload: leave
  });
  win.on('page-title-updated', (e, t) => { e.preventDefault(); win.setTitle(t && !/^127\.0\.0\.1/.test(t) ? `${t} — Perfect Site Builder` : 'Perfect Site Builder'); });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.loadURL(url);
}

function menu() {
  const mac = process.platform === 'darwin';
  const go = p => () => win?.loadURL(new URL(p, server.url).href);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'Projects (Hub)', click: go('/') },
      { label: 'Editor', click: go('/editor/') },
      { type: 'separator' },
      mac ? { role: 'close' } : { role: 'quit' },
    ] },
    // the editor's own shortcuts come first (it handles Ctrl/Cmd+Z, C, V for objects); these work in text fields
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' },
    ] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [
      { label: 'Documentation', click: () => shell.openExternal(DOCS) },
      { label: 'Source Code', click: () => shell.openExternal(REPO) },
    ] },
  ]));
}

async function start() {
  const { startEditor } = await import(pathToFileURL(path.join(CORE, 'cli.js')).href);
  const initial = projectArg(process.argv);
  try { server = await startEditor({ port: PORT, initial }); }
  catch (e) { if (e.code !== 'EADDRINUSE') throw e; server = await startEditor({ port: 0, initial }); }
  menu();
  createWindow(new URL(initial ? '/editor/' : '/', server.url).href);
  // GPSB_DESKTOP_SMOKE=1 (CI, scripts/desktop-smoke.mjs): report once the hub has drawn, then quit
  if (process.env.GPSB_DESKTOP_SMOKE) win.webContents.once('did-finish-load', async () => {
    const t = await win.webContents.executeJavaScript('new Promise(r => setTimeout(() => r(document.title + " | " + (document.querySelector(".hb-logo") ? "hub" : "?")), 1000))');
    process.stdout.write(`gpsb-desktop-smoke: ${server.url} ${t}\n`);
    app.quit();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } else if (server) createWindow(server.url); });
  app.whenReady().then(start).catch(e => { dialog.showErrorBox('Perfect Site Builder could not start', String(e?.stack ?? e)); app.exit(1); });
  app.on('activate', () => { if (!win && server) createWindow(server.url); }); // macOS: the Dock icon
  app.on('window-all-closed', () => app.quit());
  // stop the server (file watchers, the editor's live connection) before going; then exit, whatever still runs
  app.on('will-quit', e => {
    if (!server) return;
    e.preventDefault();
    const s = server; server = null;
    Promise.race([s.close(), new Promise(r => setTimeout(r, 2000))]).finally(() => app.exit(0));
  });
}
