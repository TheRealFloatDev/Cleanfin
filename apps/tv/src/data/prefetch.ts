import type { MediaItem } from '@cleanfin/core';
import { imagePreloader } from '@cleanfin/ui';
import { useQueryClient } from '@tanstack/solid-query';
import { onCleanup } from 'solid-js';
import { useActiveSession } from '../session';
import { backdropUrl } from './images';
import { prefetchItem } from './queries';

/** Rest after the (already debounced) focus report before details are fetched. */
export const PREFETCH_DELAY_MS = 150;

export interface DetailPrefetcher {
  /** The focused item changed (call with the settled focus). `undefined` cancels. */
  focus(item: MediaItem | undefined): void;
  cancel(): void;
}

/**
 * Prefetches the details of the item that keeps focus, so the detail page
 * opens with complete data (cast, streams, …) instead of a placeholder, and
 * preloads its backdrop so the shared-element flight has a picture. Cancels
 * when focus moves on before the delay; never fetches what is fresh in the
 * cache.
 */
export function useDetailPrefetcher(delay = PREFETCH_DELAY_MS): DetailPrefetcher {
  const client = useQueryClient();
  const session = useActiveSession();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };
  onCleanup(cancel);
  return {
    focus: (item) => {
      cancel();
      if (!item) return;
      timer = setTimeout(() => {
        timer = undefined;
        void prefetchItem(client, session, item);
        const backdrop = backdropUrl(session.api, item);
        if (backdrop) imagePreloader.preload(backdrop);
      }, delay);
    },
    cancel,
  };
}
