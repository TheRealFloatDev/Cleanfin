import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');

function pngSize(file: string): [number, number] {
  const buf = readFileSync(join(root, 'assets', file));
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

/** Decodes an 8-bit RGBA, non-interlaced PNG into its pixels (enough for the launcher icons). */
function decodeRgba(file: string): { width: number; height: number; rgba: Uint8Array } {
  const buf = readFileSync(join(root, 'assets', file));
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  // Bit depth 8, colour type 6 (RGBA), no interlacing.
  expect([buf[24], buf[25], buf[28]]).toEqual([8, 6, 0]);
  const idat: Buffer[] = [];
  for (let pos = 8; pos < buf.length;) {
    const length = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    if (type === 'IDAT') idat.push(buf.subarray(pos + 8, pos + 8 + length));
    pos += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const rgba = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x] ?? 0;
      const a = x >= 4 ? (rgba[y * stride + x - 4] ?? 0) : 0;
      const b = y > 0 ? (rgba[(y - 1) * stride + x] ?? 0) : 0;
      const c = x >= 4 && y > 0 ? (rgba[(y - 1) * stride + x - 4] ?? 0) : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rgba[y * stride + x] = (value + predictor) & 0xff;
    }
  }
  return { width, height, rgba };
}

describe('appinfo.json', () => {
  const appinfo = JSON.parse(readFileSync(join(root, 'appinfo.json'), 'utf8')) as Record<
    string,
    unknown
  >;

  it('has the required webOS fields', () => {
    expect(appinfo).toMatchObject({
      id: 'dev.cleanfin.app',
      type: 'web',
      main: 'index.html',
      resolution: '1920x1080',
      disableBackHistoryAPI: true,
    });
  });

  it('has an x.y.z version without leading zeros', () => {
    expect(appinfo.version).toMatch(/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/);
  });

  it('declares the ACG groups of the Luna calls in packages/platform/src/webos.ts', () => {
    // systemproperty/getSystemInfo → systemconfig.query; sm/deviceid/getIDs → deviceinfo.query
    // (LG ACG guide; enforced from webOS 26/27, ignored by older TVs).
    expect(appinfo.requiredACG).toEqual(['systemconfig.query', 'deviceinfo.query']);
  });

  it('references icons with the expected sizes', () => {
    expect(appinfo.icon).toBe('icon.png');
    expect(appinfo.largeIcon).toBe('largeIcon.png');
    expect(pngSize('icon.png')).toEqual([80, 80]);
    expect(pngSize('largeIcon.png')).toEqual([130, 130]);
    expect(pngSize('splash.png')).toEqual([1920, 1080]);
  });

  it('ships the splash from assets/brand/png (scripts/render-icons.mjs copies it)', () => {
    const brand = join(root, '..', '..', 'assets', 'brand', 'png');
    expect(
      readFileSync(join(root, 'assets', 'splash.png')).equals(
        readFileSync(join(brand, 'splash-1920x1080.png')),
      ),
    ).toBe(true);
    expect(appinfo.splashBackground).toBe('splash.png');
  });

  // The launcher draws the icon centred on a larger tile filled with iconColor
  // (lightened when focused): the icons bring no tile of their own, only the
  // mark on a transparent background (scripts/render-icons.mjs).
  it('fills the launcher tile with iconColor', () => {
    expect(appinfo.iconColor).toBe('#161617');
  });

  it.each([
    ['icon.png', 80],
    ['largeIcon.png', 130],
  ])('%s is the mark on a transparent background', (file, size) => {
    const { width, height, rgba } = decodeRgba(file);
    expect([width, height]).toEqual([size, size]);
    const pixel = (x: number, y: number): number[] => {
      const i = (y * width + x) * 4;
      return Array.from(rgba.subarray(i, i + 4));
    };
    const last = size - 1;
    for (const [x, y] of [
      [0, 0],
      [last, 0],
      [0, last],
      [last, last],
    ] as const) {
      expect(pixel(x, y)[3], `corner ${String(x)},${String(y)}`).toBe(0);
    }
    // No tile: the whole outer ring is transparent.
    for (let i = 0; i < size; i++) {
      for (const [x, y] of [
        [i, 0],
        [i, last],
        [0, i],
        [last, i],
      ] as const) {
        expect(pixel(x, y)[3]).toBe(0);
      }
    }
    // Inside the fin (grid point 256, 330: centre of mass, a little low), opaque and light.
    const view = 288 / 0.62;
    const at = (unit: number, origin: number): number =>
      Math.floor(((unit - (origin - view / 2)) / view) * size);
    const [r, g, b, a] = pixel(at(256, 256), at(330, 268));
    expect(a).toBe(255);
    expect(Math.min(r ?? 0, g ?? 0, b ?? 0)).toBeGreaterThan(180);
  });
});
