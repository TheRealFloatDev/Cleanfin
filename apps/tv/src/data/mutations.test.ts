import type { MediaItem, UserData } from '@cleanfin/core';
import { QueryClient } from '@tanstack/solid-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { episode, fakeSession, item, userData } from './fixtures';
import {
  affects,
  applyOverlay,
  createUserDataActions,
  mapCachedItems,
  type UserDataApi,
  type UserDataOverlay,
} from './mutations';
import { queryKeys } from './queries';

const session = fakeSession();

function setup(api: Partial<UserDataApi> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const calls = {
    setFavorite: vi.fn((_s: unknown, _id: string, value: boolean) =>
      Promise.resolve(userData({ isFavorite: value })),
    ),
    setPlayed: vi.fn((_s: unknown, _id: string, value: boolean) =>
      Promise.resolve(userData({ played: value })),
    ),
  };
  const actions = createUserDataActions(client, session, {
    setFavorite: api.setFavorite ?? calls.setFavorite,
    setPlayed: api.setPlayed ?? calls.setPlayed,
    getUserData: api.getUserData,
  });
  return { client, actions, calls };
}

let clients: QueryClient[] = [];
afterEach(() => {
  for (const c of clients) c.clear();
  clients = [];
});

const ids = (list: unknown): string[] => (list as MediaItem[]).map((i) => i.id);

/** Lets the action pass its (async) cancellation step. */
const flush = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** A promise the test resolves/rejects by hand (to look at the optimistic state). */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('mapCachedItems', () => {
  it('maps single items, lists and pages, keeping references when nothing changed', () => {
    const a = item('a');
    const list = [a, item('b')];
    const same = mapCachedItems(list, (i) => i);
    expect(same).toBe(list);
    const renamed = mapCachedItems({ items: list, total: 2 }, (i) =>
      i.id === 'a' ? { ...i, name: 'A' } : i,
    ) as { items: MediaItem[]; total: number };
    expect(renamed.items[0]?.name).toBe('A');
    expect(renamed.total).toBe(2);
    expect(mapCachedItems(a, (i) => ({ ...i, name: 'x' }))).toMatchObject({ name: 'x' });
    expect(mapCachedItems(null, (i) => i)).toBeNull();
  });
});

describe('affects', () => {
  it('a show covers its episodes, a season its episodes', () => {
    const show = item('show', { kind: 'Series' });
    const season = item('season-1', { kind: 'Season' });
    expect(affects(show, episode('e', 1, 1))).toBe(true);
    expect(affects(season, episode('e', 1, 1))).toBe(true);
    expect(affects(season, episode('e', 2, 1))).toBe(false);
    expect(affects(item('m'), item('n'))).toBe(false);
  });
});

