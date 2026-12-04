// Transports. Two real ones, one demo.
//
//  HostTransport  - the DuckDrop core host relays LAN traffic. Browsers cannot open
//                   a TLS connection to a LocalSend peer (self-signed cert), so any
//                   browser -> device send goes through the host.
//  LocalSendDirect- the protocol's Download API (section 5) is plain HTTP on purpose,
//                   so a browser can RECEIVE straight from a LocalSend device.
//  MockTransport  - zero-install demo: no host, no peer, everything stays in the tab.

import { formatBytes } from './util.js';

export class TransportError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'TransportError';
    this.status = status;
  }
}

export const HOST_PROTOCOL = 1;

export class HostTransport {
  constructor({ base = '/api/host', token = '' } = {}) {
    this.base = base.replace(/\/$/, '');
    this.token = token;
  }

  headers(extra = {}) {
    return this.token ? { ...extra, 'x-duckdrop-token': this.token } : extra;
  }

  async request(path, { method = 'GET', body, signal } = {}) {
    let res;
    try {
      res = await fetch(this.base + path, { method, body, headers: this.headers(), signal, cache: 'no-store' });
    } catch (err) {
      throw new TransportError('host unreachable (' + err.message + ')');
    }
    if (!res.ok) throw new TransportError('host said ' + res.status, res.status);
    const type = res.headers.get('content-type') || '';
    return type.includes('json') ? res.json() : res;
  }

  async info() {
    const data = await this.request('/info');
    if (data.protocolVersion !== HOST_PROTOCOL) {
      throw new TransportError('host protocol ' + data.protocolVersion + ', app needs ' + HOST_PROTOCOL);
    }
    return data;
  }

  peers() { return this.request('/peers'); }

  createSession() { return this.request('/session', { method: 'POST' }); }

  session(sessionId) { return this.request('/session/' + encodeURIComponent(sessionId)); }

  // items: [{ fileId, file, fileName, fileType, size, sha256 }]
  // XHR, because fetch still cannot report upload progress.
  sendFiles(items, { peer, sessionId, pin = '', onProgress, signal } = {}) {
    const form = new FormData();
    for (const item of items) form.append('file', item.file, item.fileName);

    const url = new URL(this.base + '/send', location.origin);
    url.searchParams.set('peer', peer);
    url.searchParams.set('session', sessionId);
    if (pin) url.searchParams.set('pin', pin);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url.toString());
      for (const [k, v] of Object.entries(this.headers())) xhr.setRequestHeader(k, v);
      xhr.responseType = 'json';
      xhr.upload.onprogress = ev => {
        if (ev.lengthComputable && onProgress) onProgress(ev.loaded, ev.total);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response || {});
        else reject(new TransportError('host said ' + xhr.status + ' ' + (xhr.responseText || ''), xhr.status));
      };
      xhr.onerror = () => reject(new TransportError('upload failed (network)'));
      signal?.addEventListener('abort', () => xhr.abort());
      xhr.send(form);
    });
  }

  incoming(sessionId) { return this.request('/incoming?session=' + encodeURIComponent(sessionId)); }

  async blob(meta, { onProgress } = {}) {
    const url = new URL(this.base + '/incoming/blob', location.origin);
    url.searchParams.set('session', meta.sessionId);
    url.searchParams.set('fileId', meta.fileId);
    const res = await fetch(url, { headers: this.headers(), cache: 'no-store' });
    if (!res.ok) throw new TransportError('fetch failed ' + res.status, res.status);
    return readWithProgress(res, meta.size, onProgress);
  }

  subscribe(sessionId, onEvent) {
    const url = new URL(this.base + '/ws', location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('session', sessionId);
    let socket, closed = false, retry = 0, timer;
    const open = () => {
      if (closed) return;
      socket = new WebSocket(url);
      socket.onopen = () => { retry = 0; };
      socket.onmessage = ev => {
        try { onEvent(JSON.parse(ev.data)); } catch { /* ignore junk frames */ }
      };
      socket.onclose = () => {
        if (closed) return;
        timer = setTimeout(open, Math.min(15_000, 500 * 2 ** retry++));
      };
    };
    open();
    return () => { closed = true; clearTimeout(timer); socket?.close(); };
  }
}

