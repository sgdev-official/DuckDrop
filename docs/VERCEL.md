# Deploy the web companion on Vercel

`apps/web-pwa` is plain static files. The repo-root [`vercel.json`](../vercel.json) declares a
single Vercel **service** (`web`, root `apps/web-pwa`) and routes every public path to it. No
build step, no `outputDirectory`, nothing to configure in the dashboard.

1. Open [vercel.com/new](https://vercel.com/new) and import `sgdev-official/DuckDrop`.
2. Framework preset: **Services** (Vercel reads the services from `vercel.json`).
3. Deploy. Every push to `main` redeploys; no environment variables or secrets are needed.

No service bindings are declared: nothing in this repository calls another service. The `cli`
is an interactive terminal app with no HTTP entrypoint, and `server` is a long-running
`axum` WebSocket signaling server that keeps peer state in process memory. Neither is deployed
here: the Rust function runtime expects a single `vercel_runtime` handler, and instance-pinned
WebSocket connections (capped at 300s on Hobby) would split paired peers across instances.

## What the deployed site can do

Open the URL on two devices:

1. On one device click **Create invite** and show the QR code (or copy the link).
2. On the other device open that link and click **Accept invite**.
3. Copy the answer link back to the first device, paste it, and click **Connect**.
4. Pick files and tap the paired browser. Transfers go directly between the two tabs over a
   WebRTC data channel; the deployment only served the files.

`?demo=1` runs the old simulated flow. A `version.json` beside the app lists the latest release
downloads; both Pages and the release build regenerate it from `app/pubspec.yaml`.
