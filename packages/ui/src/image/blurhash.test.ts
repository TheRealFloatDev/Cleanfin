import { decode as referenceDecode, encode as referenceEncode } from 'blurhash';
import { describe, expect, it } from 'vitest';
import {
  BlurhashError,
  blurhashAverage,
  blurhashComponents,
  decode83,
  decodeBlurhash,
  decodeBlurhashCached,
  isValidBlurhash,
  placeholderSize,
} from './blurhash';

// Example hashes from the BlurHash project README.
const KNOWN = [
  'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  'LGF5]+Yk^6#M@-5c,1J5@[or[Q6.',
  'L6PZfSi_.AyE_3t7t7R**0o#DgR4',
  'LKN]Rv%2Tw=w]~RBVZRi};RPxuwH',
];

function maxDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return max;
}

describe('blurhash', () => {
  it('decodes base83', () => {
    expect(decode83('0')).toBe(0);
    expect(decode83('~')).toBe(82);
    expect(decode83('10')).toBe(83);
    expect(() => decode83('ä')).toThrow(BlurhashError);
  });

  it('reads the component count', () => {
    expect(blurhashComponents('LEHV6nWB2yk8pyo0adR*.7kCMdnj')).toEqual({ x: 4, y: 3 });
    expect(isValidBlurhash('LEHV6nWB2yk8pyo0adR*.7kCMdnj')).toBe(true);
    expect(isValidBlurhash('LEHV6nWB2yk8')).toBe(false);
    expect(isValidBlurhash('')).toBe(false);
  });

  it('reads the average (DC) colour', () => {
    // 'LEHV6n…' encodes a warm brown average.
    const [r, g, b] = blurhashAverage('LEHV6nWB2yk8pyo0adR*.7kCMdnj');
    expect(decode83('LEHV6nWB2yk8pyo0adR*.7kCMdnj', 2, 6)).toBe((r << 16) | (g << 8) | b);
    expect(r).toBeGreaterThan(b);
  });

  it.each(KNOWN)('matches the reference decoder for %s', (hash) => {
    const ours = decodeBlurhash(hash, 32, 24);
    const ref = referenceDecode(hash, 32, 24);
    expect(ours.length).toBe(32 * 24 * 4);
    expect(maxDiff(ours, ref)).toBeLessThanOrEqual(1);
  });

  it('round-trips an encoded gradient', () => {
    const w = 16;
    const h = 16;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        pixels[p] = Math.round((x / (w - 1)) * 255);
        pixels[p + 1] = 40;
        pixels[p + 2] = Math.round((y / (h - 1)) * 255);
        pixels[p + 3] = 255;
      }
    }
    const hash = referenceEncode(pixels, w, h, 4, 4);
    const decoded = decodeBlurhash(hash, w, h);
    expect(maxDiff(decoded, referenceDecode(hash, w, h))).toBeLessThanOrEqual(1);
    // Left edge is bluer/darker red than the right edge.
    expect(decoded[0] ?? 0).toBeLessThan(decoded[(w - 1) * 4] ?? 0);
  });

  it('decodes a uniform colour to that colour', () => {
    const pixels = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 200;
      pixels[i + 1] = 100;
      pixels[i + 2] = 50;
      pixels[i + 3] = 255;
    }
    const decoded = decodeBlurhash(referenceEncode(pixels, 8, 8, 1, 1), 4, 4);
    expect(Array.from(decoded.slice(0, 4))).toEqual([200, 100, 50, 255]);
  });

  it('caches decodes and returns null for invalid hashes', () => {
    const a = decodeBlurhashCached('LEHV6nWB2yk8pyo0adR*.7kCMdnj', 8, 8);
    const b = decodeBlurhashCached('LEHV6nWB2yk8pyo0adR*.7kCMdnj', 8, 8);
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(decodeBlurhashCached('nope', 8, 8)).toBeNull();
  });

  it('sizes placeholders to the display aspect ratio', () => {
    expect(placeholderSize(248, 372)).toEqual([21, 32]);
    expect(placeholderSize(1920, 1080)).toEqual([32, 18]);
    expect(placeholderSize(0, 0)).toEqual([32, 32]);
  });
});
