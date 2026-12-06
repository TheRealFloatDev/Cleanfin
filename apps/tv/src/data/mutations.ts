import { setFavorite, setPlayed, type MediaItem, type UserData } from '@cleanfin/core';
import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/solid-query';
import { useActiveSession, type AppSession } from '../session';
import { queryKeys } from './queries';

/**
 * Favourite / watched mutations with optimistic updates.
 *
 * 1. Running fetches of the profile are cancelled (they would overwrite the
 *    optimistic state with stale data).
 * 2. Every cached query of the profile is patched in place: the item itself
 *    (and, for a show or season, its episodes) wherever it appears – home
 *    rows, details, episode lists. Lists whose membership depends on the
 *    change are adjusted too ("My List" gains/loses the item, "Continue
 *    Watching" drops a finished item).
 * 3. Success: the server's user data replaces the guess. Error: every patched
 *    query is restored exactly (rollback) and the error is rethrown.
 * 4. Settled: home rows, the item and its show are invalidated. Queries of a
 *    covered screen are disabled, so they only refetch once that screen is
 *    active again – no work in the background, fresh rows on return.
 */

type Snapshot = readonly (readonly [QueryKey, unknown])[];

function isMediaItem(value: unknown): value is MediaItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'kind' in value &&
    'images' in value
  );
}

/** Applies `fn` to every MediaItem in a cached value (item, item list or page). Same reference if nothing changed. */
export function mapCachedItems(value: unknown, fn: (item: MediaItem) => MediaItem): unknown {
  if (isMediaItem(value)) return fn(value);
  if (Array.isArray(value)) {
    const entries: readonly unknown[] = value;
    const next = entries.map((entry) => (isMediaItem(entry) ? fn(entry) : entry));
    return next.some((entry, i) => entry !== entries[i]) ? next : value;
  }
  if (typeof value === 'object' && value !== null && 'items' in value) {
    const items = mapCachedItems(value.items, fn);
    return items === value.items ? value : { ...value, items };
  }
  return value;
}

function isItemList(value: unknown): value is MediaItem[] {
  return Array.isArray(value);
}

function withUserData(item: MediaItem, patch: Partial<UserData>): MediaItem {
  const base: UserData = item.userData ?? {
    isFavorite: false,
    played: false,
    playCount: 0,
    positionSeconds: 0,
  };
  return { ...item, userData: { ...base, ...patch } };
}

/** Is `candidate` the item itself, or (for shows/seasons) one of its episodes/seasons? */
export function affects(target: MediaItem, candidate: MediaItem): boolean {
  if (candidate.id === target.id) return true;
  if (target.kind === 'Series') return candidate.seriesId === target.id;
  if (target.kind === 'Season') return candidate.seasonId === target.id;
  return false;
}

/** The parts of a QueryClient used here (tests can pass a real client). */
type Client = Pick<
  QueryClient,
  'cancelQueries' | 'getQueriesData' | 'setQueryData' | 'invalidateQueries' | 'getQueryData'
>;

function patchQueries(
  client: Client,
  prefix: QueryKey,
  update: (key: QueryKey, data: unknown) => unknown,
): Snapshot {
  const snapshot: [QueryKey, unknown][] = [];
  for (const [key, data] of client.getQueriesData({ queryKey: prefix })) {
    if (data === undefined) continue;
    const next = update(key, data);
    if (next !== data) {
      snapshot.push([key, data]);
      client.setQueryData(key, next);
    }
  }
  return snapshot;
}

function restore(client: Client, snapshot: Snapshot): void {
  for (const [key, data] of snapshot) client.setQueryData(key, data);
}

function sameKey(a: QueryKey, b: QueryKey): boolean {
  return a.length === b.length && a.every((part, i) => part === b[i]);
}

export interface UserDataActions {
  /** Adds to / removes from "My List". Rejects (after rollback) on failure. */
  setFavorite(item: MediaItem, value: boolean): Promise<void>;
  /** Marks watched / unwatched (shows and seasons: all their episodes). Rejects after rollback. */
  setPlayed(item: MediaItem, value: boolean): Promise<void>;
}

export interface UserDataApi {
  setFavorite: typeof setFavorite;
  setPlayed: typeof setPlayed;
}

/** Framework-free implementation (testable with a plain QueryClient). */
export function createUserDataActions(
  client: Client,
  session: AppSession,
  api: UserDataApi = { setFavorite, setPlayed },
): UserDataActions {
  const profile = session.key();

  /** Queries whose content depends on the item's user data (cancelled before, invalidated after). */
  const dependents = (item: MediaItem): QueryKey[] => {
    const keys: QueryKey[] = [queryKeys.home(session), queryKeys.item(session, item.id)];
    const seriesId = item.kind === 'Series' ? item.id : item.seriesId;
    if (seriesId) {
      keys.push(queryKeys.series(session, seriesId));
      if (seriesId !== item.id) keys.push(queryKeys.item(session, seriesId));
    }
    return keys;
  };

  const run = async (
    item: MediaItem,
    optimistic: () => Snapshot,
    request: () => Promise<UserData>,
  ): Promise<void> => {
    const keys = dependents(item);
    // Only these: a cancelled first load elsewhere would stay empty (it is not refetched below).
    await Promise.all(keys.map((queryKey) => client.cancelQueries({ queryKey })));
    const snapshot = optimistic();
    try {
      const data = await request();
      patchQueries(client, profile, (_key, value) =>
        mapCachedItems(value, (candidate) =>
          candidate.id === item.id ? { ...candidate, userData: data } : candidate,
        ),
      );
    } catch (error) {
      restore(client, snapshot);
      throw error;
    } finally {
      for (const queryKey of keys) void client.invalidateQueries({ queryKey });
    }
  };

  return {
    setFavorite: (item, value) => {
      const favoritesKey = queryKeys.favorites(session);
      return run(
        item,
        () =>
          patchQueries(client, profile, (key, data) => {
            const patched = mapCachedItems(data, (candidate) =>
              candidate.id === item.id ? withUserData(candidate, { isFavorite: value }) : candidate,
            );
            if (!sameKey(key, favoritesKey) || !isItemList(patched)) return patched;
            const list = patched;
            if (!value) {
              const kept = list.filter((candidate) => candidate.id !== item.id);
              return kept.length === list.length ? patched : kept;
            }
            if (list.some((candidate) => candidate.id === item.id)) return patched;
            if (item.kind !== 'Movie' && item.kind !== 'Series') return patched;
            return [withUserData(item, { isFavorite: true }), ...list];
          }),
        () => api.setFavorite(session, item.id, value),
      );
    },

    setPlayed: (item, value) => {
      const resumeKey = queryKeys.resume(session);
      const patch: Partial<UserData> = value
        ? { played: true, positionSeconds: 0, playedPercentage: undefined, unplayedItemCount: 0 }
        : { played: false, positionSeconds: 0, playedPercentage: undefined };
      return run(
        item,
        () =>
          patchQueries(client, profile, (key, data) => {
            if (value && sameKey(key, resumeKey) && isItemList(data)) {
              const kept = data.filter((candidate) => !affects(item, candidate));
              if (kept.length !== data.length) return kept;
            }
            return mapCachedItems(data, (candidate) =>
              affects(item, candidate) ? withUserData(candidate, patch) : candidate,
            );
          }),
        () => api.setPlayed(session, item.id, value),
      );
    },
  };
}

/** Favourite/watched actions of the active profile. */
export function useUserDataActions(): UserDataActions {
  return createUserDataActions(useQueryClient(), useActiveSession());
}
