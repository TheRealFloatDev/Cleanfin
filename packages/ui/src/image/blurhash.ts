import { Lru } from '../util/lru';

/**
 * Compact BlurHash decoder (https://blurha.sh, MIT algorithm). Produces RGBA
 * pixels for a tiny canvas; the canvas is then scaled up by CSS. Jellyfin
 * delivers BlurHashes per image tag in `ImageBlurHashes`.
 */

const DIGITS =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

const DIGIT_VALUE: Record<string, number> = {};
for (let i = 0; i < DIGITS.length; i++) DIGIT_VALUE[DIGITS.charAt(i)] = i;

export class BlurhashError extends Error {
  override name = 'BlurhashError';
}

export function decode83(str: string, start = 0, end = str.length): number {
  let value = 0;
  for (let i = start; i < end; i++) {
    const digit = DIGIT_VALUE[str.charAt(i)];
    if (digit === undefined)
      throw new BlurhashError(`Invalid BlurHash character "${str.charAt(i)}"`);
    value = value * 83 + digit;
  }
  return value;
}

function sRGBToLinear(value: number): number {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSRGB(value: number): number {
  const v = value < 0 ? 0 : value > 1 ? 1 : value;
  return v <= 0.0031308
    ? Math.trunc(v * 12.92 * 255 + 0.5)
    : Math.trunc((1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255 + 0.5);
}

function signPow(value: number, exp: number): number {
  return (value < 0 ? -1 : 1) * Math.pow(Math.abs(value), exp);
}

/** Number of components encoded in a hash, or throws if the hash is malformed. */
export function blurhashComponents(hash: string): { x: number; y: number } {
  if (hash.length < 6) throw new BlurhashError('BlurHash too short');
  const sizeFlag = decode83(hash, 0, 1);
  const y = Math.floor(sizeFlag / 9) + 1;
  const x = (sizeFlag % 9) + 1;
  if (hash.length !== 4 + 2 * x * y) {
    throw new BlurhashError(`BlurHash length ${hash.length} does not match ${x}×${y} components`);
  }
  return { x, y };
}

export function isValidBlurhash(hash: string): boolean {
  try {
    blurhashComponents(hash);
    decode83(hash);
    return true;
  } catch {
    return false;
  }
}

/** Average colour of a hash as `[r, g, b]` (0–255), e.g. for a plain placeholder fill. */
export function blurhashAverage(hash: string): [number, number, number] {
  const dc = decode83(hash, 2, 6);
  return [dc >> 16, (dc >> 8) & 255, dc & 255];
}

/** Decodes to RGBA pixels (`width × height × 4`). `punch` boosts contrast. */
export function decodeBlurhash(
  hash: string,
  width: number,
  height: number,
  punch = 1,
): Uint8ClampedArray {
  const { x: numX, y: numY } = blurhashComponents(hash);
  const maxValue = ((decode83(hash, 1, 2) + 1) / 166) * punch;

  const count = numX * numY;
  const colors = new Float64Array(count * 3);
  const dc = decode83(hash, 2, 6);
  colors[0] = sRGBToLinear(dc >> 16);
  colors[1] = sRGBToLinear((dc >> 8) & 255);
  colors[2] = sRGBToLinear(dc & 255);
  for (let i = 1; i < count; i++) {
    const value = decode83(hash, 4 + i * 2, 6 + i * 2);
    colors[i * 3] = signPow((Math.floor(value / 361) - 9) / 9, 2) * maxValue;
    colors[i * 3 + 1] = signPow(((Math.floor(value / 19) % 19) - 9) / 9, 2) * maxValue;
    colors[i * 3 + 2] = signPow(((value % 19) - 9) / 9, 2) * maxValue;
  }

  // Cosine tables: cosX[x * numX + i], cosY[y * numY + j].
  const cosX = new Float64Array(width * numX);
  for (let x = 0; x < width; x++) {
    for (let i = 0; i < numX; i++) cosX[x * numX + i] = Math.cos((Math.PI * x * i) / width);
  }
  const cosY = new Float64Array(height * numY);
  for (let y = 0; y < height; y++) {
    for (let j = 0; j < numY; j++) cosY[y * numY + j] = Math.cos((Math.PI * y * j) / height);
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < numY; j++) {
        const cy = cosY[y * numY + j] ?? 0;
        for (let i = 0; i < numX; i++) {
          const basis = (cosX[x * numX + i] ?? 0) * cy;
          const c = (i + j * numX) * 3;
          r += (colors[c] ?? 0) * basis;
          g += (colors[c + 1] ?? 0) * basis;
          b += (colors[c + 2] ?? 0) * basis;
        }
      }
      const p = 4 * (x + y * width);
      pixels[p] = linearToSRGB(r);
      pixels[p + 1] = linearToSRGB(g);
      pixels[p + 2] = linearToSRGB(b);
      pixels[p + 3] = 255;
    }
  }
  return pixels;
}

const cache = new Lru<string, Uint8ClampedArray>(160);

/** Cached decode; identical hash + size is decoded once. Returns null for invalid hashes. */
export function decodeBlurhashCached(
  hash: string,
  width: number,
  height: number,
): Uint8ClampedArray | null {
  const key = `${hash}|${width}x${height}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const pixels = decodeBlurhash(hash, width, height);
    cache.set(key, pixels);
    return pixels;
  } catch {
    return null;
  }
}

/** Placeholder canvas size for a display box: ≤ 32 px on the long side. */
export function placeholderSize(width: number, height: number, max = 32): [number, number] {
  if (width <= 0 || height <= 0) return [max, max];
  const ratio = width / height;
  return ratio >= 1
    ? [max, Math.max(1, Math.round(max / ratio))]
    : [Math.max(1, Math.round(max * ratio)), max];
}

/** Test hook. */
export function clearBlurhashCache(): void {
  cache.clear();
}
