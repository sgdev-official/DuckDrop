import { HostTransport, MockTransport } from './core/transport.js';
import { DuckMediaTool, MediaCache } from './core/duckmedia.js';
import { formatBytes, safeName, progressPct, joinUrlFor, parseJoinHash } from './core/util.js';

const $ = sel => document.querySelector(sel);
const state = {
  transport: null,
  mode: 'demo',
  sessionId: '',
  joinUrl: '',
  peers: [],
  selected: null,
  queue: [],
  incoming: [],
  busy: false,
};
const media = new DuckMediaTool({ cache: new MediaCache({ maxBytes: 128 * 1024 * 1024 }) });
const join = parseJoinHash(location.hash);

/* ---------------- theme ---------------- */
const THEMES = ['auto', 'light', 'dark'];
const GLYPH = { auto: '◐', light: '☀', dark: '☾' };
function paintTheme() {
  const pref = document.documentElement.dataset.pref || 'auto';
  const dark = pref === 'dark' || (pref === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const btn = $('#btnTheme');
  btn.textContent = GLYPH[pref];
  btn.setAttribute('aria-label', 'Theme: ' + pref);
  btn.title = 'Theme: ' + pref;
}
$('#btnTheme').addEventListener('click', () => {
  const cur = document.documentElement.dataset.pref || 'auto';
  const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
  document.documentElement.dataset.pref = next;
  try { localStorage.setItem('duckdrop.theme', next); } catch {}
  paintTheme();
});
paintTheme();

/* ---------------- boot ---------------- */
(async function boot() {
  await connect();
  await startSession();
  await Promise.all([loadPeers(), loadIncoming()]);
  subscribe();
  registerServiceWorker();
})();

async function connect() {
  const host = new URLSearchParams(location.search).get('host');
  const base = host || '/api/host';
  const candidate = new HostTransport({ base, token: new URLSearchParams(location.search).get('t') || '' });
  try {
    const info = await candidate.info();
    state.transport = candidate;
    state.mode = info.mode || 'host';
    chip(info.name || 'host', 'host');
  } catch (err) {
    state.transport = new MockTransport();
    state.mode = 'demo';
    chip('demo mode', 'demo');
    const why = err.status === 0 || err.status === 404 ? 'no DuckDrop host on this page' : err.message;
    toast('Demo mode — ' + why);
  }
}

function chip(text, kind) {
  const el = $('#modeChip');
  el.textContent = text;
  el.dataset.kind = kind;
  el.title = kind === 'demo' ? 'No host reachable: transfers are simulated in this tab' : 'Connected to DuckDrop core host';
}

async function startSession() {
  try {
    if (join) {
      const s = await state.transport.session(join.sessionId);
      state.sessionId = s.sessionId;
      toast('Joined session ' + s.sessionId);
    } else {
      const s = await state.transport.createSession();
      state.sessionId = s.sessionId;
    }
  } catch (err) {
    state.sessionId = state.transport.constructor.name === 'MockTransport'
      ? state.transport.sessionId
      : 'local-' + Math.random().toString(36).slice(2, 8);
    toast('Could not open session: ' + err.message, true);
  }
  media.setSession(state.sessionId);
  state.joinUrl = state.transport.joinUrl || joinUrlFor({ origin: location.href, sessionId: state.sessionId });
  paintCacheNote();
}

/* ---------------- peers ---------------- */
async function loadPeers() {
  try {
    state.peers = await state.transport.peers();
  } catch (err) {
    state.peers = [];
    toast('Could not list devices: ' + err.message, true);
  }
  renderPeers();
}

function renderPeers() {
  const list = $('#peers');
  list.textContent = '';
  if (!state.peers.length) {
    const li = document.createElement('li');
    li.className = 'muted small';
    li.textContent = 'No devices yet. Open DuckDrop on your phone, or start the core host.';
    list.append(li);
    return;
  }
  for (const peer of state.peers) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'peer';
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(state.selected === peer.id));
    btn.disabled = peer.reachable === false;
    btn.innerHTML = '<span class="glyph" aria-hidden="true"></span><span class="meta"><b></b><span></span></span>';
    btn.querySelector('.glyph').textContent = peer.deviceType === 'mobile' ? '📱' : peer.deviceType === 'desktop' ? '💻' : '🖥';
    btn.querySelector('b').textContent = peer.alias || peer.id;
    btn.querySelector('.meta span').textContent = [peer.deviceType, peer.protocol, peer.reachable === false ? 'offline' : 'ready']
      .filter(Boolean).join(' · ');
    btn.addEventListener('click', () => selectPeer(peer));
    li.append(btn);
    list.append(li);
  }
}

function selectPeer(peer) {
  state.selected = peer.id;
  renderPeers();
  if (!state.queue.length) { toast('Pick files first, then tap a device.'); return; }
  send(peer);
}

/* ---------------- picking files ---------------- */
const input = $('#fileInput');
$('#btnPick').addEventListener('click', () => input.click());
input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });

const drop = $('#drop');
for (const ev of ['dragenter', 'dragover']) {
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('hot'); });
}
for (const ev of ['dragleave', 'drop']) {
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('hot'); });
}
drop.addEventListener('drop', e => addFiles(e.dataTransfer?.files));
document.addEventListener('paste', e => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) addFiles(files);
});

