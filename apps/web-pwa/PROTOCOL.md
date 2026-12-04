# DuckDrop web companion — wire contract

Version: **host protocol 1** · LocalSend protocol **v2.2**

The browser is a first-class peer for *receiving*, and a UI for *sending* through the
DuckDrop core host. That split is not a shortcut — it is forced by what browsers allow:

| Capability | Browser | Core host |
|---|---|---|
| Open multicast socket (224.0.0.167:53317) | ❌ | ✅ |
| Accept inbound TCP / run a server | ❌ | ✅ |
| TLS to a self-signed peer cert | ❌ (untrusted CA) | ✅ |
| Plain-HTTP `download` API (protocol §5) | ✅ | ✅ |
| Generate + trust own cert for `upload` API | ❌ | ✅ |

This is why LocalSend's own protocol says of the download API: *"the unencrypted HTTP
protocol is used because browsers reject self-signed certificates."* We build on exactly
that path instead of pretending the browser can do the HTTPS upload API.

---

## 1. Browser → core host (what a host must implement)

`tools/dev-host.mjs` is a working reference implementation of this section (in-memory,
no LAN) — read it when implementing the real host.

Base path: `/api/host`. All responses JSON unless stated. All requests `no-store`.

Optional auth: header `x-duckdrop-token: <token>` on every call when the host requires one.

| # | Method & path | Body / query | Response |
|---|---|---|---|
| 1 | `GET /info` | – | `{ name, version, protocolVersion: 1, mode?: "host", capabilities: { send, receive, preview, pin } }` |
| 2 | `POST /session` | – | `{ sessionId, joinUrl?, expiresAt?, pin? }` |
| 3 | `GET /session/{id}` | – | same shape; `404` if expired |
| 4 | `GET /peers` | – | `[{ id, alias, deviceType, protocol, download, reachable }]` |
| 5 | `POST /send` | `?peer=&session=&pin=` · `multipart/form-data`, repeated field `file` | `{ accepted, sessionId }` |
| 6 | `GET /incoming` | `?session=` | `[{ fileId, fileName, size, fileType, sha256? }]` |
| 7 | `GET /incoming/blob` | `?session=&fileId=` | raw bytes |
| 8 | `WS /ws` | `?session=` | `{ type: "received", count, total }` |

Rules the host must keep, or the PWA breaks in confusing ways:

1. **`protocolVersion` must be `1`.** The app refuses any other value with a visible error
   instead of half-working.
2. **`/send` is the only place a browser may cause a LAN write.** The host authenticates
   the peer, performs `prepare-upload` + `upload` (protocol §4.1–4.2), and surfaces
   `401/403/409/422` as an HTTP error with the reason in the body.
3. **`joinUrl` must be reachable from the phone**, i.e. the host's LAN address, not
   `localhost`. If omitted the app falls back to its own origin.
4. **`/incoming` metadata must include the exact byte `size`** — the preview cache keys on
   it. A wrong size is not cosmetic: it makes an otherwise-correct cache entry a miss.
5. Transfers are never cached by the service worker; `/api/*` is network-only by design.

## 2. Browser ↔ LocalSend peer (implemented directly)

`LocalSendDirect` speaks protocol §5 against `http://<peer-ip>:<peer-port>`:

- `POST /api/localsend/v2/prepare-download?sessionId=&pin=` → `{ info, sessionId, files }`
- `GET  /api/localsend/v2/download?sessionId=&fileId=` → bytes

Use it when a peer advertises `download: true` and serves plain HTTP. If the peer only
serves HTTPS (the default), the browser cannot pull from it — route through the host.

## 3. Sending from a browser

| Peer mode | Path | Works |
|---|---|---|
| LocalSend, HTTPS only (default) | host `/send` → peer `prepare-upload`/`upload` | ✅ |
| LocalSend, HTTP (`encryption: off`) | direct `prepare-upload` from the page | only if the peer sends CORS headers |
| LocalSend, `download: true` | n/a (that is the receive direction) | – |

Direct browser upload is deliberately **not** wired into the UI: without CORS on the peer it
fails on every real LocalSend install, and a button that always fails is worse than no
button. The transport class is there for when a peer does allow it.

## 4. Known protocol limits (by design, not bugs)

- No UDP discovery from the browser — peers come from the host's `/peers`.
- No resumable transfers; a failed upload restarts the file.
- No PIN entry UI; a PIN-protected peer answers `401` and the host reports it.
- `sha256` is optional in the protocol; when present, a mismatch must surface as `422`.
