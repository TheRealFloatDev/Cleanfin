import {
  getCollectionItems,
  getEpisodes,
  getFavorites,
  getItem,
  getItems,
  getLatestItems,
  getLibraries,
  getLocalTrailers,
  getNextEpisode,
  getNextUp,
  getResumeItems,
  getSeasons,
  getSimilarItems,
  type QueryOptions,
  type Library,
  type MediaItem,
} from '@cleanfin/core';
import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';
import { useActiveSession, type AppSession } from '../session';

/**
 * Typed query hooks over the core library calls. Every key starts with the
 * profile (`session.key(…)` → `['profile', id, …]`), so a profile switch can
 * never show another profile's data, and invalidation can target a profile.
 *
 * All hooks take `enabled`: screens pass their "is on top" accessor, so a
 * covered screen does no network work (an invalidated query refetches when its
 * screen becomes active again).
 */

export const ROW_LIMIT = {
  resume: 24,
  nextUp: 24,
  favorites: 40,
  latest: 20,
  collections: 20,
  similar: 16,
} as const;

/** Query keys. Prefixes are meaningful: `home` groups all home rows, `series/<id>` a show. */
export const queryKeys = {
  libraries: (s: AppSession) => s.key('libraries'),
  home: (s: AppSession) => s.key('home'),
  resume: (s: AppSession) => s.key('home', 'resume'),
  nextUp: (s: AppSession) => s.key('home', 'nextUp'),
  favorites: (s: AppSession) => s.key('home', 'favorites'),
  latest: (s: AppSession, libraryId: string) => s.key('home', 'latest', libraryId),
  collections: (s: AppSession) => s.key('home', 'collections'),
  item: (s: AppSession, itemId: string) => s.key('item', itemId),
  series: (s: AppSession, seriesId: string) => s.key('series', seriesId),
  seasons: (s: AppSession, seriesId: string) => s.key('series', seriesId, 'seasons'),
  episodes: (s: AppSession, seriesId: string, seasonId: string) =>
    s.key('series', seriesId, 'episodes', seasonId),
  nextEpisode: (s: AppSession, seriesId: string) => s.key('series', seriesId, 'next'),
  similar: (s: AppSession, itemId: string) => s.key('similar', itemId),
  collectionItems: (s: AppSession, collectionId: string) => s.key('collection', collectionId),
  /** Local trailers of an item (under the item, so invalidating the item refreshes them). */
  trailers: (s: AppSession, itemId: string) => s.key('item', itemId, 'trailers'),
  /** Optimistic user data of an item whose details are not loaded yet (see `mutations.ts`). */
  userDataOverlay: (s: AppSession, itemId: string) => s.key('overlay', itemId),
};

/**
 * Extra fields for rows built on `/Items` (My List, Collections): the hero
 * shows the focused item's description and genres without a details request.
 */
export const HERO_FIELDS: NonNullable<QueryOptions['fields']> = ['Overview', 'Genres'];

export interface QueryHookOptions {
  /** Default: always. Pass the screen's `isActive` to pause while covered. */
  enabled?: Accessor<boolean>;
}

const on = (options: QueryHookOptions | undefined): boolean => options?.enabled?.() ?? true;

/** Library types that get a "New in …" row. */
export const HOME_LIBRARY_TYPES = ['movies', 'tvshows'] as const;

export function useLibraries(options?: QueryHookOptions): UseQueryResult<Library[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: queryKeys.libraries(s),
    queryFn: ({ signal }) => getLibraries(s, { signal }),
    enabled: on(options),
  }));
}

export function useResumeItems(options?: QueryHookOptions): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: queryKeys.resume(s),
    queryFn: async ({ signal }) =>
      (await getResumeItems(s, { limit: ROW_LIMIT.resume, signal })).items,
    enabled: on(options),
  }));
}

export function useNextUp(options?: QueryHookOptions): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: queryKeys.nextUp(s),
    queryFn: async ({ signal }) => (await getNextUp(s, { limit: ROW_LIMIT.nextUp, signal })).items,
    enabled: on(options),
  }));
}

export function useFavorites(options?: QueryHookOptions): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: queryKeys.favorites(s),
    queryFn: async ({ signal }) =>
      (
        await getFavorites(s, {
          includeItemTypes: ['Movie', 'Series'],
          limit: ROW_LIMIT.favorites,
          fields: HERO_FIELDS,
          signal,
        })
      ).items,
    enabled: on(options),
  }));
}

/**
 * "New in <library>": movies of a movie library; for a show library the
 * server's grouping (several new episodes of a show → the show, a single one
 * → that episode). Filtering a show library by `Series` returns nothing.
 */
export function latestQueryOptions(s: AppSession, library: Library) {
  return {
    queryKey: queryKeys.latest(s, library.id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getLatestItems(s, library.id, {
        limit: ROW_LIMIT.latest,
        ...(library.type === 'movies' ? { includeItemTypes: ['Movie'] as const } : {}),
        signal,
      }),
  };
}

export function useLatestItems(
  library: Accessor<Library>,
  options?: QueryHookOptions,
): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => ({ ...latestQueryOptions(s, library()), enabled: on(options) }));
}

export function useCollections(options?: QueryHookOptions): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: queryKeys.collections(s),
    queryFn: async ({ signal }) =>
      (
        await getItems(s, {
          includeItemTypes: ['BoxSet'],
          sortBy: ['DateCreated', 'SortName'],
          sortOrder: 'Descending',
          limit: ROW_LIMIT.collections,
          fields: HERO_FIELDS,
          signal,
        })
      ).items,
    enabled: on(options),
  }));
}

// ---- Detail -------------------------------------------------------------------------

