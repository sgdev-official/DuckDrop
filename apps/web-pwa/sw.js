// App-shell cache. Several hard rules:
//   * network-first for everything we own, because the app must never run stale code
//     against a host whose protocol may have moved on. Cache is the offline fallback.
//   * transfers are never cached: a stale blob would silently corrupt a "successful"
//     local transfer, so /api/* is left completely alone.
const VERSION = 'v4';
const SHELL = `duckdrop-web-${VERSION}`;
const ASSETS = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/core/util.js', 'js/core/transport.js', 'js/core/webrtc.js', 'js/core/duckmedia.js', 'js/vendor/qrcode.js',
  'icons/duck.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== location.origin) return;           // peer traffic is not ours
  if (url.pathname.startsWith('/api/')) return;         // never touch transfer endpoints

  const fromCache = () => caches.match(request).then(hit =>
    hit || (request.mode === 'navigate' ? caches.match('index.html') : Response.error()));

  event.respondWith(
    fetch(request).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(SHELL).then(cache => cache.put(request, copy)).catch(() => {});
      }
      return res;
    }).catch(fromCache)
  );
});
