import { AbortedError } from '../http/errors';

/** Throws {@link AbortedError} if `signal` is already aborted. */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new AbortedError();
}

/**
 * Resolves after `ms` milliseconds; rejects with {@link AbortedError} as soon
 * as `signal` aborts. (No `AbortSignal.timeout`/`any` – not in Chromium 79.)
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortedError());
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new AbortedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort);
  });
}

/**
 * Creates an `AbortController` that aborts when any of `signals` aborts.
 * Call `dispose()` when done to detach the listeners.
 */
export function linkSignals(signals: readonly (AbortSignal | undefined)[]): {
  controller: AbortController;
  dispose: () => void;
} {
  const controller = new AbortController();
  const cleanups: (() => void)[] = [];
  for (const signal of signals) {
    if (!signal) continue;
    if (signal.aborted) {
      controller.abort();
      break;
    }
    const onAbort = (): void => {
      controller.abort();
    };
    signal.addEventListener('abort', onAbort);
    cleanups.push(() => {
      signal.removeEventListener('abort', onAbort);
    });
  }
  return {
    controller,
    dispose: () => {
      for (const cleanup of cleanups) cleanup();
    },
  };
}