describe('createUserDataActions', () => {
  it('adds to My List optimistically everywhere, then applies the server state', async () => {
    const { client, actions, calls } = setup();
    clients.push(client);
    const movie = item('m', { userData: userData() });
    client.setQueryData(queryKeys.favorites(session), [item('f')]);
    client.setQueryData(queryKeys.latest(session, 'lib'), [movie]);
    client.setQueryData(queryKeys.item(session, 'm'), movie);

    const server = deferred<UserData>();
    calls.setFavorite.mockReturnValueOnce(server.promise);
    const done = actions.setFavorite(movie, true);
    await flush();

    // Optimistic: prepended to My List, flagged in other rows and in the details.
    expect(ids(client.getQueryData(queryKeys.favorites(session)))).toEqual(['m', 'f']);
    const latest = client.getQueryData<MediaItem[]>(queryKeys.latest(session, 'lib'));
    expect(latest?.[0]?.userData?.isFavorite).toBe(true);
    expect(client.getQueryData<MediaItem>(queryKeys.item(session, 'm'))?.userData?.isFavorite).toBe(
      true,
    );

    server.resolve(userData({ isFavorite: true, playCount: 3 }));
    await done;
    expect(calls.setFavorite).toHaveBeenCalledWith(session, 'm', true);
    expect(client.getQueryData<MediaItem>(queryKeys.item(session, 'm'))?.userData?.playCount).toBe(
      3,
    );
  });

  it('rolls every patched query back when the server refuses', async () => {
    const { client, actions, calls } = setup();
    clients.push(client);
    const movie = item('m', { userData: userData({ isFavorite: true }) });
    const favorites = [movie, item('f')];
    client.setQueryData(queryKeys.favorites(session), favorites);
    client.setQueryData(queryKeys.item(session, 'm'), movie);

    const server = deferred<UserData>();
    calls.setFavorite.mockReturnValueOnce(server.promise);
    const done = actions.setFavorite(movie, false);
    await flush();
    expect(ids(client.getQueryData(queryKeys.favorites(session)))).toEqual(['f']);

    server.reject(new Error('offline'));
    await expect(done).rejects.toThrow('offline');
    expect(client.getQueryData(queryKeys.favorites(session))).toEqual(favorites);
    expect(client.getQueryData(queryKeys.item(session, 'm'))).toEqual(movie);
  });

  it('does not put episodes into My List (it lists films and shows)', async () => {
    const { client, actions } = setup();
    clients.push(client);
    client.setQueryData(queryKeys.favorites(session), [item('f')]);
    await actions.setFavorite(episode('e', 1, 1), true);
    expect(ids(client.getQueryData(queryKeys.favorites(session)))).toEqual(['f']);
  });

  it('marking watched drops the item from Continue Watching and flags episodes of a show', async () => {
    const { client, actions, calls } = setup();
    clients.push(client);
    const show = item('show', { kind: 'Series' });
    const e1 = episode('e1', 1, 1, { userData: userData({ positionSeconds: 60 }) });
    const e2 = episode('e2', 1, 2);
    client.setQueryData(queryKeys.resume(session), [e1, item('other')]);
    client.setQueryData(queryKeys.episodes(session, 'show', 'season-1'), [e1, e2]);

    const server = deferred<UserData>();
    calls.setPlayed.mockReturnValueOnce(server.promise);
    const done = actions.setPlayed(show, true);
    await flush();
    expect(ids(client.getQueryData(queryKeys.resume(session)))).toEqual(['other']);
    const episodes = client.getQueryData<MediaItem[]>(
      queryKeys.episodes(session, 'show', 'season-1'),
    );
    expect(episodes?.map((e) => [e.userData?.played, e.userData?.positionSeconds])).toEqual([
      [true, 0],
      [true, 0],
    ]);
    server.resolve(userData({ played: true }));
    await done;
  });

  it('invalidates only the dependent queries afterwards', async () => {
    const { client, actions } = setup();
    clients.push(client);
    const spy = vi.spyOn(client, 'invalidateQueries');
    await actions.setPlayed(episode('e', 1, 1), true);
    const keys = spy.mock.calls.map(([filters]) => (filters as { queryKey: unknown }).queryKey);
    expect(keys).toEqual([
      queryKeys.home(session),
      queryKeys.item(session, 'e'),
      session.key('library'),
      queryKeys.series(session, 'show'),
      queryKeys.item(session, 'show'),
    ]);
  });

  describe('overlapping toggles of one item', () => {
    const favoriteOf = (client: QueryClient): boolean | undefined =>
      client.getQueryData<MediaItem>(queryKeys.item(session, 'm1'))?.userData?.isFavorite;

    function overlap(api: Partial<UserDataApi> = {}) {
      const requests: ReturnType<typeof deferred<UserData>>[] = [];
      const ctx = setup({
        setFavorite: () => {
          const next = deferred<UserData>();
          requests.push(next);
          return next.promise;
        },
        ...api,
      });
      clients.push(ctx.client);
      const movie = item('m1', { userData: userData() });
      ctx.client.setQueryData(queryKeys.item(session, 'm1'), movie);
      return { ...ctx, movie, requests };
    }

    it('sends the requests one after the other', async () => {
      const { client, actions, movie, requests } = overlap();
      const first = actions.setFavorite(movie, true);
      await flush();
      const second = actions.setFavorite(
        client.getQueryData<MediaItem>(queryKeys.item(session, 'm1')) ?? movie,
        false,
      );
      await flush();
      expect(favoriteOf(client)).toBe(false); // optimistic: the latest press
      expect(requests).toHaveLength(1); // the second waits for the first
      requests[0]?.resolve(userData({ isFavorite: true }));
      await first;
      expect(favoriteOf(client)).toBe(false); // still the pending guess, no flicker
      expect(requests).toHaveLength(2);
      requests[1]?.resolve(userData({ isFavorite: false }));
      await second;
      expect(favoriteOf(client)).toBe(false);
    });

    it('two failed toggles end in the server state, not an intermediate guess (offline)', async () => {
      const { client, actions, movie, requests } = overlap();
      const first = actions.setFavorite(movie, true).catch(() => 'failed');
      await flush();
      expect(favoriteOf(client)).toBe(true);
      const current = client.getQueryData<MediaItem>(queryKeys.item(session, 'm1')) ?? movie;
      const second = actions.setFavorite(current, false).catch(() => 'failed');
      await flush();
      expect(favoriteOf(client)).toBe(false);

      requests[0]?.reject(new Error('offline'));
      expect(await first).toBe('failed');
      await flush();
      requests[1]?.reject(new Error('offline'));
      expect(await second).toBe('failed');
      // Server unreachable: back to the state before the first press.
      expect(favoriteOf(client)).toBe(false);
    });

    it('reconciles with the server after a failure', async () => {
      const getUserData = vi.fn(() => Promise.resolve(userData({ isFavorite: true })));
      const { client, actions, movie, requests } = overlap({ getUserData });
      const done = actions.setFavorite(movie, true).catch(() => 'failed');
      await flush();
      requests[0]?.reject(new Error('timeout, but the server applied it'));
      expect(await done).toBe('failed');
      expect(getUserData).toHaveBeenCalledWith(session, 'm1');
      expect(favoriteOf(client)).toBe(true);
    });

    it('a failed second toggle after a confirmed first one shows the confirmed state', async () => {
      const getUserData = vi.fn(() => Promise.reject(new Error('offline')));
      const { client, actions, movie, requests } = overlap({ getUserData });
      const first = actions.setFavorite(movie, true);
      await flush();
      const second = actions.setFavorite(
        { ...movie, userData: userData({ isFavorite: true }) },
        false,
      );
      await flush();
      requests[0]?.resolve(userData({ isFavorite: true }));
      await first;
      await flush();
      requests[1]?.reject(new Error('offline'));
      await expect(second).rejects.toThrow('offline');
      expect(favoriteOf(client)).toBe(true);
    });
  });

  describe('while the detail page shows its placeholder', () => {
    it('does not cancel the first load of the details', async () => {
      const { client, actions } = setup();
      clients.push(client);
      const load = deferred<MediaItem>();
      const details = client.query({
        queryKey: queryKeys.item(session, 'm'),
        queryFn: () => load.promise,
      });
      await actions.setFavorite(item('m'), true);
      load.resolve(item('m', { overview: 'Full details' }));
      await expect(details).resolves.toMatchObject({ overview: 'Full details' });
    });

    it('keeps the optimistic state in an overlay the page applies', async () => {
      const { client, actions, calls } = setup();
      clients.push(client);
      const server = deferred<UserData>();
      calls.setFavorite.mockReturnValueOnce(server.promise);
      const listItem = item('m', { userData: userData() });
      const done = actions.setFavorite(listItem, true);
      await flush();
      const overlay = client.getQueryData<UserDataOverlay>(queryKeys.userDataOverlay(session, 'm'));
      expect(overlay?.userData.isFavorite).toBe(true);
      expect(applyOverlay(listItem, overlay)?.userData?.isFavorite).toBe(true);
      // Details fetched after the change win over the overlay.
      expect(applyOverlay(listItem, overlay, (overlay?.at ?? 0) + 1)).toBe(listItem);
      server.resolve(userData({ isFavorite: true, playCount: 4 }));
      await done;
      expect(
        client.getQueryData<UserDataOverlay>(queryKeys.userDataOverlay(session, 'm'))?.userData
          .playCount,
      ).toBe(4);
    });

    it('a failed change without server state clears the overlay', async () => {
      const { client, actions, calls } = setup();
      clients.push(client);
      calls.setPlayed.mockReturnValueOnce(Promise.reject(new Error('offline')));
      await expect(actions.setPlayed(item('m'), true)).rejects.toThrow('offline');
      expect(client.getQueryData(queryKeys.userDataOverlay(session, 'm'))).toBeNull();
    });
  });
});