export function itemQueryOptions(s: AppSession, itemId: string) {
  return {
    queryKey: queryKeys.item(s, itemId),
    queryFn: ({ signal }: { signal: AbortSignal }) => getItem(s, itemId, { signal }),
  };
}

/**
 * Full details. `initial` (the list item the user came from) is shown at once
 * as placeholder; the details replace it when they arrive (or immediately if
 * they were prefetched while the tile had focus).
 */
export function useItemDetails(
  itemId: Accessor<string>,
  initial?: Accessor<MediaItem | undefined>,
  options?: QueryHookOptions,
): UseQueryResult<MediaItem> {
  const s = useActiveSession();
  return useQuery(() => ({
    ...itemQueryOptions(s, itemId()),
    placeholderData: initial?.(),
    enabled: on(options),
  }));
}

export function seasonsQueryOptions(s: AppSession, seriesId: string) {
  return {
    queryKey: queryKeys.seasons(s, seriesId),
    queryFn: ({ signal }: { signal: AbortSignal }) => getSeasons(s, seriesId, { signal }),
  };
}

export function useSeasons(
  seriesId: Accessor<string | undefined>,
  options?: QueryHookOptions,
): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => {
    const id = seriesId() ?? '';
    return { ...seasonsQueryOptions(s, id), enabled: id !== '' && on(options) };
  });
}

export function episodesQueryOptions(s: AppSession, seriesId: string, seasonId: string) {
  return {
    queryKey: queryKeys.episodes(s, seriesId, seasonId),
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      (await getEpisodes(s, seriesId, { seasonId, signal })).items,
  };
}

export function useEpisodes(
  seriesId: Accessor<string | undefined>,
  seasonId: Accessor<string | undefined>,
  options?: QueryHookOptions,
): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => {
    const series = seriesId() ?? '';
    const season = seasonId() ?? '';
    return {
      ...episodesQueryOptions(s, series, season),
      enabled: series !== '' && season !== '' && on(options),
    };
  });
}

export function nextEpisodeQueryOptions(s: AppSession, seriesId: string) {
  return {
    queryKey: queryKeys.nextEpisode(s, seriesId),
    // `null` (not undefined): TanStack does not allow undefined data.
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      (await getNextEpisode(s, seriesId, { signal })) ?? null,
  };
}

/** The episode the series' main action plays (in progress → next up → first regular episode). */
export function useNextEpisode(
  seriesId: Accessor<string | undefined>,
  options?: QueryHookOptions,
): UseQueryResult<MediaItem | null> {
  const s = useActiveSession();
  return useQuery(() => {
    const id = seriesId() ?? '';
    return { ...nextEpisodeQueryOptions(s, id), enabled: id !== '' && on(options) };
  });
}

export function useSimilarItems(
  itemId: Accessor<string>,
  options?: QueryHookOptions,
): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: queryKeys.similar(s, itemId()),
    queryFn: ({ signal }) => getSimilarItems(s, itemId(), { limit: ROW_LIMIT.similar, signal }),
    enabled: on(options),
  }));
}

export function useCollectionItems(
  collectionId: Accessor<string | undefined>,
  options?: QueryHookOptions,
): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => {
    const id = collectionId() ?? '';
    return {
      queryKey: queryKeys.collectionItems(s, id),
      queryFn: async ({ signal }) => (await getCollectionItems(s, id, { signal })).items,
      enabled: id !== '' && on(options),
    };
  });
}

/** Local trailers of an item (`itemId` undefined: none expected, nothing is fetched). */
export function useLocalTrailers(
  itemId: Accessor<string | undefined>,
  options?: QueryHookOptions,
): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => {
    const id = itemId() ?? '';
    return {
      queryKey: queryKeys.trailers(s, id),
      queryFn: ({ signal }) => getLocalTrailers(s, id, { signal }),
      enabled: id !== '' && on(options),
    };
  });
}

/** What OK on a focused tile opens – the only thing worth prefetching. */
export interface PrefetchTarget {
  /** The item whose detail page opens (for an episode in "New in …": its show). */
  readonly itemId: string;
  /** A show's page also needs its next episode, its seasons and that season's episodes. */
  readonly isSeries: boolean;
}

/** Bookkeeping of one prefetch: the query keys it started, and whether it was stopped. */
export interface PrefetchControl {
  readonly keys: unknown[][];
  stopped: boolean;
}

/**
 * Prefetches what the detail page of `target` loads first (no-op for data
 * that is fresh in the cache). Records the keys it starts in `control`, so a
 * caller can cancel them; follow-up requests are skipped once
 * `control.stopped` is set.
 */
export function prefetchDetail(
  client: QueryClient,
  s: AppSession,
  target: PrefetchTarget,
  control: PrefetchControl = { keys: [], stopped: false },
): Promise<void> {
  const run = <T>(options: {
    queryKey: unknown[];
    queryFn: (context: { signal: AbortSignal }) => Promise<T>;
  }): Promise<T | undefined> => {
    control.keys.push(options.queryKey);
    // Errors are ignored here: the screen's own query retries and shows them.
    return client.query(options).catch(() => undefined);
  };
  const tasks: Promise<unknown>[] = [run(itemQueryOptions(s, target.itemId))];
  if (target.isSeries) {
    tasks.push(
      run(nextEpisodeQueryOptions(s, target.itemId)).then((next) =>
        next?.seasonId && !control.stopped
          ? run(episodesQueryOptions(s, target.itemId, next.seasonId))
          : undefined,
      ),
      run(seasonsQueryOptions(s, target.itemId)),
    );
  }
  return Promise.all(tasks).then(() => undefined);
}
