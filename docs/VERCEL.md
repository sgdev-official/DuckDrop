# Deploy the web companion on Vercel

`apps/web-pwa` is plain static files. The repo-root [`vercel.json`](../vercel.json) forces the
**Other** preset (`framework: null`), skips the build, and serves `apps/web-pwa` as the output
directory. Forcing `Other` matters: otherwise Vercel detects the repository's `Cargo.toml` /
Flutter files and tries to build a Rust or Flutter project.

> Vercel **Services** (`services` in `vercel.json`) cannot host a bare static folder — the CLI
> detects it as `@vercel/static` with no build/dev target and fails with
> `DEV_SERVICE_START_FAILED: No dev server available for service "web"`. This repo only has one
> web app, so it uses the normal static preset, not Services. The `cli` is an interactive
> terminal app and `server` is a long-running WebSocket signaling server; neither is a Vercel
> web service.

1. Open [vercel.com/new](https://vercel.com/new) and import `sgdev-official/DuckDrop`.
2. Framework Preset: **Other**. Root Directory: **empty** (repository root). Leave the build
   command empty.
3. Deploy. Every push to `main` redeploys; no environment variables or secrets are needed.

If a project was already created as **Services**, change **Settings → Build and Deployment →
Framework Preset** to **Other**, clear the Root Directory, save, and redeploy (or delete and
re-import). The `vercel.json` supplies the output directory, so no dashboard paths are needed.

## What the deployed site can do

Open the URL on two devices:

1. On one device click **Create invite** and show the QR code (or copy the link).
2. On the other device open that link and click **Accept invite**.
3. Copy the answer link back to the first device, paste it, and click **Connect**.
4. Pick files and tap the paired browser. Transfers go directly between the two tabs over a
   WebRTC data channel; the deployment only served the files.

`?demo=1` runs the old simulated flow. A `version.json` beside the app lists the latest release
downloads; both Pages and the release build regenerate it from `app/pubspec.yaml`.
