import { beforeEach, describe, expect, it } from 'vitest';
import { createWebStorage, probeLocalStorage, type StorageBackend } from './storage';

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
    const storage = createWebStorage(probeLocalStorage(window), 'test:');
    storage.set('a', '1');
    expect(localStorage.getItem('test:a')).toBe('1');
    expect(storage.get('a')).toBe('1');
    expect(storage.get('missing')).toBeNull();
    storage.remove('a');
    expect(localStorage.getItem('test:a')).toBeNull();
    expect(storage.persistent).toBe(true);
  });

  it('uses the default prefix', () => {
    createWebStorage(probeLocalStorage(window)).set('x', 'y');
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

describe('probeLocalStorage', () => {
  it('returns null when localStorage access throws', () => {
    const win = {
      get localStorage(): Storage {
        throw new Error('SecurityError');
      },
    };
    expect(probeLocalStorage(win)).toBeNull();
  });

  it('returns null when a write throws', () => {
    const throwing = {
      setItem() {
        throw new Error('QuotaExceededError');
      },
      removeItem() {
        // no-op
      },
      getItem: () => null,
    } as unknown as Storage;
    expect(probeLocalStorage({ localStorage: throwing })).toBeNull();
  });

  it('returns null without window', () => {
    expect(probeLocalStorage(undefined)).toBeNull();
  });
});
