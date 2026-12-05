# DuckDrop web companion (PWA)

Zero-install file transfer between a phone, a laptop, and any **LocalSend** device on the
same Wi-Fi. No app store, no build step, no dependencies.

```
apps/web-pwa/
├── index.html            single page, 3 sections: send, devices, received
├── css/app.css           light: orange on white · dark: dark orange on #000
├── js/app.js             UI wiring, QR, session, transfer orchestration
├── js/core/transport.js  HostTransport (relay) · LocalSendDirect (receive) · MockTransport (demo)
├── js/core/duckmedia.js  DuckMediaTool previews + MediaCache
├── js/core/util.js       pure helpers (mime, keys, names, join URLs)
├── js/vendor/qrcode.js   qrcode-generator 1.4.4 (MIT, vendored — works offline)
├── sw.js                 app-shell cache only; /api/* is never cached
├── manifest.webmanifest  installable, maskable icon
├── icons/                generated PNGs + duck.png
└── tools/                dev-host.mjs (reference host) · check.mjs (self-test)
```

## Run it

```powershell
# nothing to install; this is also a reference implementation of PROTOCOL.md
node tools/dev-host.mjs
# open http://localhost:4571  (or http://<your-lan-ip>:4571 on a phone)
```

The dev host serves the app, answers the `/api/host/*` contract, stores uploads in memory
and echoes them back as "incoming", so send → receive → preview is testable on one machine.
It is **not** the real core host: no UDP discovery, no TLS, no LocalSend peer.

A plain static server works too — with no `/api/host/info` the app starts in **demo mode**:
devices are simulated and files you "send" come back as real received files, so previews,
caching and the whole UI are exercisable with zero setup.

```powershell
python -m http.server 8080 --directory apps/web-pwa
```

Point it at a real host with `?host=` (and `?t=` if the host wants a token):

```
http://localhost:8080/?host=http://127.0.0.1:4571/api/host
```

The host contract is in [PROTOCOL.md](PROTOCOL.md). It must answer
`/api/host/info` with `protocolVersion: 1` or the app says so instead of failing weirdly.

## QR join

The QR encodes `<origin>/#join=<sessionId>&t=<token>`. Scanning it on a phone opens the
same page already attached to the host session, so both sides see one transfer list.
The QR is drawn locally — the join URL never leaves your network.

> Demo mode is single-tab by design: a second tab is a second fake session.

## DuckMediaTool + cache rules

`preview(meta, load)` lazily fetches only what it needs and picks a renderer:
image, video, audio, PDF (iframe), text (capped at 512 KB, NUL-sniffed), or a save card.

Caching is deliberately boring so it can never lie about a transfer:

1. key = `version : session : fileId : size : sha256|nohash`
2. a hit is reused only if `entryIsStale()` says no — a size or hash change is a miss
3. the cache is invalidated when the session changes and is LRU-capped (128 MB)
4. the service worker caches the **app shell only**, network-first, so a phone never runs
   stale code against a newer host; `/api/*` is network-only, always

Stale bytes therefore cannot be served for a re-sent file, and a cached page can never
stand in for a transfer.

## Verify

```powershell
node tools/check.mjs          # 16 checks: syntax, helpers, cache, QR geometry, manifest, shell assets, version
python ../../support/scripts/generate_icons.py   # regenerate every icon from support/branding/duck-logo.png
```

`check.mjs` also asserts that every id `app.js` reaches for still exists in `index.html`,
and that every precached file is on disk — the two failures that silently break a PWA.

## Status

- Working: session + QR join, device list, drag/drop/paste send with upload progress,
  received gallery with previews, themes, offline shell, installable manifest.
- Requires a host: listing real devices and sending to them. Without one, demo only.
- Not attempted: resumable transfers, PIN UI, direct browser→peer upload (see PROTOCOL.md §3).
