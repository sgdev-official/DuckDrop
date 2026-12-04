// Reference implementation of PROTOCOL.md — a *dev* host, not the real core.
// It serves the PWA, answers /api/host/*, stores uploads in memory and echoes them
// back as "incoming" so the whole send + receive + preview loop is testable on one machine.
//
//   node tools/dev-host.mjs          -> http://localhost:4571
//
// Things it deliberately does NOT do: UDP discovery, TLS, talking to a real LocalSend
// peer. Those live in the core host; the browser contract is what this proves.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const ROOT = path.join(import.meta.dirname, '..');
const PORT = Number(process.env.PORT || 4571);
const PROTOCOL_VERSION = 1;
const MAX_BODY = 2 * 1024 * 1024 * 1024;

const sessions = new Map();          // sessionId -> { created, incoming: [ {meta, bytes} ] }
const wsClients = new Map();         // sessionId -> Set<socket>

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// Peers a browser would never find on its own (that is the point of the real host).
function devPeers() {
  return [
    { id: 'dev-phone', alias: 'Dev peer · phone', deviceType: 'mobile', protocol: 'https', download: true, reachable: true },
    { id: 'dev-desktop', alias: 'Dev peer · desktop', deviceType: 'desktop', protocol: 'https', download: true, reachable: true },
  ];
}

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) if (net.family === 'IPv4' && !net.internal) return net.address;
  }
  return '127.0.0.1';
}

const json = (res, status, body) => {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': buf.length,
    'cache-control': 'no-store',
  });
  res.end(buf);
};

function newSession() {
  const id = crypto.randomUUID();
  const session = { sessionId: id, created: Date.now(), expiresAt: Date.now() + 15 * 60_000, incoming: [] };
  sessions.set(id, session);
  return session;
}

function publicSession(s) {
  return {
    sessionId: s.sessionId,
    expiresAt: s.expiresAt,
    joinUrl: `http://${lanAddress()}:${PORT}/#join=${s.sessionId}`,
  };
}

function sessionOf(res, id) {
  const s = sessions.get(id);
  if (!s || s.expiresAt < Date.now()) { json(res, 404, { error: 'no such session' }); return null; }
  return s;
}

function broadcast(sessionId, event) {
  const set = wsClients.get(sessionId);
  if (!set) return;
  const frame = wsFrame(JSON.stringify(event));
  for (const socket of set) { try { socket.write(frame); } catch { /* peer gone */ } }
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function handleSend(req, res, url) {
  const session = sessionOf(res, url.searchParams.get('session') || '');
  if (!session) return;
  const peer = url.searchParams.get('peer') || '';
  if (!devPeers().some(p => p.id === peer)) return json(res, 404, { error: `unknown peer ${peer}` });

  let form;
  try {
    // Node parses multipart natively when handed a request-shaped object.
    const body = await readBody(req);
    const parsed = new Request('http://host/send', {
      method: 'POST',
      headers: { 'content-type': req.headers['content-type'] || '' },
      body,
    });
    form = await parsed.formData();
  } catch (err) {
    return json(res, 400, { error: 'bad multipart body: ' + err.message });
  }

  const added = [];
  for (const entry of form.getAll('file')) {
    if (typeof entry === 'string') continue;
    const bytes = Buffer.from(await entry.arrayBuffer());
    const meta = {
      fileId: crypto.randomUUID(),
      fileName: entry.name || 'file',
      fileType: entry.type || 'application/octet-stream',
      size: bytes.length,
      peer,
      at: Date.now(),
    };
    session.incoming.push({ meta, bytes });
    added.push(meta);
  }

  if (added.length) {
    const total = added.reduce((n, m) => n + m.size, 0);
    broadcast(session.sessionId, { type: 'received', count: added.length, total: formatBytes(total) });
  }
  json(res, 200, { accepted: added.length, sessionId: session.sessionId });
}

function formatBytes(n) {
  if (n < 1000) return n + ' B';
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1000, i = 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return (v >= 10 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i];
}

/* ------------------------------ websocket (server → browser only) ------------------------------ */
function wsFrame(text) {
  const payload = Buffer.from(text);
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  const head = Buffer.alloc(4);
  head[0] = 0x81; head[1] = 126; head.writeUInt16BE(payload.length, 2);
  return Buffer.concat([head, payload]);
}

function handleWs(req, socket, url) {
  const sessionId = url.searchParams.get('session') || '';
  const key = req.headers['sec-websocket-key'];
  if (!key || !sessions.has(sessionId)) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return;
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  socket.setNoDelay(true);
  if (!wsClients.has(sessionId)) wsClients.set(sessionId, new Set());
  wsClients.get(sessionId).add(socket);

  const drop = () => { wsClients.get(sessionId)?.delete(socket); };
  socket.on('close', drop);
  socket.on('error', drop);
  // We only push events; consume and ignore anything the browser sends (pings/closes).
  socket.on('data', () => {});
}

/* ------------------------------ static files ------------------------------ */
function serveStatic(req, res, url) {
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) return json(res, 403, { error: 'outside root' });

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) return json(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': 'no-store', // a dev host must never make you debug stale code
    });
    fs.createReadStream(file).pipe(res);
  });
}

/* ------------------------------ server ------------------------------ */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  try {
    if (url.pathname === '/api/host/info') {
      return json(res, 200, {
        name: 'DuckDrop dev host',
        version: '0.1.0',
        protocolVersion: PROTOCOL_VERSION,
        mode: 'host',
        capabilities: { send: true, receive: true, preview: true, pin: false },
      });
    }
    if (url.pathname === '/api/host/peers') return json(res, 200, devPeers());
    if (url.pathname === '/api/host/session' && req.method === 'POST') return json(res, 201, publicSession(newSession()));
    if (url.pathname.startsWith('/api/host/session/')) {
      const s = sessionOf(res, url.pathname.split('/').pop()); if (s) json(res, 200, publicSession(s));
      return;
    }
    if (url.pathname === '/api/host/send' && req.method === 'POST') return await handleSend(req, res, url);
    if (url.pathname === '/api/host/incoming') {
      const s = sessionOf(res, url.searchParams.get('session') || ''); if (!s) return;
      return json(res, 200, s.incoming.map(x => x.meta));
    }
    if (url.pathname === '/api/host/incoming/blob') {
      const s = sessionOf(res, url.searchParams.get('session') || ''); if (!s) return;
      const hit = s.incoming.find(x => x.meta.fileId === url.searchParams.get('fileId'));
      if (!hit) return json(res, 404, { error: 'no such file' });
      res.writeHead(200, {
        'content-type': hit.meta.fileType,
        'content-length': hit.meta.size,
        'cache-control': 'no-store',
      });
      return res.end(hit.bytes);
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'no such endpoint' });

    serveStatic(req, res, url);
  } catch (err) {
    json(res, 500, { error: err.message });
  }
});

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/api/host/ws') return socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
  handleWs(req, socket, url);
});

setInterval(() => {
  for (const [id, s] of sessions) if (s.expiresAt < Date.now()) { sessions.delete(id); wsClients.delete(id); }
}, 60_000).unref();

server.listen(PORT, () => {
  console.log(`DuckDrop dev host on http://localhost:${PORT}  (LAN: http://${lanAddress()}:${PORT})`);
  console.log('Reference implementation of apps/web-pwa/PROTOCOL.md — in-memory only.');
});
