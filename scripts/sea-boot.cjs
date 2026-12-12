// Entry point of the gpsb binaries (Node single executable applications, built by scripts/build-binary.mjs).
// The binary carries the builder's files (cli.js, lib/, editor/, the example project...) as one compressed asset. The
// first run of a version unpacks them into a cache folder; every run then starts cli.js from there, exactly as
// `node cli.js` would. Delete the cache folder to unpack again.
const sea = require('node:sea'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');

const bundle = JSON.parse(zlib.gunzipSync(Buffer.from(sea.getAsset('app.json.gz'))).toString('utf8'));
const base = process.env.GPSB_HOME
  || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'gpsb')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Caches', 'gpsb')
      : path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'gpsb'));
const dir = path.join(base, bundle.id), done = path.join(dir, '.unpacked');

if (!fs.existsSync(done)) {
  const tmp = `${dir}.tmp-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [f, b64] of Object.entries(bundle.files)) {
    const out = path.join(tmp, f);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  }
  fs.writeFileSync(path.join(tmp, '.unpacked'), bundle.id);
  try { fs.renameSync(tmp, dir); } catch { fs.rmSync(tmp, { recursive: true, force: true }); } // another run got there first
}

// cli.js runs its commands when it is the script being run: make it so
const cli = path.join(dir, 'cli.js');
process.argv.splice(1, 1, cli);
import(pathToFileURL(cli).href).catch(e => { console.error(e); process.exit(1); });
