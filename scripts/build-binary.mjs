// Build a gpsb binary for the platform this runs on: a copy of this Node with the builder injected as a single
// executable application (https://nodejs.org/api/single-executable-applications.html). Node can't cross-compile one,
// so CI runs this on each OS. Usage: node scripts/build-binary.mjs [outDir=bin]
// -> bin/gpsb-<platform>-<arch>[.exe]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, 'bin'));
const TMP = path.join(ROOT, '.tmp', 'sea');
const plat = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform] ?? process.platform;
const exe = path.join(OUT, `gpsb-${plat}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`);
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' && cmd === 'npx' });

// what the builder needs at run time (the tests, docs and plans stay out; the example ships for `gpsb serve example`)
const INCLUDE = ['cli.js', 'api.js', 'pm.js', 'package.json', 'LICENSE', 'README.md', 'lib', 'editor', 'example'];
const SKIP = /(^|\/)(dist|node_modules|\.tmp|\.git)(\/|$)/;
const files = {};
const add = rel => {
  const abs = path.join(ROOT, rel);
  if (SKIP.test(rel.split(path.sep).join('/'))) return;
  if (fs.statSync(abs).isDirectory()) for (const f of fs.readdirSync(abs)) add(path.join(rel, f));
  else files[rel.split(path.sep).join('/')] = fs.readFileSync(abs).toString('base64');
};
INCLUDE.forEach(add);
const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version ?? '0';
const hash = crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 12);
const bundle = { id: `${version}-${hash}`, files };

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(TMP, 'app.json.gz'), zlib.gzipSync(JSON.stringify(bundle), { level: 9 }));
fs.writeFileSync(path.join(TMP, 'sea.json'), JSON.stringify({
  main: path.join(ROOT, 'scripts', 'sea-boot.cjs'), output: path.join(TMP, 'prep.blob'),
  disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false,
  assets: { 'app.json.gz': path.join(TMP, 'app.json.gz') },
}));
run(process.execPath, ['--experimental-sea-config', path.join(TMP, 'sea.json')]);

fs.copyFileSync(process.execPath, exe);
fs.chmodSync(exe, 0o755);
if (process.platform === 'darwin') run('codesign', ['--remove-signature', exe]);
run('npx', ['-y', 'postject@1.0.0-alpha.6', exe, 'NODE_SEA_BLOB', path.join(TMP, 'prep.blob'),
  '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', ...(process.platform === 'darwin' ? ['--macho-segment-name', 'NODE_SEA'] : [])]);
if (process.platform === 'darwin') run('codesign', ['--sign', '-', exe]); // ad-hoc: macOS refuses to run an unsigned arm64 binary
console.log(`${exe} (${(fs.statSync(exe).size / 1e6).toFixed(1)} MB, ${Object.keys(files).length} files, bundle ${bundle.id})`);
