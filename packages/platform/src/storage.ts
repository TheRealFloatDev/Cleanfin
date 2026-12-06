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

/** Result of {@link probeLocalStorage}. */
export interface LocalStorageProbe {
  readonly backend: StorageBackend;
  /** `false` if the probe write failed (quota exceeded, Safari private mode). */
  readonly writable: boolean;
}

/**
 * Returns `window.localStorage` if it can at least be read.
 *
 * Accessing the property can throw (blocked cookies, sandboxed iframes): then
 * there is no backend. A failing probe write alone (quota exceeded) does NOT
 * discard the backend: stored values such as the device id and login data
 * must stay readable, otherwise a full storage would create a new device id
 * on every start. Such a backend is reported as not `writable`.
 */
export function probeLocalStorage(
  win: { readonly localStorage?: Storage } | undefined,
): LocalStorageProbe | null {
  if (!win) return null;
  let storage: Storage | undefined;
  try {
    storage = win.localStorage;
  } catch {
    return null;
  }
  if (!storage) return null;
  const probeKey = `${DEFAULT_STORAGE_PREFIX}__probe__`;
  try {
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return { backend: storage, writable: true };
  } catch {
    // Write failed: keep the backend if reading still works.
  }
  try {
    storage.getItem(probeKey);
    return { backend: storage, writable: false };
  } catch {
    return null;
  }
}

export interface WebStorageOptions {
  /**
   * Whether the backend is known to accept writes. `false` starts with
   * `persistent: false`; writes are still attempted (space may be freed).
   * Default `true`.
   */
  readonly writable?: boolean;
}

/**
 * Prefixed key/value storage on top of `localStorage`, falling back to memory.
 *
 * If a write fails (e.g. quota exceeded) the value is kept in an in-memory
 * overlay so reads in this session stay consistent, and `persistent` turns
 * `false`. Reads of other keys still go to the backend.
 */
export function createWebStorage(
  backend: StorageBackend | null,
  prefix: string = DEFAULT_STORAGE_PREFIX,
  options: WebStorageOptions = {},
): WebStorage {
  const overlay = new Map<string, string>();
  let persistent = backend !== null && options.writable !== false;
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

/**
 * {@link createWebStorage} on the window's `localStorage` as probed by
 * {@link probeLocalStorage}: readable even when full, memory-only when blocked.
 */
export function createLocalStorage(
  win: { readonly localStorage?: Storage } | undefined,
  prefix: string = DEFAULT_STORAGE_PREFIX,
): WebStorage {
  const probed = probeLocalStorage(win);
  return createWebStorage(probed?.backend ?? null, prefix, {
    writable: probed?.writable ?? false,
  });
}
