import { QueryClient } from '@tanstack/solid-query';
import { describe, expect, it, vi } from 'vitest';
import { fakeSession, item } from './fixtures';
import { queryKeys } from './queries';
import { invalidateAfterPlayback, refreshOlderThan } from './refresh';

const session = fakeSession();

describe('invalidateAfterPlayback', () => {
  it('marks the home rows, the item, its show and the show’s lists stale', async () => {
    const client = new QueryClient();
    const keys = [
      queryKeys.resume(session),
      queryKeys.nextUp(session),
      queryKeys.latest(session, 'lib'),
      queryKeys.item(session, 'e1'),
      queryKeys.item(session, 'show'),
      queryKeys.episodes(session, 'show', 'season-1'),
      queryKeys.nextEpisode(session, 'show'),
      queryKeys.item(session, 'other'),
    ];
    for (const key of keys) client.setQueryData(key, [item('x')]);
    await invalidateAfterPlayback(client, session, 'e1', 'show');
    const stale = (key: unknown[]) => client.getQueryState(key)?.isInvalidated;
    expect(keys.slice(0, 7).map(stale)).toEqual([true, true, true, true, true, true, true]);
    expect(stale(queryKeys.item(session, 'other'))).toBe(false);
    client.clear();
  });

  it('a movie: home rows and the item', async () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    await invalidateAfterPlayback(client, session, 'm1');
    expect(spy.mock.calls.map(([f]) => (f as { queryKey: unknown }).queryKey)).toEqual([
      queryKeys.home(session),
      queryKeys.item(session, 'm1'),
    ]);
  });
});

describe('refreshOlderThan', () => {
  it('invalidates only data older than the threshold', () => {
    const client = new QueryClient();
    const now = 100_000;
    client.setQueryData(queryKeys.resume(session), [], { updatedAt: now - 60_000 });
    client.setQueryData(queryKeys.nextUp(session), [], { updatedAt: now - 2_000 });
    expect(refreshOlderThan(client, [queryKeys.home(session)], 10_000, now)).toBe(1);
    expect(client.getQueryState(queryKeys.resume(session))?.isInvalidated).toBe(true);
    expect(client.getQueryState(queryKeys.nextUp(session))?.isInvalidated).toBe(false);
    client.clear();
  });
});
