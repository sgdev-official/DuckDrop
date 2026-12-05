// Self-check for the web companion. Run: node tools/check.mjs
// Verifies: ESM syntax, pure helpers, media cache staleness, QR matrix, manifest, shell assets, version.json.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const check = (name, fn) => {
  try { fn(); results.push(['PASS', name]); }
  catch (err) { results.push(['FAIL', name, err.message]); }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const eq = (a, b, msg) => assert(Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b), `${msg || 'expected'} ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);

/* ---------- 1. syntax ---------- */
check('esm syntax: every js file parses', () => {
  const files = ['js/app.js', 'js/core/util.js', 'js/core/transport.js', 'js/core/webrtc.js', 'js/core/duckmedia.js', 'sw.js'];
  const tmp = path.join(ROOT, '.check-tmp');
  fs.mkdirSync(tmp, { recursive: true });
  try {
    for (const rel of files) {
      const src = path.join(ROOT, rel);
      const copy = path.join(tmp, path.basename(rel).replace(/\.js$/, '.mjs'));
      if (rel === 'sw.js') {
        // classic worker script: parse only, no imports
        new vm.Script(fs.readFileSync(src, 'utf8'), { filename: rel });
      } else {
        fs.writeFileSync(copy, fs.readFileSync(src));
        execFileSync(process.execPath, ['--check', copy], { stdio: 'pipe' });
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

const util = await import(pathToFileURL(path.join(ROOT, 'js/core/util.js')).href);
const { MediaCache, DuckMediaTool } = await import(pathToFileURL(path.join(ROOT, 'js/core/duckmedia.js')).href);
const { HostTransport, LocalSendDirect, MockTransport } = await import(pathToFileURL(path.join(ROOT, 'js/core/transport.js')).href);
const { WebRtcTransport, encodeSignal, decodeSignal, signalFromHash } = await import(pathToFileURL(path.join(ROOT, 'js/core/webrtc.js')).href);

/* ---------- 2. pure helpers ---------- */
check('classify: by mime then extension', () => {
  eq(util.classifyFile({ name: 'a.png', type: '' }), 'image');
  eq(util.classifyFile({ name: 'noext', type: 'video/mp4' }), 'video');
  eq(util.classifyFile({ name: 'doc.pdf', type: '' }), 'pdf');
  eq(util.classifyFile({ name: 'notes.md', type: '' }), 'text');
  eq(util.classifyFile({ name: 'bundle.zip', type: 'application/zip' }), 'archive');
  eq(util.classifyFile({ name: 'blob', type: '' }), 'binary');
  eq(util.classifyFile({ name: 'UPPER.PNG', type: '' }), 'image');
});

check('safeName blocks path traversal and control chars', () => {
  eq(util.safeName('../../etc/passwd'), 'passwd');
  eq(util.safeName('C:\\Windows\\evil.exe'), 'evil.exe');
  eq(util.safeName('a\u0000b.txt'), 'a_b.txt');
  eq(util.safeName('...hidden'), 'hidden');
  eq(util.safeName(''), 'file');
  assert(util.safeName('x'.repeat(500)).length <= 180, 'length cap');
});

check('formatBytes', () => {
  eq(util.formatBytes(999), '999 B');
  eq(util.formatBytes(1500), '1.5 KB');
  eq(util.formatBytes(2_500_000), '2.5 MB');
  eq(util.formatBytes(-1), '—');
  eq(util.formatBytes(NaN), '—');
});

check('cache keys are unique per session/file/size', () => {
  const a = util.cacheKey({ sessionId: 's1', fileId: 'f1', size: 10 });
  const b = util.cacheKey({ sessionId: 's1', fileId: 'f1', size: 11 });
  const c = util.cacheKey({ sessionId: 's2', fileId: 'f1', size: 10 });
  assert(a !== b && a !== c, 'keys collided');
  eq(util.cacheKey({ sessionId: 's1', fileId: 'f1', size: 10 }), a, 'unstable');
});

check('parseJoinHash round-trips joinUrlFor', () => {
  const url = util.joinUrlFor({ origin: 'http://192.168.1.5:8080/index.html', sessionId: 'abc-123', token: 'tk' });
  const parsed = util.parseJoinHash(new URL(url).hash);
  eq(parsed.sessionId, 'abc-123');
  eq(parsed.token, 'tk');
  eq(util.parseJoinHash(''), null);
  eq(util.parseJoinHash('#nope=1'), null);
});

check('progressPct clamps', () => {
  eq(util.progressPct(5, 10), 50);
  eq(util.progressPct(20, 10), 100);
  eq(util.progressPct(0, 0), 0);
});

/* ---------- WebRTC pairing codes (the hosted web's only real transport) ---------- */
try {
  const code = await encodeSignal({ type: 'offer', sdp: 'v=0\r\n'.repeat(80) });
  assert(code[0] === 'z' || code[0] === 'j', 'code prefix missing');
  const back = await decodeSignal(code);
  eq(back.type, 'offer');
  eq(back.sdp, 'v=0\r\n'.repeat(80));
  eq(signalFromHash('#offer=' + code)?.kind, 'offer');
  const url = new URL('https://duckdrop.example/app/#answer=' + code);
  eq(signalFromHash(url.hash)?.code, code);
  eq(signalFromHash('#join=abc'), null);
  results.push(['PASS', 'WebRTC pairing codes round-trip and parse from links']);
} catch (err) {
  results.push(['FAIL', 'WebRTC pairing codes round-trip and parse from links', err.message]);
}

/* ---------- 3. media cache: the "stale cache never breaks a transfer" rule ---------- */
check('cache: hit, size change invalidates, session purge, LRU cap', () => {
  const cache = new MediaCache({ maxBytes: 1000 });
  const meta = { sessionId: 's1', fileId: 'f1', size: 4 };
  eq(cache.get(meta), null);
  cache.set(meta, new Blob(['abcd']));
  assert(cache.get(meta) instanceof Blob, 'expected hit');

  // same file id, different bytes: must be a miss, never a stale hit
  eq(cache.get({ ...meta, size: 5 }), null, 'stale size served');

  cache.set({ sessionId: 's2', fileId: 'f2', size: 4 }, new Blob(['efgh']));
  cache.invalidateSession('s1');
  eq(cache.get(meta), null, 'session purge missed');
  assert(cache.get({ sessionId: 's2', fileId: 'f2', size: 4 }) !== null, 'purged the wrong session');

  for (let i = 0; i < 10; i++) cache.set({ sessionId: 's3', fileId: 'x' + i, size: 100 }, new Blob([new Uint8Array(100)]));
  assert(cache.stats().bytes <= 1000, 'cache exceeded maxBytes: ' + cache.stats().bytes);
});

check('DuckMediaTool.setSession drops the previous session cache', () => {
  const tool = new DuckMediaTool({ cache: new MediaCache({ maxBytes: 10_000 }) });
  tool.setSession('a');
  tool.cache.set({ sessionId: 'a', fileId: 'f', size: 3 }, new Blob(['abc']));
  tool.setSession('b');
  eq(tool.cache.stats().entries, 0);
});

/* ---------- 4. QR matrix ---------- */
check('QR: valid matrix geometry + finder patterns', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js/vendor/qrcode.js'), 'utf8');
  const sandbox = { module: { exports: {} }, exports: {}, window: {} };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'qrcode.js' });
  const qrcode = sandbox.module.exports.qrcode || sandbox.module.exports;
  assert(typeof qrcode === 'function', 'qrcode() missing from vendor bundle');

  const qr = qrcode(0, 'M');
  qr.addData('http://192.168.1.5:8080/#join=abc123&t=tk');
  qr.make();

  const n = qr.getModuleCount();
  assert(n >= 21 && n <= 177, 'module count out of range: ' + n);
  eq((n - 17) % 4, 0, 'invalid QR size');

  const dark = (r, c) => qr.isDark(r, c);
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    assert(dark(r0, c0) && dark(r0, c0 + 6) && dark(r0 + 6, c0), 'finder border missing');
    assert(!dark(r0 + 1, c0 + 1), 'finder ring not light');
    assert(dark(r0 + 3, c0 + 3), 'finder core not dark');
  }
  // timing pattern must alternate across row/col 6
  for (let i = 8; i < n - 8; i++) eq(dark(6, i), i % 2 === 0, 'timing pattern broken at ' + i);
});

/* ---------- 5. manifest + shell assets ---------- */
check('manifest is valid and self-consistent', () => {
  const mf = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  for (const key of ['name', 'short_name', 'start_url', 'display', 'icons']) assert(mf[key], 'missing ' + key);
  eq(mf.display, 'standalone');
  assert(mf.icons.some(i => i.sizes === '192x192'), 'no 192 icon');
  assert(mf.icons.some(i => i.sizes === '512x512' && i.purpose === 'any'), 'no 512 any icon');
  assert(mf.icons.some(i => i.purpose === 'maskable'), 'no maskable icon');
  for (const icon of mf.icons) assert(fs.existsSync(path.join(ROOT, icon.src)), 'missing icon ' + icon.src);
});

check('service worker precache list matches disk, /api never cached', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const list = [...sw.matchAll(/'([^']+)'/g)].map(m => m[1]).filter(s => /\.(js|css|html|webmanifest|png|svg)$/.test(s) || s === './');
  assert(list.length >= 10, 'precache list looks empty');
  for (const rel of list) {
    if (rel === './') continue;
    assert(fs.existsSync(path.join(ROOT, rel)), 'precached file missing on disk: ' + rel);
  }
  assert(/url\.pathname\.startsWith\('\/api\/'\)/.test(sw), 'api guard missing from sw');
});

check('vercel.json serves this app from one public service', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, '../../vercel.json'), 'utf8'));
  const web = cfg.services?.web;
  assert(web, 'no web service');
  eq(web.root, 'apps/web-pwa');
  assert(fs.existsSync(path.join(ROOT, '../../', web.root, 'index.html')), 'service root has no index.html');
  const last = cfg.rewrites?.at(-1);
  eq(last?.source, '/(.*)');
  eq(last?.destination?.service, 'web');
  for (const svc of Object.values(cfg.services)) {
    assert(!('bindings' in svc), 'unexpected binding: no service calls another');
  }
});

check('version.json matches app/pubspec.yaml', () => {
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  const pubspec = fs.readFileSync(path.resolve(ROOT, '../../app/pubspec.yaml'), 'utf8');
  const m = pubspec.match(/^version:\s*([^+\s]+)/m);
  assert(m, 'pubspec version missing');
  eq(v.version, m[1]);
  eq(v.tag, 'v' + m[1]);
  assert(Object.keys(v.downloads || {}).length >= 10, 'download links missing');
});

check('index.html references only existing local files', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1])
    .filter(u => !/^(https?:|data:|#)/.test(u));
  assert(refs.length >= 4, 'no asset refs found');
  for (const ref of refs) assert(fs.existsSync(path.join(ROOT, ref)), 'broken ref: ' + ref);
  assert(/type="module"/.test(html), 'app.js should load as a module');
});

/* ---------- 6. transports are swappable ---------- */
check('transports expose the same surface', () => {
  const methods = ['info', 'peers', 'createSession', 'session', 'sendFiles', 'incoming', 'blob', 'subscribe'];
  for (const Klass of [HostTransport, LocalSendDirect, MockTransport, WebRtcTransport]) {
    const proto = Klass.prototype;
    const wanted = Klass === LocalSendDirect ? ['prepareDownload', 'download'] : methods;
    for (const m of wanted) assert(typeof proto[m] === 'function', `${Klass.name}.${m} missing`);
  }
});

check('every id app.js uses exists in index.html', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
  const used = new Set([...app.matchAll(/\$\('#([^']+)'\)/g)].map(m => m[1]));
  assert(used.size >= 10, 'id scanner found only ' + used.size + ' selectors');
  for (const id of used) assert(ids.has(id), `app.js uses #${id} but index.html has no such id`);
});

/* ---------- report ---------- */
const failed = results.filter(r => r[0] === 'FAIL');
for (const [status, name, msg] of results) {
  console.log(status.padEnd(4), name, msg ? '\n      → ' + msg : '');
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
