# DuckDrop

Local file sharing that already speaks **LocalSend**. A phone or laptop running LocalSend
sees a DuckDrop device on the same network, pairs with it, and sends or receives files with
no extra app. DuckDrop adds its own black-and-orange interface, QR join, and a zero-install
web companion on top of the same wire protocol.

DuckDrop is a fork of [LocalSend](https://github.com/localsend/localsend) (Apache-2.0).
The protocol core is the upstream implementation, so interoperability is not a reimplementation
— it is the same code.

## What is in this repo

```
app/                        Flutter app: Android, iOS, Windows, macOS, Linux
packages/core/              Rust protocol core (discovery, pairing, HTTP transfer, TLS)
packages/localsend_isolates/ Rust <-> Dart bridge (JNI / FFI)
server/                     Signaling server for the internet-transfer mode
cli/                        Command-line client
apps/web-pwa/               Zero-install web companion (PWA, QR join)
support/                    Packaging: MSIX helper, AppImage, Inno Setup, scripts
.github/workflows/          CI + multi-OS release builds + Pages deploy
```

## LocalSend compatibility

DuckDrop uses the LocalSend v2.2 protocol unchanged:

* UDP multicast discovery on `224.0.0.167:53317` (`announce: true` / UDP responses)
* `POST /api/localsend/v2/register` for networks without multicast
* `prepare-upload` -> per-file token -> resumable `upload` -> `cancel`
* reverse `prepare-download` / plain-HTTP `download`
* optional six-digit PIN (`?pin=123456`), one active session, `409` while blocked
* whole-file SHA-256 with `422` on mismatch, `204` when nothing is transferred
* HTTPS fingerprint = TLS certificate SHA-256; HTTP fingerprint = random string

Device type and alias are sent exactly as LocalSend expects. Existing LocalSend users do not
need to change anything to exchange files with DuckDrop on the same LAN.

## Build

Requirements: Flutter **3.41.9**, Rust **1.97.1** (from `rust-toolchain.toml`), and the usual
platform toolchain.

```bash
cd app
flutter pub get
flutter run                 # or: flutter build windows | linux | macos | apk
```

Android needs the NDK; the Rust library is built through `cargokit` during the Flutter build.
Linux needs `clang cmake libgtk-3-dev ninja-build libayatana-appindicator3-dev`.

### GitHub Actions

* `.github/workflows/ci.yml` — `flutter analyze` / `flutter test`, Rust clippy + tests,
  web companion checks.
* `.github/workflows/build.yml` — on a `v*` tag (or manual dispatch) builds:
  * `DuckDrop-<version>-android-arm64.apk`, `-android-armv7.apk`, `-android-x86_64.apk`
  * `DuckDrop-<version>-windows-x64.zip`
  * `DuckDrop-<version>-linux-x64.tar.gz`
  * `DuckDrop-<version>-macos.zip`
  * `DuckDrop-<version>-web.zip`

  Then it writes **`sha256.txt`** over every artifact and attaches the files to the
  GitHub release. Verify a download with `sha256sum -c sha256.txt`.

Android release APKs from CI are signed with a throwaway key so they install. Configure a
real keystore secret before publishing to a store — see [`docs/RELEASING.md`](docs/RELEASING.md).

## Web version

The zero-install companion lives in [`apps/web-pwa`](apps/web-pwa). It is static files, so it
runs from any origin; `.github/workflows/pages.yml` deploys it to GitHub Pages on demand, and
the root `vercel.json` deploys it to Vercel.

What a browser can do:

* **pair two browsers directly** over a WebRTC data channel and transfer files with no app,
  no host, and no server after the page loads (`Create invite` → scan/click the link → paste
  the answer link back);
* download from a LocalSend device that advertises `download: true` over plain HTTP
  (the browser-friendly path in the protocol);
* join a DuckDrop host session by QR or `#join=` link when a host is reachable;
* run the old simulated flow with `?demo=1`.

What it cannot do: a page cannot listen on a socket, so it can never *accept* an inbound
transfer from another phone and never appears in a LocalSend device list. Pairing a browser to
the native app directly is not part of LocalSend either; use the app's own web share page for
that. See [`docs/WEB.md`](docs/WEB.md) and [`docs/VERCEL.md`](docs/VERCEL.md).

## What changed from upstream LocalSend

* Product name, icons, and all user-visible strings rebranded to DuckDrop.
* Application IDs: `dev.duckdrop.app` (Android/iOS/macOS/Linux); Windows binary `duckdrop.exe`.
* Theme: DuckDrop orange (`#FF6B00`) on near-black dark surfaces instead of teal.
* Default autostart/context-menu names.
* Release workflows replaced with DuckDrop's own multi-OS build + `sha256.txt`.
* Upstream store listings, signing pipelines, and sponsorship metadata removed.

Protocol code, wire formats, and compatibility behavior are untouched.

## License and attribution

DuckDrop is licensed under the **Apache License 2.0** (see [`LICENSE`](LICENSE)). It is a
derivative work of LocalSend, Copyright Tien Do Nam and contributors, also Apache-2.0. See
[`NOTICE`](NOTICE).
