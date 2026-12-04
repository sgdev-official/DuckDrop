# Privacy

DuckDrop transfers files directly between devices on your local network. It has no accounts,
no analytics, and no telemetry, and it does not send file contents to any server.

Two optional features contact the internet, and only when you enable them:

* **WebRTC transfers** use the signaling/STUN servers configured in settings (a public
  LocalSend server is the default). Signaling carries connection metadata, not file contents.
* **Checking for updates** requests the release feed of this repository.

Files you send are received by the chosen device only. Settings, device name, and transfer
history stay on your device.

This project is a fork of LocalSend; the upstream privacy policy is at
<https://localsend.org/privacy>.
