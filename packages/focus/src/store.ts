import type { Subscribable } from './types';

/** A minimal writable `Subscribable`. Listeners fire only on actual changes. */
export interface Store<T> extends Subscribable<T> {
  set(value: T): void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((listener) => {
        listener(next);
      });
    },
  };
}
