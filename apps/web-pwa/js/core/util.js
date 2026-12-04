// Pure helpers. No DOM, no network: imported by the app and unit-tested by tools/check.mjs.

const EXT_KIND = {
  image: 'png jpg jpeg gif webp avif bmp svg ico heic heif'.split(' '),
  video: 'mp4 webm mkv mov m4v avi'.split(' '),
  audio: 'mp3 wav ogg oga opus flac m4a aac'.split(' '),
  pdf: ['pdf'],
  text: 'txt md log json csv tsv yaml yml xml html css js mjs ts jsonc ini conf'.split(' '),
  archive: 'zip 7z rar tar gz tgz bz2 xz'.split(' '),
};
const KIND_SET = new Map();
for (const [kind, list] of Object.entries(EXT_KIND)) for (const ext of list) KIND_SET.set(ext, kind);

export function extOf(name = '') {
  const clean = String(name).split(/[?#]/)[0];
  const i = clean.lastIndexOf('.');
  return i > 0 ? clean.slice(i + 1).toLowerCase() : '';
}

export function classifyFile({ name = '', type = '' } = {}) {
  const kind = KIND_SET.get(extOf(name));
  if (kind) return kind;
  const major = String(type).split('/')[0].toLowerCase();
  if (major === 'image' || major === 'video' || major === 'audio' || major === 'text') return major;
  if (type === 'application/pdf') return 'pdf';
  if (/zip|compressed|tar|x-7z|rar/.test(type)) return 'archive';
  return 'binary';
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1000) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1000, u = 0;
  while (v >= 1000 && u < units.length - 1) { v /= 1000; u++; }
  return (v >= 10 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[u];
}

// LocalSend file names come from another device: never trust them as paths.
export function safeName(name = '') {
  const base = String(name).replace(/\\/g, '/').split('/').pop() || 'file';
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
  return (cleaned || 'file').slice(0, 180);
}

// Cache identity: a re-sent file with different bytes can never hit a stale entry.
export function cacheKey({ sessionId = 'demo', fileId = '', size = 0, hash = '', version = 'v1' } = {}) {
  return [version, sessionId, fileId, String(size), hash || 'nohash'].join(':');
}

export function entryIsStale(entry, { size, hash } = {}) {
  if (!entry) return true;
  if (entry.size !== size) return true;
  if (hash && entry.hash && entry.hash !== hash) return true;
  return false;
}

export function joinUrlFor({ origin, sessionId, token }) {
  const u = new URL(origin);
  u.hash = 'join=' + encodeURIComponent(sessionId) + (token ? '&t=' + encodeURIComponent(token) : '');
  return u.toString();
}

export function parseJoinHash(hash = '') {
  const raw = String(hash).replace(/^#/, '').replace(/^\?/, '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const sessionId = params.get('join');
  if (!sessionId) return null;
  return { sessionId, token: params.get('t') || '' };
}

export function progressPct(loaded, total) {
  if (!total) return 0;
  return Math.max(0, Math.min(100, Math.round((loaded / total) * 100)));
}
