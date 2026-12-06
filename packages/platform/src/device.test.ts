import { describe, expect, it } from 'vitest';
import {
  chromiumMajorVersion,
  DEVICE_ID_KEY,
  deviceNameFromUserAgent,
  fnv1a64,
  generateDeviceId,
  loadOrCreateDeviceId,
} from './device';
import { createWebStorage } from './storage';

describe('generateDeviceId', () => {
  it('produces 128-bit hex ids with a prefix', () => {
    const id = generateDeviceId(crypto);
    expect(id).toMatch(/^cf-[0-9a-f]{32}$/);
    expect(generateDeviceId(crypto)).not.toBe(id);
  });

  it('falls back to Math.random without crypto', () => {
    expect(generateDeviceId(null)).toMatch(/^cf-[0-9a-f]{32}$/);
    const broken = {
      getRandomValues: () => {
        throw new Error('nope');
      },
    } as unknown as Crypto;
    expect(generateDeviceId(broken)).toMatch(/^cf-[0-9a-f]{32}$/);
  });
});

describe('loadOrCreateDeviceId', () => {
  it('creates once and is stable afterwards', async () => {
    const storage = createWebStorage(null);
    let created = 0;
    const create = () => `cf-${String(++created).padStart(32, '0')}`;
    const first = await loadOrCreateDeviceId(storage, create);
    const second = await loadOrCreateDeviceId(storage, create);
    expect(second).toBe(first);
    expect(created).toBe(1);
    expect(storage.get(DEVICE_ID_KEY)).toBe(first);
  });

  it('prefers an id stored while the new one was being created', async () => {
    const storage = createWebStorage(null);
    const id = await loadOrCreateDeviceId(storage, async () => {
      await Promise.resolve();
      // Another caller (e.g. a second adapter instance) stored an id meanwhile.
      storage.set(DEVICE_ID_KEY, 'cf-stored-meanwhile');
      return 'cf-created-late';
    });
    expect(id).toBe('cf-stored-meanwhile');
    expect(storage.get(DEVICE_ID_KEY)).toBe('cf-stored-meanwhile');
  });

  it('replaces a corrupt stored id', async () => {
    const storage = createWebStorage(null);
    storage.set(DEVICE_ID_KEY, 'x');
    expect(await loadOrCreateDeviceId(storage, () => 'cf-0123456789')).toBe('cf-0123456789');
  });
});

describe('fnv1a64', () => {
  it('matches the reference vectors', () => {
    expect(fnv1a64('')).toBe('cbf29ce484222325');
    expect(fnv1a64('a')).toBe('af63dc4c8601ec8c');
    expect(fnv1a64('foobar')).toBe('85944171f73967e8');
  });
});

describe('deviceNameFromUserAgent', () => {
  it.each([
    [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Chrome on Linux',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'Edge on Windows',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      'Safari on macOS',
    ],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox on Linux'],
    ['something else', 'Browser'],
  ])('%s → %s', (ua, name) => {
    expect(deviceNameFromUserAgent(ua)).toBe(name);
  });
});

describe('chromiumMajorVersion', () => {
  it('extracts the Chrome major', () => {
    expect(chromiumMajorVersion('… Chrome/79.0.3945.79 Safari/537.36 WebAppManager')).toBe(79);
    expect(chromiumMajorVersion('Firefox/133.0')).toBeNull();
  });
});
