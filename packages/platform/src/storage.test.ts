import { beforeEach, describe, expect, it } from 'vitest';
import {
  createLocalStorage,
  createWebStorage,
  probeLocalStorage,
  type StorageBackend,
} from './storage';

function mapBackend(): StorageBackend & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('createWebStorage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('prefixes keys in localStorage', () => {
    const storage = createWebStorage(probeLocalStorage(window)?.backend ?? null, 'test:');
    storage.set('a', '1');
    expect(localStorage.getItem('test:a')).toBe('1');
    expect(storage.get('a')).toBe('1');
    expect(storage.get('missing')).toBeNull();
    storage.remove('a');
    expect(localStorage.getItem('test:a')).toBeNull();
    expect(storage.persistent).toBe(true);
  });

  it('uses the default prefix', () => {
    createLocalStorage(window).set('x', 'y');
    expect(localStorage.getItem('cleanfin:x')).toBe('y');
  });

  it('falls back to memory without a backend', () => {
    const storage = createWebStorage(null);
    expect(storage.persistent).toBe(false);
    storage.set('a', '1');
    expect(storage.get('a')).toBe('1');
    storage.remove('a');
    expect(storage.get('a')).toBeNull();
  });

  it('keeps values in memory when a write fails (quota)', () => {
    const backend = mapBackend();
    backend.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    const storage = createWebStorage(backend);
    storage.set('a', '1');
    expect(storage.get('a')).toBe('1');
    expect(storage.persistent).toBe(false);
  });

  it('returns null when reads throw', () => {
    const backend = mapBackend();
    backend.getItem = () => {
      throw new Error('SecurityError');
    };
    expect(createWebStorage(backend).get('a')).toBeNull();
  });
});

function fullStorage(initial: Record<string, string>): Storage {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem() {
      throw new DOMException('quota', 'QuotaExceededError');
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  } as unknown as Storage;
}

describe('createLocalStorage', () => {
  it('still reads stored values when localStorage is full', () => {
    const storage = createLocalStorage({
      localStorage: fullStorage({ 'cleanfin:deviceId': 'cf-0123456789abcdef' }),
    });
    expect(storage.get('deviceId')).toBe('cf-0123456789abcdef');
    expect(storage.persistent).toBe(false);
    storage.set('token', 'abc'); // kept in the overlay
    expect(storage.get('token')).toBe('abc');
  });

  it('is persistent for a working localStorage', () => {
    localStorage.clear();
    const storage = createLocalStorage(window, 'p:');
    storage.set('a', '1');
    expect(localStorage.getItem('p:a')).toBe('1');
    expect(storage.persistent).toBe(true);
  });

  it('falls back to memory when localStorage is unavailable', () => {
    const storage = createLocalStorage(undefined);
    expect(storage.persistent).toBe(false);
    storage.set('a', '1');
    expect(storage.get('a')).toBe('1');
  });
});

describe('probeLocalStorage', () => {
  it('returns null when localStorage access throws', () => {
    const win = {
      get localStorage(): Storage {
        throw new Error('SecurityError');
      },
    };
    expect(probeLocalStorage(win)).toBeNull();
  });

  it('keeps a full storage for reading when only the write throws (quota)', () => {
    const full = fullStorage({ 'cleanfin:deviceId': 'cf-0123456789abcdef' });
    const probed = probeLocalStorage({ localStorage: full });
    expect(probed?.backend).toBe(full);
    expect(probed?.writable).toBe(false);
  });

  it('returns null when reading throws as well', () => {
    const broken = {
      setItem() {
        throw new Error('SecurityError');
      },
      getItem() {
        throw new Error('SecurityError');
      },
      removeItem() {
        // no-op
      },
    } as unknown as Storage;
    expect(probeLocalStorage({ localStorage: broken })).toBeNull();
  });

  it('returns null without window', () => {
    expect(probeLocalStorage(undefined)).toBeNull();
  });
});
