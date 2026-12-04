// DuckMediaTool: in-browser preview for anything LocalSend hands us.
// Cache rules that matter (stale cache must never corrupt a transfer):
//   1. every key carries session id + file id + byte size (+ hash when the peer sends one)
//   2. a chunk of cached bytes can only be reused if !entryIsStale(entry, meta)
//   3. the whole cache is dropped when its session ends or the app version changes
import { classifyFile, formatBytes, safeName, cacheKey, entryIsStale } from './util.js';

const MB = 1024 * 1024;

export class MediaCache {
  constructor({ maxBytes = 128 * MB, version = 'v1' } = {}) {
    this.maxBytes = maxBytes;
    this.version = version;
    this.map = new Map(); // key -> { blob, size, hash, at }
    this.bytes = 0;
  }

  key(meta) { return cacheKey({ ...meta, version: this.version }); }

  get(meta) {
    const k = this.key(meta);
    const entry = this.map.get(k);
    if (!entry) return null;
    if (entryIsStale(entry, meta)) { this.delete(k); return null; }
    this.map.delete(k);
    entry.at = Date.now();
    this.map.set(k, entry); // LRU touch
    return entry.blob;
  }

  set(meta, blob) {
    const k = this.key(meta);
    this.delete(k);
    this.map.set(k, { blob, size: blob.size, hash: meta.hash || '', at: Date.now() });
    this.bytes += blob.size;
    this.evict();
  }

  delete(k) {
    const entry = this.map.get(k);
    if (!entry) return;
    this.map.delete(k);
    this.bytes -= entry.size;
  }

  evict() {
    for (const [k, entry] of this.map) {
      if (this.bytes <= this.maxBytes) break;
      this.delete(k);
    }
  }

  invalidateSession(sessionId) {
    const marker = `:${sessionId}:`;
    for (const k of [...this.map.keys()]) if (k.includes(marker)) this.delete(k);
  }

  clear() { this.map.clear(); this.bytes = 0; }
  stats() { return { entries: this.map.size, bytes: this.bytes, maxBytes: this.maxBytes, version: this.version }; }
}

export class DuckMediaTool {
  constructor({ cache = new MediaCache(), maxTextBytes = 512 * 1024 } = {}) {
    this.cache = cache;
    this.maxTextBytes = maxTextBytes;
    this.urls = new Set();
  }

  urlFor(blob) {
    const url = URL.createObjectURL(blob);
    this.urls.add(url);
    return url;
  }

  setSession(sessionId) {
    if (this.sessionId && this.sessionId !== sessionId) this.cache.invalidateSession(this.sessionId);
    this.sessionId = sessionId;
  }

  // meta: { sessionId, fileId, fileName, size, fileType, sha256 }
  // load: () => Promise<Blob>  (called only when previewing needs the bytes)
  async preview(meta, load) {
    const kind = classifyFile({ name: meta.fileName, type: meta.fileType });
    const card = el('figure', 'dmt');
    card.dataset.kind = kind;

    const head = el('figcaption', 'dmt-head');
    head.append(el('span', 'dmt-kind', kind), el('strong', 'dmt-name', safeName(meta.fileName)), el('span', 'dmt-size', formatBytes(meta.size)));
    card.append(head);

    if (kind === 'binary' || kind === 'archive') {
      card.append(el('p', 'dmt-note', 'No inline preview for this type.'));
      card.append(this.downloadBtn(meta, load));
      return card;
    }

    let blob = this.cache.get(meta);
    try {
      if (!blob) {
        blob = await load();
        this.cache.set(meta, blob);
      }
    } catch (err) {
      card.append(el('p', 'dmt-error', 'Could not fetch file: ' + err.message));
      return card;
    }

    const body = el('div', 'dmt-body');
    card.append(body);
    body.append(this.renderBody(kind, blob, meta));
    card.append(this.downloadBtn(meta, async () => blob));
    return card;
  }

  renderBody(kind, blob, meta) {
    const wrap = el('div', 'dmt-view');
    if (kind === 'image') {
      const img = document.createElement('img');
      img.alt = safeName(meta.fileName);
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = this.urlFor(blob);
      wrap.append(img);
      return wrap;
    }
    if (kind === 'video') {
      const v = document.createElement('video');
      v.controls = v.playsInline = v.preload = true;
      v.preload = 'metadata';
      v.src = this.urlFor(blob);
      wrap.append(v);
      return wrap;
    }
    if (kind === 'audio') {
      const a = document.createElement('audio');
      a.controls = true;
      a.src = this.urlFor(blob);
      wrap.append(a);
      return wrap;
    }
    if (kind === 'pdf') {
      const f = document.createElement('iframe');
      f.title = safeName(meta.fileName);
      f.src = this.urlFor(blob);
      wrap.append(f);
      return wrap;
    }
    // text: cap the read so a 40 MB log cannot freeze the tab
    const slice = blob.size > this.maxTextBytes ? blob.slice(0, this.maxTextBytes) : blob;
    const pre = el('pre', 'dmt-text', 'reading…');
    wrap.append(pre);
    slice.text().then(text => {
      if (text.includes('\u0000')) { pre.textContent = 'Looks binary — no inline preview.'; return; }
      pre.textContent = text + (blob.size > this.maxTextBytes ? '\n\n… truncated preview' : '');
    });
    return wrap;
  }

  downloadBtn(meta, load) {
    const a = el('a', 'dmt-save', 'Save');
    a.download = safeName(meta.fileName);
    a.href = '#';
    a.addEventListener('click', async ev => {
      ev.preventDefault();
      try {
        const blob = await load();
        const url = URL.createObjectURL(blob);
        a.href = url;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
      } catch (err) {
        a.textContent = 'failed: ' + err.message;
      }
    });
    return a;
  }

  dispose() {
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