function addFiles(fileList) {
  const files = [...(fileList || [])];
  if (!files.length) return;
  for (const file of files) {
    state.queue.push({
      uid: uid(),
      file,
      fileName: safeName(file.name),
      fileType: file.type || 'application/octet-stream',
      size: file.size,
      state: 'ready',
      pct: 0,
    });
  }
  renderQueue();
  if (!state.selected && state.peers.length === 1) selectPeer(state.peers[0]);
  else toast(files.length + ' file(s) ready — pick a device');
}

/* ---------------- send ---------------- */
async function send(peer) {
  if (state.busy || !state.queue.length) return;
  state.busy = true;
  const items = state.queue.slice();
  for (const item of items) item.state = 'sending';
  renderQueue();

  const total = items.reduce((n, i) => n + i.size, 0) || 1;
  const offsets = [];
  items.reduce((acc, item) => { offsets.push(acc); return acc + item.size; }, 0);

  try {
    await state.transport.sendFiles(items, {
      peer: peer.id,
      sessionId: state.sessionId,
      onProgress: loaded => {
        items.forEach((item, i) => {
          const pct = progressPct(loaded - offsets[i], item.size);
          item.pct = Math.max(item.pct, pct);
          paintRow(item);
        });
      },
    });
    for (const item of items) { item.state = 'done'; item.pct = 100; }
    state.queue = state.queue.filter(i => !items.includes(i));
    toast('Sent ' + items.length + ' file(s) to ' + (peer.alias || peer.id) + ' · ' + formatBytes(total));
    setTimeout(() => { renderQueue(); loadIncoming(); }, 350);
  } catch (err) {
    for (const item of items) item.state = 'failed';
    toast('Send failed: ' + err.message, true);
  } finally {
    state.busy = false;
    renderQueue();
  }
}

function renderQueue() {
  const list = $('#queue');
  list.textContent = '';
  for (const item of state.queue) {
    const li = document.createElement('li');
    li.className = 'queue-row';
    li.dataset.uid = item.uid;
    li.innerHTML = '<div class="queue-head"><b></b><span></span></div><div class="track"><div class="fill"></div></div>';
    li.querySelector('b').textContent = item.fileName;
    li.querySelector('.queue-head span').textContent = formatBytes(item.size);
    list.append(li);
    paintRow(item);
  }
}

function paintRow(item) {
  const row = document.querySelector(`.queue-row[data-uid="${item.uid}"]`);
  if (!row) return;
  row.classList.toggle('done', item.state === 'done');
  row.classList.toggle('failed', item.state === 'failed');
  const label = row.querySelector('.queue-head span');
  label.textContent = item.state === 'sending' ? item.pct + '% · ' + formatBytes(item.size)
    : item.state === 'failed' ? 'failed'
    : item.state === 'done' ? 'sent · ' + formatBytes(item.size)
    : formatBytes(item.size);
  row.querySelector('.fill').style.width = item.pct + '%';
}

/* ---------------- incoming ---------------- */
function subscribe() {
  state.unsub?.();
  state.unsub = state.transport.subscribe(state.sessionId, ev => {
    if (ev.type === 'received') {
      toast('Incoming: ' + ev.count + ' file(s)' + (ev.total ? ' · ' + ev.total : ''));
      loadIncoming();
    }
  });
}

async function loadIncoming() {
  try {
    state.incoming = await state.transport.incoming(state.sessionId);
  } catch (err) {
    state.incoming = [];
    toast('Could not load received files: ' + err.message, true);
  }
  await renderIncoming();
}

async function renderIncoming() {
  $('#incomingCount').textContent = String(state.incoming.length);
  const box = $('#incoming');
  box.textContent = '';
  if (!state.incoming.length) {
    const p = document.createElement('p');
    p.className = 'muted small';
    p.textContent = 'Nothing yet. Files sent to this browser show up here with a preview.';
    box.append(p);
    paintCacheNote();
    return;
  }
  for (const meta of state.incoming) {
    // one enriched meta for both the cache key and the fetch, or the blob call loses the session
    const full = { ...meta, sessionId: state.sessionId };
    box.append(await media.preview(full, () => state.transport.blob(full)));
  }
  paintCacheNote();
}

function paintCacheNote() {
  const s = media.cache.stats();
  $('#cacheNote').textContent = `Preview cache: ${s.entries} item(s), ${formatBytes(s.bytes)} of ${formatBytes(s.maxBytes)} · ${s.version} · cleared with the session`;
}

/* ---------------- QR ---------------- */
$('#btnJoinQr').addEventListener('click', () => {
  const dialog = $('#qrDialog');
  drawQr(state.joinUrl);
  $('#qrUrl').textContent = state.joinUrl;
  dialog.showModal();
});
$('#btnCloseQr').addEventListener('click', () => $('#qrDialog').close());

function drawQr(text) {
  const canvas = $('#qrCanvas');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 4;
    const cell = Math.floor(canvas.width / (count + quiet * 2));
    const offset = Math.floor((canvas.width - cell * count) / 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
      }
    }
  } catch (err) {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#d92d20'; ctx.font = '16px monospace';
    ctx.fillText('QR failed: ' + err.message, 16, 40);
  }
}

/* ---------------- misc ---------------- */
function toast(text, isError = false) {
  const box = $('#toasts');
  while (box.children.length >= 3) box.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' err' : '');
  el.textContent = text;
  box.append(el);
  setTimeout(() => el.remove(), isError ? 6000 : 3600);
}

function uid() {
  return (crypto.randomUUID?.() || 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36));
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}

// surface the preview class of a file early — cheap, and proves the classifier runs
addEventListener('unhandledrejection', e => toast('Unexpected: ' + (e.reason?.message || e.reason), true));
