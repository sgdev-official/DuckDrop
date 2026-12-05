# Releasing DuckDrop

## Version

One source of truth: `version: X.Y.Z+N` in `app/pubspec.yaml`.

If you also use the AppImage/MSIX recipes, update their `version:` fields to the same
`X.Y.Z` — the old upstream consistency check is not part of DuckDrop CI.

## Tag-driven build

```bash
git tag v0.1.0
git push origin v0.1.0
```

`.github/workflows/build.yml` then:

1. builds Android APKs (3 ABIs), a Windows `.exe` installer (plus portable zip),
   a Linux `.deb` (plus tar), a macOS `.dmg` (plus zip), and the web companion;
2. writes `sha256.txt` over all artifacts;
3. creates a GitHub release and attaches everything, if the ref is a `v*` tag.

The web build (and GitHub Pages) also emits `version.json` with the current version and
links to the matching release assets.

Manual runs (`workflow_dispatch`) produce artifacts and `sha256.txt` without a release.

## Verifying a build

```bash
sha256sum -c sha256.txt
```

Windows: `Get-FileHash <file> -Algorithm SHA256` and compare with the line for that file.

## Android signing

CI signs release APKs with a generated throwaway key so they install for testing. Before
publishing to a store or distributing a long-lived build:

1. create a keystore and add it as a repository secret;
2. replace the "Signing (generated key)" step in `.github/workflows/build.yml` with a step
   that decodes the secret to `app/android/app/duckdrop-release.jks` and writes
   `app/android/key.properties`.

Treat the keystore as irreplaceable: Android only accepts updates signed by the same key.

## Desktop signing / notarization

CI produces unsigned Windows and macOS builds. Windows SmartScreen and macOS Gatekeeper will
warn on first launch. Signing/notarization needs organization certificates and is intentionally
outside this workflow; the upstream project's old signing workflows were removed because they
referenced LocalSend's own credentials.
