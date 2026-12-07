// Generates the launcher icons and the splash screen for the TV packages
// (no dependencies): a white "C" ring with round caps on true black, with a
// faint top light like the app's own screens. Grayscale PNGs, deterministic.
//
//   pnpm --filter @cleanfin/webos icons
//
// Writes apps/webos/assets/{icon,largeIcon,splash}.png (webOS: 80×80, 130×130,
// 1920×1080 per LG's appinfo.json reference) and apps/tizen/assets/icon.png
// (512×423, Samsung TV launcher icon).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const apps = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** @param {Buffer} buf */
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {string} type @param {Buffer} data */
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** @param {number} v */
const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** 4×4 Bayer matrix: ordered dithering against banding, compresses well. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Dither offset in [-0.5, 0.5) for pixel (x, y). */
function noise(/** @type {number} */ x, /** @type {number} */ y) {
  return ((BAYER[(y % 4) * 4 + (x % 4)] ?? 0) + 0.5) / 16 - 0.5;
}

/**
 * Signed distance (px) to a ring of mid-radius `r` and stroke `w`, open on the
 * right by the half-angle `gap`, with round caps.
 */
function ringDistance(
  /** @type {number} */ dx,
  /** @type {number} */ dy,
  /** @type {number} */ r,
  /** @type {number} */ w,
  /** @type {number} */ gap,
) {
  const angle = Math.abs(Math.atan2(dy, dx));
  if (angle >= gap) return Math.abs(Math.hypot(dx, dy) - r) - w / 2;
  const capX = r * Math.cos(gap);
  const capY = r * Math.sin(gap) * Math.sign(dy || 1);
  return Math.hypot(dx - capX, dy - capY) - w / 2;
}

/**
 * @param {number} width
 * @param {number} height
 * @param {{ mark: number, glow: number }} opts mark = ring diameter in px;
 *   glow = peak gray level (0–255) of the light from the top edge
 */
function render(width, height, { mark, glow }) {
  const cx = width / 2;
  const cy = height / 2;
  const w = mark * 0.17; // stroke width
  const r = mark / 2 - w / 2;
  const gap = (38 * Math.PI) / 180;
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      // Background: elliptic light from the top centre, falling off to black.
      const gx = (x + 0.5 - cx) / (width * 0.75);
      const gy = (y + 0.5) / (height * 1.1);
      const light = glow * Math.pow(clamp01(1 - Math.hypot(gx, gy)), 2);
      // Mark: analytic anti-aliasing from the distance, slight vertical shading.
      const d = ringDistance(x + 0.5 - cx, y + 0.5 - cy, r, w, gap);
      const coverage = clamp01(0.5 - d);
      const shade = 255 - 22 * clamp01((y + 0.5 - (cy - mark / 2)) / mark);
      const v = light + (shade - light) * coverage;
      raw[y * (width + 1) + 1 + x] = Math.round(
        Math.min(255, Math.max(0, v + (coverage < 1 ? noise(x, y) : 0))),
      );
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type: grayscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** @type {Array<[file: string, width: number, height: number, mark: number, glow: number]>} */
const outputs = [
  ['webos/assets/icon.png', 80, 80, 50, 34],
  ['webos/assets/largeIcon.png', 130, 130, 80, 34],
  ['webos/assets/splash.png', 1920, 1080, 168, 22],
  ['tizen/assets/icon.png', 512, 423, 236, 34],
];
for (const [file, w, h, mark, glow] of outputs) {
  const path = join(apps, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, render(w, h, { mark, glow }));
  console.log(`apps/${file} ${String(w)}x${String(h)}`);
}
