import type { MediaItem } from '@cleanfin/core';
import { imagePreloader } from '@cleanfin/ui';
import { useQueryClient, type QueryClient } from '@tanstack/solid-query';
import { onCleanup } from 'solid-js';
import { useActiveSession, type AppSession } from '../session';
import { backdropUrl } from './images';
import { prefetchDetail, type PrefetchControl, type PrefetchTarget } from './queries';

/** Rest after the (already debounced) focus report before details are fetched. */
export const PREFETCH_DELAY_MS = 150;

export type { PrefetchTarget } from './queries';

export interface DetailPrefetcher {
  /**
   * The settled focus changed. `target` is what OK on the tile opens
   * (`undefined`: nothing – e.g. a tile that starts playback directly).
   * `art` is the tile's item: its backdrop is preloaded for the flight.
   * Aborts the previous prefetch.
   */
  focus(target: PrefetchTarget | undefined, art?: MediaItem): void;
  /**
   * Stops the pending/running prefetch. Requests that a screen meanwhile
   * observes (the detail page that just opened) keep running; with `defer`
   * the check waits that long, so a screen pushed by OK can subscribe first.
   */
  cancel(options?: { defer?: number }): void;
}

/** Cancels the prefetch's requests that no screen observes (yet). */
export function abortPrefetch(client: QueryClient, running: PrefetchControl): void {
  running.stopped = true;
  for (const queryKey of running.keys) {
    void client.cancelQueries({
      queryKey,
      exact: true,
      predicate: (query) => query.getObserversCount() === 0,
    });
  }
}

/**
 * Prefetches what OK on the focused tile opens, so the detail page opens
 * with complete data (cast, streams, a show's next episode and its season)
 * instead of a placeholder, and preloads the backdrop so the shared-element
 * flight has a picture. Cancels when focus moves on (before the delay: no
 * request; after it: unobserved requests are aborted); never fetches what is
 * fresh in the cache.
 */
export function createDetailPrefetcher(
  client: QueryClient,
  session: AppSession,
  delay = PREFETCH_DELAY_MS,
): DetailPrefetcher {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: PrefetchControl | undefined;
  const stop = (): void => {
    clearTimeout(timer);
    timer = undefined;
    const current = running;
    running = undefined;
    if (current) abortPrefetch(client, current);
  };
  return {
    focus: (target, art) => {
      stop();
      if (!target) return;
      timer = setTimeout(() => {
        timer = undefined;
        const control: PrefetchControl = { keys: [], stopped: false };
        running = control;
        void prefetchDetail(client, session, target, control).then(() => {
          if (running === control) running = undefined;
        });
        const backdrop = art ? backdropUrl(session.api, art) : undefined;
        if (backdrop) imagePreloader.preload(backdrop);
      }, delay);
    },
    cancel: (options) => {
      clearTimeout(timer);
      timer = undefined;
      const current = running;
      running = undefined;
      if (!current) return;
      current.stopped = true;
      if (options?.defer) {
        setTimeout(() => {
          abortPrefetch(client, current);
        }, options.defer);
      } else {
        abortPrefetch(client, current);
      }
    },
  };
}

/** {@link createDetailPrefetcher} for the calling component (cancelled on cleanup). */
export function useDetailPrefetcher(delay = PREFETCH_DELAY_MS): DetailPrefetcher {
  const prefetcher = createDetailPrefetcher(useQueryClient(), useActiveSession(), delay);
  onCleanup(() => {
    prefetcher.cancel();
  });
  return prefetcher;
}
