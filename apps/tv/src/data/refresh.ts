import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/solid-query';
import { onScreenActivate, onScreenDeactivate } from '../router';
import { useActiveSession, type AppSession } from '../session';
import { queryKeys } from './queries';

/**
 * Freshness after changes made elsewhere (playback, another client). Queries
 * stay fresh for minutes (`QUERY_DEFAULTS.staleTime`), so without these the
 * rows and pages would show positions and watched states from before.
 */

/**
 * Marks everything that playback of `itemId` changes as stale: the home rows
 * (Continue Watching, Up Next and the others with their progress bars and
 * watched marks), the item's details and – for an episode – its show (details,
 * seasons, episode lists, next episode). Active queries refetch at once,
 * queries of covered screens when their screen is on top again.
 *
 * The player calls this when it closes (see {@link usePlaybackInvalidation}).
 */
export function invalidateAfterPlayback(
  client: Pick<QueryClient, 'invalidateQueries'>,
  session: AppSession,
  itemId: string,
  seriesId?: string,
): Promise<void> {
  const keys: QueryKey[] = [queryKeys.home(session), queryKeys.item(session, itemId)];
  if (seriesId) keys.push(queryKeys.series(session, seriesId), queryKeys.item(session, seriesId));
  return Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey }))).then(
    () => undefined,
  );
}

/**
 * `(itemId, seriesId?) => Promise<void>` bound to the active profile: call it
 * when playback ends or the player closes.
 *
 * ```ts
 * const invalidate = usePlaybackInvalidation();
 * onPlayerClose(() => void invalidate(item.id, item.seriesId));
 * ```
 */
export function usePlaybackInvalidation(): (itemId: string, seriesId?: string) => Promise<void> {
  const client = useQueryClient();
  const session = useActiveSession();
  return (itemId, seriesId) => invalidateAfterPlayback(client, session, itemId, seriesId);
}

/** Data younger than this is not refetched when a screen comes back on top. */
export const RETURN_REFRESH_MIN_AGE_MS = 10_000;

/**
 * Invalidates the queries under `prefixes` whose data is older than
 * `minAgeMs`. Returns how many were invalidated.
 */
export function refreshOlderThan(
  client: QueryClient,
  prefixes: readonly QueryKey[],
  minAgeMs = RETURN_REFRESH_MIN_AGE_MS,
  now = Date.now(),
): number {
  let count = 0;
  const old = (updatedAt: number): boolean => updatedAt > 0 && now - updatedAt > minAgeMs;
  for (const queryKey of prefixes) {
    const matching = client
      .getQueryCache()
      .findAll({ queryKey })
      .filter((query) => old(query.state.dataUpdatedAt));
    if (matching.length === 0) continue;
    count += matching.length;
    void client.invalidateQueries({
      queryKey,
      predicate: (query) => matching.includes(query),
    });
  }
  return count;
}

/**
 * Refreshes a screen's data when it becomes the top screen again after
 * having been covered (not on first mount): queries under `prefixes()` older
 * than {@link RETURN_REFRESH_MIN_AGE_MS} are invalidated. A screen's queries
 * are disabled while it is covered, so they refetch as soon as it is active –
 * after a quick look at a detail page (data still young) nothing is fetched.
 */
export function useRefreshOnReturn(
  prefixes: (session: AppSession) => readonly QueryKey[],
  minAgeMs = RETURN_REFRESH_MIN_AGE_MS,
): void {
  const client = useQueryClient();
  const session = useActiveSession();
  let covered = false;
  onScreenDeactivate(() => {
    covered = true;
  });
  onScreenActivate(() => {
    if (!covered) return;
    covered = false;
    refreshOlderThan(client, prefixes(session), minAgeMs);
  });
}
