/**
 * Minimal persistent key/value store used by core (profiles, settings).
 *
 * Synchronous, string values only (localStorage semantics), so it can be
 * backed by `localStorage` on all web platforms. Callers serialise JSON
 * themselves. Core never touches `localStorage` directly; the platform layer
 * provides an object that satisfies this interface structurally.
 */
export interface KeyValueStorage {
  /** Returns the stored value or `null` if the key does not exist. */
  get(key: string): string | null;
  /** Stores `value` under `key`, replacing any previous value. */
  set(key: string, value: string): void;
  /** Removes `key`. No-op if it does not exist. */
  remove(key: string): void;
}
