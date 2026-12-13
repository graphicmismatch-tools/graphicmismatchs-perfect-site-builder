// Starts the packaged desktop app (desktop/dist, after `npm run dist` there) with GPSB_DESKTOP_SMOKE=1 and checks that
// it serves and draws the Project Hub, then quits by itself. Used by .github/workflows/desktop.yml on each OS.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dist = path.resolve(process.argv[2] ?? 'desktop/dist');
// electron-builder's unpacked folders (the app is "Perfect Site Builder"; on Linux the command perfect-site-builder): <os>-unpacked (x64; mac: mac), <os>-arm64-unpacked (mac: mac-arm64); the one
// this machine can run
const arm = process.arch === 'arm64';
const exe = {
  linux: path.join(dist, arm ? 'linux-arm64-unpacked' : 'linux-unpacked', 'perfect-site-builder'),
  darwin: path.join(dist, arm ? 'mac-arm64' : 'mac', 'Perfect Site Builder.app/Contents/MacOS/Perfect Site Builder'),
  win32: path.join(dist, arm ? 'win-arm64-unpacked' : 'win-unpacked', 'Perfect Site Builder.exe'),
}[process.platform];
if (!exe || !fs.existsSync(exe)) { console.error(`no packaged app for ${process.platform} ${process.arch} in ${dist} (${exe})`); process.exit(1); }

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gpsb-smoke-'));
const args = process.platform === 'linux' ? ['--no-sandbox'] : []; // CI: the unpacked chrome-sandbox isn't setuid root
const c = spawn(exe, args, { env: { ...process.env, GPSB_DESKTOP_SMOKE: '1', GPSB_CONFIG_DIR: path.join(home, 'config') }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
c.stdout.on('data', d => { out += d; process.stdout.write(d); });
c.stderr.on('data', d => process.stderr.write(d));
const t = setTimeout(() => { console.error('timed out'); c.kill(); process.exit(1); }, 90_000);
c.on('exit', code => {
  clearTimeout(t);
  const ok = /gpsb-desktop-smoke: http:\/\/127\.0\.0\.1:\d+\/ Project Hub.* \| hub/.test(out);
  console.log(ok ? `desktop app OK (${path.basename(exe)}, exit ${code})` : 'the app did not show the Project Hub');
  process.exit(ok && code === 0 ? 0 : 1);
});
