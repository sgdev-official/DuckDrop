// Direct browser-to-browser transfer over WebRTC data channels.
//
// No server is involved after the page loads: the two browsers exchange one
// offer and one answer (as a link/QR code) and then WebRTC carries the bytes.
// That is the only way a hosted HTTPS page can move files without a DuckDrop
// host on the same origin. Pairing codes are gzipped so the offer fits a QR.

import { formatBytes } from './util.js';

const HI = 4 * 1024 * 1024;
const LO = 1024 * 1024;
const CHUNK = 48 * 1024;
const MAX_CODE = 200_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const s = text.replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Accepts a bare code or a full invite/answer link. */
export function cleanCode(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const hash = s.indexOf('#');
  if (hash >= 0) {
    const params = new URLSearchParams(s.slice(hash + 1));
    return params.get('offer') || params.get('answer') || '';
  }
  return s.split(/\s+/)[0];
}

export async function encodeSignal(obj) {
  const raw = encoder.encode(JSON.stringify(obj));
  if (typeof CompressionStream === 'function') {
    try {
      const gz = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
      return 'z' + toBase64Url(new Uint8Array(await new Response(gz).arrayBuffer()));
    } catch {
      // fall through to the uncompressed form
    }
  }
  return 'j' + toBase64Url(raw);
}

export async function decodeSignal(text) {
  const code = cleanCode(text);
  if (!code) throw new Error('empty pairing code');
  if (code.length > MAX_CODE) throw new Error('pairing code is too long');
  const kind = code[0];
  let bytes = fromBase64Url(code.slice(1));
  if (kind === 'z') {
    if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot read compressed invites');
    bytes = new Uint8Array(
      await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),
    );
  } else if (kind !== 'j') {
    throw new Error('not a DuckDrop pairing code');
  }
  const obj = JSON.parse(decoder.decode(bytes));
  if (!obj || typeof obj.sdp !== 'string') throw new Error('pairing code has no session description');
  return obj;
}

