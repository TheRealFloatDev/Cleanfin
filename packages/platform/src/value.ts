import type { Subscribable } from './types';

/** A {@link Subscribable} the owner can write to. */
export interface WritableValue<T> extends Subscribable<T> {
  /** Sets the value; listeners are notified only if it changed (`Object.is`). */
  set(value: T): void;
}

/** Creates a minimal observable value (no framework dependency). */
export function createValue<T>(initial: T): WritableValue<T> {
  let current = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => current,
    set(value) {
      if (Object.is(value, current)) return;
      current = value;
      // Copy so listeners may unsubscribe while being notified.
      for (const listener of Array.from(listeners)) listener(value);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Read-only view of a value (hides `set` from consumers). */
export function readOnly<T>(value: Subscribable<T>): Subscribable<T> {
  return {
    get: () => value.get(),
    subscribe: (listener) => value.subscribe(listener),
  };
}

/** Collects teardown functions, run once by `dispose()`. */
export class Disposer {
  private readonly fns: (() => void)[] = [];

  add(fn: () => void): void {
    this.fns.push(fn);
  }

  /** Adds an event listener and registers its removal. */
  listen(
    target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
    type: string,
    handler: (event: Event) => void,
    capture = false,
  ): void {
    target.addEventListener(type, handler, capture);
    this.add(() => {
      target.removeEventListener(type, handler, capture);
    });
  }

  dispose(): void {
    for (const fn of this.fns.splice(0)) fn();
  }
}
