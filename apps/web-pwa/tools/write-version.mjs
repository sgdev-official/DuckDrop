// Writes apps/web-pwa/version.json from app/pubspec.yaml.
// Run: node tools/write-version.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const repo = 'https://github.com/sgdev-official/DuckDrop';
const pubspec = readFileSync(new URL('../../../app/pubspec.yaml', import.meta.url), 'utf8');
const match = pubspec.match(/^version:\s*([^+\s]+)(?:\+(\d+))?/m);
if (!match) throw new Error('no version in app/pubspec.yaml');

const [, version, build] = match;
const file = `DuckDrop-${version}`;
const latest = `${repo}/releases/latest/download`;

const manifest = {
  name: 'DuckDrop',
  version,
  build: Number(build || 0),
  tag: `v${version}`,
  released: new Date().toISOString().slice(0, 10),
  homepage: repo,
  downloads: {
    windows: `${latest}/${file}-windows-x64.exe`,
    windows_portable: `${latest}/${file}-windows-x64.zip`,
    linux_deb: `${latest}/${file}-linux-x64.deb`,
    linux_tar: `${latest}/${file}-linux-x64.tar.gz`,
    macos: `${latest}/${file}-macos.dmg`,
    macos_zip: `${latest}/${file}-macos.zip`,
    android_arm64: `${latest}/${file}-android-arm64.apk`,
    android_armv7: `${latest}/${file}-android-armv7.apk`,
    android_x86_64: `${latest}/${file}-android-x86_64.apk`,
    web: `${latest}/${file}-web.zip`,
  },
};

writeFileSync(new URL('../version.json', import.meta.url), JSON.stringify(manifest, null, 2) + '\n');
console.log(`version.json: ${version}+${build || 0}`);
