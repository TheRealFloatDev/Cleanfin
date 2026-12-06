// Generates placeholder PNGs for the webOS package (no dependencies):
// a white "C" ring on true black. Re-run with `pnpm --filter @cleanfin/webos icons`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const assets = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');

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

/**
 * Renders a grayscale image: coverage of a ring with a gap facing right.
 * @param {number} width @param {number} height @param {number} ringSize diameter in px
 */
function render(width, height, ringSize) {
  const cx = width / 2;
  const cy = height / 2;
  const outer = ringSize / 2;
  const inner = outer * 0.62;
  const gap = Math.PI / 4; // half-angle of the opening
  const ss = 4; // supersampling
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      let hits = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const dx = x + (sx + 0.5) / ss - cx;
          const dy = y + (sy + 0.5) / ss - cy;
          const r = Math.hypot(dx, dy);
          if (r <= outer && r >= inner && Math.abs(Math.atan2(dy, dx)) > gap) hits++;
        }
      }
      raw[y * (width + 1) + 1 + x] = Math.round((255 * hits) / (ss * ss));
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

mkdirSync(assets, { recursive: true });
/** @type {Array<[name: string, width: number, height: number, ringSize: number]>} */
const outputs = [
  ['icon.png', 80, 80, 56],
  ['largeIcon.png', 130, 130, 92],
  ['splash.png', 1920, 1080, 240],
];
for (const [name, w, h, ring] of outputs) {
  writeFileSync(join(assets, name), render(w, h, ring));
  console.log(`assets/${name} ${String(w)}x${String(h)}`);
}
