import { normalizeQuery, searchRequest } from './results';

/**
 * Live search without flicker and without stale results (framework-agnostic,
 * unit tested with fake timers):
 *
 * - every change aborts the running request at once (`AbortSignal`) and
 *   restarts the debounce; the request starts after `debounceMs` of rest;
 * - a result is applied only if it belongs to the latest query (a sequence
 *   check on top of the abort, for fetchers that ignore the signal);
 * - while the next result loads, the previous one stays (`loading: true`:
 *   shown dimmed), it is never cleared in between;
 * - recent results are cached: Backspace to an earlier query is instant.
 */

export type SearchStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface SearchSnapshot<R> {
  /** Normalized query the user is at. */
  readonly query: string;
  /** Normalized query `result` belongs to (`''` = none yet / empty query). */
  readonly resultQuery: string;
  /** Last result (kept while the next one loads). `null` for the empty query. */
  readonly result: R | null;
  /** `idle`: empty query; `loading`: a newer result is on its way; `error`: the latest query failed. */
  readonly status: SearchStatus;
}

export interface SearchControllerOptions<R> {
  /** Runs the search for a normalized, non-empty query. Must honour `signal`. */
  fetch: (query: string, signal: AbortSignal) => Promise<R>;
  onChange: (snapshot: SearchSnapshot<R>) => void;
  /** Rest after the last change before the request starts (default 250 ms). */
  debounceMs?: number;
  /** Cached results (default 12 queries). */
  cacheSize?: number;
  setTimeout?: (cb: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export interface SearchController<R> {
  /** The raw text changed (each key press). */
  setQuery(raw: string): void;
  /** Runs the latest query again (after an error), without debounce. */
  retry(): void;
  /** Forget cached results (e.g. after the library changed). */
  clearCache(): void;
  snapshot(): SearchSnapshot<R>;
  dispose(): void;
}

export const SEARCH_DEBOUNCE_MS = 250;

export function createSearchController<R>(
  options: SearchControllerOptions<R>,
): SearchController<R> {
  const debounceMs = options.debounceMs ?? SEARCH_DEBOUNCE_MS;
  const cacheSize = options.cacheSize ?? 12;
  const schedule = options.setTimeout ?? ((cb, ms) => setTimeout(cb, ms));
  const unschedule =
    options.clearTimeout ??
    ((handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    });

  const cache = new Map<string, R>();
  let state: SearchSnapshot<R> = { query: '', resultQuery: '', result: null, status: 'idle' };
  let timer: unknown;
  let controller: AbortController | undefined;
  let seq = 0;
  let disposed = false;

  const set = (next: SearchSnapshot<R>): void => {
    state = next;
    options.onChange(next);
  };

  const remember = (query: string, result: R): void => {
    cache.delete(query);
    cache.set(query, result);
    while (cache.size > cacheSize) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  const cancel = (): void => {
    if (timer !== undefined) unschedule(timer);
    timer = undefined;
    controller?.abort();
    controller = undefined;
  };

  const run = (query: string): void => {
    timer = undefined;
    const own = ++seq;
    const abort = new AbortController();
    controller = abort;
    let promise: Promise<R>;
    try {
      promise = options.fetch(query, abort.signal);
    } catch (error) {
      promise = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    promise.then(
      (result) => {
        if (disposed || own !== seq || abort.signal.aborted) return;
        controller = undefined;
        remember(query, result);
        set({ query, resultQuery: query, result, status: 'ready' });
      },
      () => {
        if (disposed || own !== seq || abort.signal.aborted) return;
        controller = undefined;
        set({ ...state, status: 'error' });
      },
    );
  };

  const go = (query: string, debounce: boolean): void => {
    cancel();
    seq++; // whatever is still on its way is stale now
    if (searchRequest(query) === null) {
      set({ query: '', resultQuery: '', result: null, status: 'idle' });
      return;
    }
    const cached = cache.get(query);
    if (cached !== undefined) {
      remember(query, cached);
      set({ query, resultQuery: query, result: cached, status: 'ready' });
      return;
    }
    set({ ...state, query, status: 'loading' });
    if (debounce) {
      timer = schedule(() => {
        run(query);
      }, debounceMs);
    } else {
      run(query);
    }
  };

  return {
    setQuery(raw) {
      if (disposed) return;
      const query = normalizeQuery(raw);
      if (query === state.query && state.status !== 'error') return;
      go(query, true);
    },
    retry() {
      if (disposed || state.query === '') return;
      go(state.query, false);
    },
    clearCache() {
      cache.clear();
    },
    snapshot: () => state,
    dispose() {
      disposed = true;
      cancel();
    },
  };
}
