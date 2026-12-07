import { getUserData, setFavorite, setPlayed, type MediaItem, type UserData } from '@cleanfin/core';
import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/solid-query';
import { useActiveSession, type AppSession } from '../session';
import { queryKeys } from './queries';

/**
 * Favourite / watched mutations with optimistic updates.
 *
 * 1. Refetches of the dependent queries are cancelled (they would overwrite
 *    the optimistic state with stale data). First loads are left alone – a
 *    detail page that still shows its placeholder keeps loading.
 * 2. Every cached query of the profile is patched in place: the item itself
 *    (and, for a show or season, its episodes) wherever it appears – home
 *    rows, details, episode lists. Lists whose membership depends on the
 *    change are adjusted too ("My List" gains/loses the item, "Continue
 *    Watching" drops a finished item). An item whose details are not in the
 *    cache yet (placeholder) gets an *overlay* (`queryKeys.userDataOverlay`)
 *    the detail page applies until fresher details arrive.
 * 3. Requests for the same item are serialised (pressing OK twice sends
 *    them in order). The server's answer replaces the guess once no further
 *    change of that item is pending. If the last request fails, the state is
 *    reconciled with the server (its current user data); if even that is
 *    unreachable, the last confirmed state – else the state before the first
 *    of the overlapping changes – is restored. The error is rethrown.
 * 4. Settled (nothing pending for the item): home rows, the item and its
 *    show are invalidated. Queries of a covered screen are disabled, so they
 *    only refetch once that screen is active again.
 */

/** Optimistic user data of an item whose details are not loaded (see {@link applyOverlay}). */
export interface UserDataOverlay {
  readonly userData: UserData;
  /** When it was set (`Date.now()`): details fetched later win. */
  readonly at: number;
}

/**
 * The item with its overlay applied – unless `detailsUpdatedAt` (when the
 * shown details were fetched) is newer than the overlay.
 */
export function applyOverlay(
  item: MediaItem | undefined,
  overlay: UserDataOverlay | null | undefined,
  detailsUpdatedAt = 0,
): MediaItem | undefined {
  if (!item || !overlay || detailsUpdatedAt > overlay.at) return item;
  return { ...item, userData: overlay.userData };
}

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

/** Per item: what is pending, and what to fall back to. */
interface Burst {
  /** The serialised request chain. */
  tail: Promise<unknown>;
  pending: number;
  /** Values of patched queries before the first change of the burst. */
  readonly baseline: Map<string, readonly [QueryKey, unknown]>;
  /** Overlay before the burst. */
  readonly baselineOverlay: unknown;
  /** Last user data the server confirmed during the burst. */
  confirmed?: UserData;
}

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
  /** Server state after a failure (optional: without it the previous state is restored). */
  getUserData?: typeof getUserData;
}

/** Framework-free implementation (testable with a plain QueryClient). */
export function createUserDataActions(
  client: Client,
  session: AppSession,
  api: UserDataApi = { setFavorite, setPlayed, getUserData },
): UserDataActions {
  const profile = session.key();

  /** Queries whose content depends on the item's user data (cancelled before, invalidated after). */
  const dependents = (item: MediaItem): QueryKey[] => {
    const keys: QueryKey[] = [
      queryKeys.home(session),
      queryKeys.item(session, item.id),
      // The Movies / TV Shows grids filter by favourite and watched state
      // ("My List", "Unwatched"): their pages in view refetch, the item leaves.
      session.key('library'),
    ];
    const seriesId = item.kind === 'Series' ? item.id : item.seriesId;
    if (seriesId) {
      keys.push(queryKeys.series(session, seriesId));
      if (seriesId !== item.id) keys.push(queryKeys.item(session, seriesId));
    }
    return keys;
  };

  const bursts = new Map<string, Burst>();

  /** The server's user data of the item replaces whatever is cached (and its overlay). */
  const applyServer = (item: MediaItem, data: UserData): void => {
    patchQueries(client, profile, (_key, value) =>
      mapCachedItems(value, (candidate) =>
        candidate.id === item.id ? { ...candidate, userData: data } : candidate,
      ),
    );
    const overlayKey = queryKeys.userDataOverlay(session, item.id);
    if (client.getQueryData(overlayKey) !== undefined) {
      client.setQueryData<UserDataOverlay>(overlayKey, { userData: data, at: Date.now() });
    }
  };

  const reconcile = async (item: MediaItem, burst: Burst): Promise<void> => {
    let data: UserData | undefined;
    try {
      data = api.getUserData ? await api.getUserData(session, item.id) : undefined;
    } catch {
      data = undefined;
    }
    data ??= burst.confirmed;
    if (data) {
      applyServer(item, data);
      return;
    }
    for (const [key, value] of burst.baseline.values()) client.setQueryData(key, value);
    client.setQueryData(queryKeys.userDataOverlay(session, item.id), burst.baselineOverlay ?? null);
  };

  const run = async (
    item: MediaItem,
    optimistic: () => Snapshot,
    overlay: (base: MediaItem) => UserData | undefined,
    request: () => Promise<UserData>,
  ): Promise<void> => {
    const keys = dependents(item);
    const overlayKey = queryKeys.userDataOverlay(session, item.id);
    let burst = bursts.get(item.id);
    if (!burst) {
      burst = {
        tail: Promise.resolve(),
        pending: 0,
        baseline: new Map(),
        baselineOverlay: client.getQueryData(overlayKey),
      };
      bursts.set(item.id, burst);
    }
    const own = burst;
    own.pending += 1;
    // Only refetches: a first load (e.g. details behind a placeholder) keeps running.
    await Promise.all(
      keys.map((queryKey) =>
        client.cancelQueries({ queryKey, predicate: (query) => query.state.data !== undefined }),
      ),
    );
    for (const [key, value] of optimistic()) {
      const id = JSON.stringify(key);
      if (!own.baseline.has(id)) own.baseline.set(id, [key, value]);
    }
    // Details not cached yet (the page shows the list item): an overlay carries the change.
    if (client.getQueryData(queryKeys.item(session, item.id)) === undefined) {
      const current = client.getQueryData<UserDataOverlay>(overlayKey);
      const base = current ? { ...item, userData: current.userData } : item;
      const next = overlay(base);
      if (next)
        client.setQueryData<UserDataOverlay>(overlayKey, { userData: next, at: Date.now() });
    }

    const result = own.tail.then(() => request());
    own.tail = result.catch(() => undefined);
    let failure: { error: unknown } | undefined;
    try {
      const data = await result;
      own.confirmed = data;
      // A later change of the same item is still pending: keep showing its guess.
      if (own.pending === 1) applyServer(item, data);
    } catch (error) {
      failure = { error };
    }
    own.pending -= 1;
    if (own.pending === 0) {
      bursts.delete(item.id);
      if (failure) await reconcile(item, own);
      for (const queryKey of keys) void client.invalidateQueries({ queryKey });
    }
    if (failure) throw failure.error;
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
        (base) => withUserData(base, { isFavorite: value }).userData,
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
        (base) => withUserData(base, patch).userData,
        () => api.setPlayed(session, item.id, value),
      );
    },
  };
}

/** Favourite/watched actions of the active profile. */
export function useUserDataActions(): UserDataActions {
  return createUserDataActions(useQueryClient(), useActiveSession());
}
