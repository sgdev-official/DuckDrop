// Generates the PWA icons (no deps: zlib + a hand-rolled PNG writer).
// Run once: node tools/make-icons.mjs
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.join(import.meta.dirname, '..', 'icons');
const ORANGE = [255, 106, 0];
const BEAK = [214, 74, 0];
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

/* --- tiny PNG encoder --- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = buf => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
function png(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* --- shapes (normalised 0..1) --- */
const inRoundRect = (x, y, r) => {
  if (x < 0 || y < 0 || x > 1 || y > 1) return false;
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const inEllipse = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const inTri = (x, y, [ax, ay], [bx, by], [cx, cy]) => {
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  const a = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
  const b = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
  return a >= 0 && b >= 0 && a + b <= 1;
};

function shade(x, y, { rounded, duckScale }) {
  let color = rounded ? (inRoundRect(x, y, 0.22) ? ORANGE : null) : ORANGE;
  if (!color) return null;

  const s = duckScale;
  const px = (x - 0.5) / s + 0.5;
  const py = (y - 0.52) / s + 0.52;

  const body = inEllipse(px, py, 0.47, 0.63, 0.255, 0.17);
  const head = inCircle(px, py, 0.655, 0.405, 0.135);
  const tail = inTri(px, py, [0.20, 0.52], [0.31, 0.63], [0.215, 0.70]);
  if (body || head || tail) color = WHITE;
  if (inTri(px, py, [0.755, 0.375], [0.75, 0.465], [0.912, 0.418])) color = BEAK;
  if (inCircle(px, py, 0.703, 0.362, 0.023)) color = BLACK;
  return color;
}

function render(size, opts) {
  const SS = 4;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = shade((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size, opts);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      const cover = a / (255 * n);
      buf[i] = cover ? Math.round(r / (n * cover)) : 0;
      buf[i + 1] = cover ? Math.round(g / (n * cover)) : 0;
      buf[i + 2] = cover ? Math.round(b / (n * cover)) : 0;
      buf[i + 3] = Math.round(a / n);
    }
  }
  return png(size, size, buf);
}

fs.mkdirSync(OUT, { recursive: true });
const files = [
  ['icon-192.png', 192, { rounded: true, duckScale: 0.9 }],
  ['icon-512.png', 512, { rounded: true, duckScale: 0.9 }],
  ['icon-maskable-512.png', 512, { rounded: false, duckScale: 0.72 }],
];
for (const [name, size, opts] of files) {
  const bytes = render(size, opts);
  fs.writeFileSync(path.join(OUT, name), bytes);
  console.log(name, size + 'x' + size, bytes.length + ' bytes');
}
