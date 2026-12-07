import type { PlatformStorage } from './types';

/** Storage key (before prefixing) of the persisted device id. */
export const DEVICE_ID_KEY = 'deviceId';

const VALID_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** Minimal `Crypto` surface (Chromium 79 has `getRandomValues`, not `randomUUID`). */
export type RandomSource = Pick<Crypto, 'getRandomValues'>;

/** Generates a random 128-bit id as `cf-<32 hex>`. */
export function generateDeviceId(random?: RandomSource | null): string {
  const bytes = new Uint8Array(16);
  let filled = false;
  if (random) {
    try {
      random.getRandomValues(bytes);
      filled = true;
    } catch {
      // Fall through to Math.random.
    }
  }
  if (!filled) {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let hex = '';
  for (const b of bytes) hex += (b < 16 ? '0' : '') + b.toString(16);
  return `cf-${hex}`;
}

/** The stored device id, or `null` if none (or a corrupt one) is stored. */
export function readStoredDeviceId(storage: PlatformStorage): string | null {
  const stored = storage.get(DEVICE_ID_KEY);
  return stored !== null && VALID_ID.test(stored) ? stored : null;
}

/**
 * Returns the persisted device id, or stores and returns a new one.
 *
 * Once stored, the id never changes (Jellyfin binds access tokens to it), so
 * `createId` is only consulted on first run or if the stored value is corrupt.
 * Because `createId` may be asynchronous, the storage is read again afterwards:
 * an id stored in the meantime (another caller/instance) wins over the new one.
 */
export async function loadOrCreateDeviceId(
  storage: PlatformStorage,
  createId: () => string | Promise<string>,
): Promise<string> {
  const stored = readStoredDeviceId(storage);
  if (stored !== null) return stored;
  const id = await createId();
  const storedMeanwhile = readStoredDeviceId(storage);
  if (storedMeanwhile !== null) return storedMeanwhile;
  storage.set(DEVICE_ID_KEY, id);
  return id;
}

/**
 * 64-bit FNV-1a as 16 hex chars. Not cryptographic; used to avoid sending a
 * raw hardware id (LGUDID) to the server while keeping it deterministic.
 */
export function fnv1a64(input: string): string {
  // Two 32-bit halves, since BigInt arithmetic would be overkill here.
  let h1 = 0xcbf29ce4 >>> 0;
  let h0 = 0x84222325 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h0 = (h0 ^ input.charCodeAt(i)) >>> 0;
    // Multiply (h1:h0) by the FNV prime 0x00000100_000001B3.
    const lo = h0 * 0x1b3;
    const hi = h1 * 0x1b3 + h0 * 0x100 + Math.floor(lo / 0x100000000);
    h0 = lo >>> 0;
    h1 = hi >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h0.toString(16).padStart(8, '0');
}

/**
 * Derives a readable device name from a user agent, e.g. `Chrome on Linux`.
 * Order matters: Edge and Opera also contain `Chrome`, Chrome contains `Safari`.
 */
export function deviceNameFromUserAgent(userAgent: string): string {
  const browser = firstMatch(userAgent, BROWSER_PATTERNS) ?? 'Browser';
  const os = firstMatch(userAgent, OS_PATTERNS);
  return os ? `${browser} on ${os}` : browser;
}

const BROWSER_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Firefox\/|FxiOS/, 'Firefox'],
  [/Chromium\//, 'Chromium'],
  [/Chrome\/|CriOS/, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const OS_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Android/, 'Android'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux|X11/, 'Linux'],
];

function firstMatch(
  userAgent: string,
  patterns: readonly (readonly [RegExp, string])[],
): string | undefined {
  return patterns.find(([pattern]) => pattern.test(userAgent))?.[1];
}

/** Major Chromium version from a user agent (`Chrome/79.0…` → 79), or `null`. */
export function chromiumMajorVersion(userAgent: string): number | null {
  const match = /Chrom(?:e|ium)\/(\d+)/.exec(userAgent);
  return match?.[1] ? Number(match[1]) : null;
}
