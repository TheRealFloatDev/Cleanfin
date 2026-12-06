import type { MediaItem, UserData } from '@cleanfin/core';
import { QueryClient } from '@tanstack/solid-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { episode, fakeSession, item, userData } from './fixtures';
import { affects, createUserDataActions, mapCachedItems, type UserDataApi } from './mutations';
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
      queryKeys.series(session, 'show'),
      queryKeys.item(session, 'show'),
    ]);
  });
});