/** `#offer=…` or `#answer=…` from a page hash. */
export function signalFromHash(hash = '') {
  const raw = String(hash).replace(/^#/, '').replace(/^\?/, '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const offer = params.get('offer');
  if (offer) return { kind: 'offer', code: offer };
  const answer = params.get('answer');
  if (answer) return { kind: 'answer', code: answer };
  return null;
}

export class WebRtcTransport {
  constructor({ onLink, onUnlink, iceServers, alias = 'DuckDrop Web' } = {}) {
    this.mode = 'direct';
    this.alias = alias;
    this.sessionId = 'direct-' + (crypto.randomUUID?.() || Math.random().toString(36).slice(2));
    this.onLink = onLink;
    this.onUnlink = onUnlink;
    this.iceServers = iceServers || [{ urls: 'stun:stun.l.google.com:19302' }];
    this.remoteName = 'Paired browser';
    this.outbox = [];          // received file metadata, newest first
    this.files = new Map();    // fileId -> Blob
    this.listeners = new Set();
    this.recv = null;
    this.pc = null;
    this.dc = null;
    this._linked = false;
    this._link = new Promise(resolve => { this._resolveLink = resolve; });
  }

  get linked() {
    return this._linked && this.dc?.readyState === 'open';
  }

  info() {
    return {
      name: 'Direct link',
      protocolVersion: 1,
      mode: 'direct',
      capabilities: { send: true, receive: true, preview: true, pin: false, webrtc: true },
    };
  }

  async peers() {
    if (!this.linked) return [];
    return [{
      id: 'direct',
      alias: this.remoteName,
      deviceType: 'desktop',
      protocol: 'webrtc',
      reachable: true,
      download: true,
    }];
  }

  async createSession() {
    return { sessionId: this.sessionId, expiresAt: Date.now() + 24 * 3600_000 };
  }

  async session(id) {
    if (id !== this.sessionId) throw new Error('session expired');
    return { sessionId: id, expiresAt: Date.now() + 24 * 3600_000 };
  }

  /* ---------------- pairing ---------------- */

  _reset() {
    if (this.dc) {
      this.dc.onopen = this.dc.onclose = this.dc.onerror = this.dc.onmessage = null;
      try { this.dc.close(); } catch {}
    }
    if (this.pc) {
      try { this.pc.close(); } catch {}
    }
    this.pc = null;
    this.dc = null;
    this._linked = false;
  }

  _newPeer() {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    pc.ondatachannel = ev => this._attach(ev.channel);
    return pc;
  }

  async createOffer() {
    this._reset();
    const pc = this.pc = this._newPeer();
    this._attach(pc.createDataChannel('duckdrop', { ordered: true }));
    await pc.setLocalDescription(await pc.createOffer());
    await gatherIce(pc);
    return encodeSignal({ type: 'offer', sdp: pc.localDescription.sdp });
  }

  async acceptOffer(code) {
    this._reset();
    const { sdp } = await decodeSignal(code);
    const pc = this.pc = this._newPeer();
    await pc.setRemoteDescription({ type: 'offer', sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await gatherIce(pc);
    return encodeSignal({ type: 'answer', sdp: pc.localDescription.sdp });
  }

  async acceptAnswer(code) {
    if (!this.pc) throw new Error('create an invite first');
    const { sdp } = await decodeSignal(code);
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
    return this._link;
  }

  _attach(dc) {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = LO;
    dc.onopen = () => {
      this._linked = true;
      this._post({ t: 'hello', name: this.alias });
      this._resolveLink(this);
      this.onLink?.(this);
    };
    dc.onclose = () => this._drop();
    dc.onerror = () => this._drop();
    dc.onmessage = ev => this._message(ev);
  }

  _drop() {
    const wasLinked = this._linked;
    this._linked = false;
    if (wasLinked) this.onUnlink?.();
  }

  _post(obj) {
    if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(obj));
  }

  /* ---------------- transfer ---------------- */

  async sendFiles(items, { onProgress, signal, peer } = {}) {
    if (!this.linked) throw new Error('not paired');
    const total = items.reduce((n, i) => n + (i.size || 0), 0) || 1;
    let loaded = 0;

    for (const item of items) {
      const id = item.fileId || item.uid || 'f-' + Math.random().toString(36).slice(2);
      this._post({
        t: 'file',
        id,
        name: item.fileName,
        type: item.fileType || 'application/octet-stream',
        size: item.size,
      });

      const reader = item.file.stream().getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal?.aborted) {
          await reader.cancel();
          throw new Error('aborted');
        }
        for (let off = 0; off < value.byteLength; off += CHUNK) {
          const slice = value.subarray(off, off + CHUNK);
          await room(this.dc);
          this.dc.send(slice);
          loaded += slice.byteLength;
          onProgress?.(loaded, total);
        }
      }
    }
    return { accepted: items.length, sessionId: this.sessionId, peer: peer || 'direct' };
  }

  _message(ev) {
    if (typeof ev.data === 'string') {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.t === 'hello' && msg.name) {
        this.remoteName = String(msg.name).slice(0, 80);
        this.onLink?.(this);
      } else if (msg.t === 'file' && Number.isFinite(msg.size) && msg.size >= 0) {
        this.recv = {
          meta: {
            sessionId: this.sessionId,
            fileId: String(msg.id || 'f-' + Math.random().toString(36).slice(2)),
            fileName: String(msg.name || 'file'),
            fileType: String(msg.type || 'application/octet-stream'),
            size: msg.size,
          },
          chunks: [],
          got: 0,
        };
        // A zero-byte file has no chunk to trigger completion.
        if (msg.size === 0) this._finish();
      }
      return;
    }
    if (!this.recv) return;
    const bytes = ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data) : ev.data;
    if (!(bytes instanceof Uint8Array)) return;
    this.recv.chunks.push(bytes);
    this.recv.got += bytes.byteLength;
    if (this.recv.got >= this.recv.meta.size) this._finish();
  }

  _finish() {
    if (!this.recv) return;
    const { meta, chunks } = this.recv;
    this.recv = null;
    this.files.set(meta.fileId, new Blob(chunks, { type: meta.fileType }));
    this.outbox.unshift(meta);
    this.listeners.forEach(fn => fn({ type: 'received', count: 1, total: formatBytes(meta.size) }));
  }

  async incoming() {
    return this.outbox.slice();
  }

  async blob(meta) {
    const hit = this.files.get(meta.fileId);
    if (!hit) throw new Error('file not in this tab');
    return hit;
  }

  subscribe(_sessionId, onEvent) {
    this.listeners.add(onEvent);
    return () => this.listeners.delete(onEvent);
  }
}

function gatherIce(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    let timer;
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => { if (pc.iceGatheringState === 'complete') done(); };
    pc.addEventListener('icegatheringstatechange', check);
    timer = setTimeout(done, 5000);
  });
}

function room(dc) {
  if (!dc || dc.readyState !== 'open') return Promise.reject(new Error('link closed'));
  if (dc.bufferedAmount < HI) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setInterval(() => {
      if (!dc || dc.readyState !== 'open' || dc.bufferedAmount < LO) {
        clearInterval(timer);
        resolve();
      }
    }, 40);
  });
}
