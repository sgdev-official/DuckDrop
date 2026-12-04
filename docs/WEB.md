# Web companion

`apps/web-pwa` is a static PWA: no build step, no framework, no CDN. It is the zero-install
side of DuckDrop.

## Run it

```bash
cd apps/web-pwa
node tools/dev-host.mjs      # http://localhost:4571
```

`tools/check.mjs` runs the self-checks used by CI. Any static server also works; without a
host it starts in demo mode.

## Deploy

`.github/workflows/pages.yml` publishes `apps/web-pwa` to GitHub Pages. Enable Pages
(Settings -> Pages -> Source: GitHub Actions) once; the workflow then deploys on every change
to the companion.

All asset paths are relative, so a project site under `/<repo>/` works.

## What works, and what needs a host

The page itself is the UI. Real LAN work needs a DuckDrop host that implements
[`PROTOCOL.md`](../apps/web-pwa/PROTOCOL.md) at `/api/host` (the bundled `tools/dev-host.mjs`
is a reference, in-memory implementation).

Without a host:

* demo transfers, previews, caching, themes, offline shell, and installing the PWA;
* direct downloads from a LocalSend peer that advertises `download: true` and serves plain
  HTTP.

With a host:

* device discovery and sending to LocalSend peers through the host;
* QR/`#join=` sessions and the shared transfer list.

Browsers cannot listen for incoming connections, cannot open the UDP multicast socket, and
reject self-signed HTTPS certificates. That means:

* a browser tab never appears in another device's LocalSend device list;
* a browser tab cannot accept a file pushed by a LocalSend phone;
* HTTPS-only peers must be reached through the host, not directly.

For direct LocalSend transfers in both directions, use the native DuckDrop app.
