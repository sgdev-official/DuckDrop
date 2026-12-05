# DuckDrop web companion (PWA)

Zero-install file transfer between a phone, a laptop, and any **LocalSend** device on the
same Wi-Fi. No app store, no build step, no dependencies.

```
apps/web-pwa/
├── index.html            single page, 3 sections: send, devices, received
├── css/app.css           light: orange on white · dark: dark orange on #000
├── js/app.js             UI wiring, QR, session, transfer orchestration
├── js/core/transport.js  HostTransport (relay) · LocalSendDirect (receive) · MockTransport (demo)
├── js/core/webrtc.js     WebRtcTransport + gzipped offer/answer pairing codes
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

A plain static server works too — with no `/api/host/info` the app starts in **direct mode**:
two browsers pair with a link and transfer over a WebRTC data channel. `?demo=1` forces the
old simulated flow (devices are simulated and files you "send" come back as real received
files) when you only want to exercise the UI.

```powershell
python -m http.server 8080 --directory apps/web-pwa
```

## Direct link (no host)

1. One browser clicks **Create invite** and shows a QR/link (`#offer=…`).
2. The other opens it, clicks **Accept invite**, and gets an answer link (`#answer=…`).
3. Paste the answer link into the first browser → **Connect**.

The offer and answer are gzipped into the link, so they fit in a QR. After that the two tabs
talk straight to each other; no server, account, or app is involved. Both tabs must stay open
until the files finish. WebRTC uses a public STUN server to find a route; without a TURN relay
very restrictive NATs can fail, but the same Wi-Fi almost always works.

Deploy it on Vercel with the repo-root `vercel.json`, which declares one static service (`web`)
and routes `/` to this folder. Vercel reads the service from that config, so no framework
preset or build command is needed. See [`../../docs/VERCEL.md`](../../docs/VERCEL.md).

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
node tools/check.mjs          # 17 checks: syntax, helpers, WebRTC codes, cache, QR, manifest, shell, version
python ../../support/scripts/generate_icons.py   # regenerate every icon from support/branding/duck-logo.png
```

`check.mjs` also asserts that every id `app.js` reaches for still exists in `index.html`,
and that every precached file is on disk — the two failures that silently break a PWA.

## Status

- Working: direct browser-to-browser transfers over WebRTC (pairing link/QR, progress,
  received previews), session + QR join with a host, device list, drag/drop/paste send with
  upload progress, themes, offline shell, installable manifest.
- Requires a host: listing real LocalSend devices and sending to them through the host.
- Not attempted: resumable transfers, PIN UI, direct browser→peer upload (see PROTOCOL.md §3),
  TURN relay (very restrictive NATs can block a direct link).
