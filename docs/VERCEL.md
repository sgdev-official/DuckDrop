# Deploy the web companion on Vercel

`apps/web-pwa` is plain static files. The repo-root [`vercel.json`](../vercel.json) skips the
build and serves that folder, so nothing needs to be configured in the dashboard.

1. Open [vercel.com/new](https://vercel.com/new) and import `sgdev-official/DuckDrop`.
2. Framework preset: **Other**. Leave the build and install commands empty (the config already
   sets them to `null`).
3. Deploy. Every push to `main` redeploys; no environment variables or secrets are needed.

If you set the project **Root Directory** to `apps/web-pwa`, Vercel reads
[`apps/web-pwa/vercel.json`](../apps/web-pwa/vercel.json) instead. That also works and gives
the same result.

## What the deployed site can do

Open the URL on two devices:

1. On one device click **Create invite** and show the QR code (or copy the link).
2. On the other device open that link and click **Accept invite**.
3. Copy the answer link back to the first device, paste it, and click **Connect**.
4. Pick files and tap the paired browser. Transfers go directly between the two tabs over a
   WebRTC data channel; the deployment only served the files.

`?demo=1` runs the old simulated flow. A `version.json` beside the app lists the latest release
downloads; both Pages and the release build regenerate it from `app/pubspec.yaml`.
