import type { PlatformStorage } from './types';

/** Default key prefix so Cleanfin keys never collide with other origins' data on `file://`. */
export const DEFAULT_STORAGE_PREFIX = 'cleanfin:';

/** `PlatformStorage` plus whether values actually survive a restart. */
export interface WebStorage extends PlatformStorage {
  /** `false` when running on the in-memory fallback (storage blocked/missing/full). */
  readonly persistent: boolean;
}

/** Minimal `Storage` surface used here (so tests can inject fakes). */
export type StorageBackend = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Returns `window.localStorage` if it is usable. Accessing the property can
 * throw (blocked cookies, sandboxed iframes) and a write can throw (Safari
 * private mode, quota), so both are probed.
 */
export function probeLocalStorage(
  win: { readonly localStorage?: Storage } | undefined,
): StorageBackend | null {
  if (!win) return null;
  try {
    const storage = win.localStorage;
    if (!storage) return null;
    const probeKey = `${DEFAULT_STORAGE_PREFIX}__probe__`;
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return storage;
  } catch {
    return null;
  }
}

/**
 * Prefixed key/value storage on top of `localStorage`, falling back to memory.
 *
 * If a single write fails later (e.g. quota exceeded) the value is kept in an
 * in-memory overlay so reads in this session stay consistent, and
 * `persistent` turns `false`.
 */
export function createWebStorage(
  backend: StorageBackend | null,
  prefix: string = DEFAULT_STORAGE_PREFIX,
): WebStorage {
  const overlay = new Map<string, string>();
  let persistent = backend !== null;
  const k = (key: string): string => prefix + key;

  return {
    get persistent() {
      return persistent;
    },
    get(key) {
      const local = overlay.get(key);
      if (local !== undefined) return local;
      if (!backend) return null;
      try {
        return backend.getItem(k(key));
      } catch {
        return null;
      }
    },
    set(key, value) {
      if (backend) {
        try {
          backend.setItem(k(key), value);
          overlay.delete(key);
          return;
        } catch {
          persistent = false;
        }
      }
      overlay.set(key, value);
    },
    remove(key) {
      overlay.delete(key);
      if (!backend) return;
      try {
        backend.removeItem(k(key));
      } catch {
        // Nothing sensible to do; the overlay no longer holds the key either.
      }
    },
  };
}