// Plain-HTTP download API. No upload: that needs a certificate the browser will trust.
export class LocalSendDirect {
  constructor({ origin, pin = '' } = {}) {
    this.origin = String(origin || '').replace(/\/$/, '');
    this.pin = pin;
  }

  async prepareDownload(sessionId = '') {
    const url = new URL(this.origin + '/api/localsend/v2/prepare-download');
    if (sessionId) url.searchParams.set('sessionId', sessionId);
    if (this.pin) url.searchParams.set('pin', this.pin);
    const res = await fetch(url, { method: 'POST', cache: 'no-store' });
    if (!res.ok) throw new TransportError('device said ' + res.status, res.status);
    return res.json();
  }

  async download(meta, onProgress) {
    const url = new URL(this.origin + '/api/localsend/v2/download');
    url.searchParams.set('sessionId', meta.sessionId);
    url.searchParams.set('fileId', meta.fileId);
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new TransportError('download failed ' + res.status, res.status);
    return readWithProgress(res, meta.size, onProgress);
  }
}

async function readWithProgress(res, expectedSize, onProgress) {
  if (!res.body || !onProgress) return res.blob();
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress(loaded, expectedSize || loaded);
  }
  return new Blob(chunks, { type: res.headers.get('content-type') || 'application/octet-stream' });
}

// ---- demo transport: same surface, zero network ----
export class MockTransport {
  constructor() {
    this.sent = [];       // what the "peer" received
    this.listeners = new Set();
    this.sessionId = 'demo-' + Math.random().toString(36).slice(2, 8);
  }

  async info() {
    return {
      name: 'DuckDrop Web', protocolVersion: HOST_PROTOCOL, mode: 'demo',
      capabilities: { send: true, receive: true, preview: true, pin: false },
    };
  }

  async peers() {
    return [
      { id: 'demo-phone', alias: 'Pixel 8 · demo', deviceType: 'mobile', protocol: 'https', download: true, reachable: true },
      { id: 'demo-laptop', alias: 'ThinkPad · demo', deviceType: 'desktop', protocol: 'https', download: true, reachable: true },
      { id: 'demo-tv', alias: 'Living room TV · demo', deviceType: 'headless', protocol: 'http', download: true, reachable: false },
    ];
  }

  async createSession() {
    return { sessionId: this.sessionId, expiresAt: Date.now() + 15 * 60_000 };
  }

  async session(id) {
    if (id !== this.sessionId) throw new TransportError('session expired', 404);
    return { sessionId: id, expiresAt: Date.now() + 15 * 60_000 };
  }

  async sendFiles(items, { onProgress } = {}) {
    const total = items.reduce((n, i) => n + (i.size || 0), 0) || 1;
    let sent = 0;
    for (const item of items) {
      const size = item.size || 1;
      const steps = 8;
      for (let s = 1; s <= steps; s++) {
        await new Promise(r => setTimeout(r, 60));
        onProgress?.(sent + (size * s) / steps, total);
      }
      sent += size;
      this.sent.unshift({
        sessionId: this.sessionId,
        fileId: item.fileId,
        fileName: item.fileName,
        fileType: item.fileType,
        size: item.size,
        blob: item.file,
      });
    }
    this.listeners.forEach(fn => fn({ type: 'received', count: items.length, total: formatBytes(total) }));
    return { accepted: items.length, sessionId: this.sessionId };
  }

  async incoming() {
    return this.sent.map(({ blob, ...meta }) => meta);
  }

  async blob(meta) {
    const hit = this.sent.find(x => x.fileId === meta.fileId);
    if (!hit) throw new TransportError('not found', 404);
    return hit.blob;
  }

  subscribe(_sessionId, onEvent) {
    this.listeners.add(onEvent);
    return () => this.listeners.delete(onEvent);
  }
}
