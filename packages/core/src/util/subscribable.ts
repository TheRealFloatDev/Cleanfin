/**
 * A framework-agnostic observable value.
 *
 * `subscribe` returns an unsubscribe function and does NOT call the listener
 * immediately; read the current value with `get()`. Structurally identical to
 * `Subscribable<T>` in `@cleanfin/platform` (core must not import it).
 */
export interface Subscribable<T> {
  get(): T;
  subscribe(listener: (value: T) => void): () => void;
}

/** Minimal listener set used to implement {@link Subscribable}. */
export class Emitter<T> {
  private listeners: ((value: T) => void)[] = [];

  subscribe(listener: (value: T) => void): () => void {
    // Wrap so the same function can be subscribed twice and removed individually.
    const entry = (value: T): void => {
      listener(value);
    };
    this.listeners = [...this.listeners, entry];
    return () => {
      this.listeners = this.listeners.filter((l) => l !== entry);
    };
  }

  emit(value: T): void {
    // Snapshot: listeners may unsubscribe while being notified.
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (error) {
        console.error('[cleanfin/core] listener failed', error);
      }
    }
  }
}
