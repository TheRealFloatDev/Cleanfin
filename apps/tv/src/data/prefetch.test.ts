import * as core from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import { QueryClient, QueryObserver } from '@tanstack/solid-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { episode, fakeSession, item } from './fixtures';
import { createDetailPrefetcher } from './prefetch';
import { queryKeys } from './queries';

/** Requests that hang until aborted, recording their signals. */
const signals = new Map<string, AbortSignal>();
const hang = (name: string, signal: AbortSignal | undefined): Promise<never> =>
  new Promise((_resolve, reject) => {
    if (signal) signals.set(name, signal);
    signal?.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  return {
    ...actual,
    getItem: vi.fn((_s: unknown, id: string, o: { signal?: AbortSignal }) =>
      hang(`item:${id}`, o.signal),
    ),
    getNextEpisode: vi.fn(() => Promise.resolve(episode('e1', 1, 1))),
    getSeasons: vi.fn(() => Promise.resolve([])),
    getEpisodes: vi.fn(() => Promise.resolve({ items: [], totalCount: 0, startIndex: 0 })),
  };
});

const session = fakeSession();
let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  signals.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe('createDetailPrefetcher', () => {
  it('prefetches nothing for tiles that play directly, and only after the focus rests', async () => {
    const prefetcher = createDetailPrefetcher(client, session, 150);
    prefetcher.focus(undefined, episode('e', 1, 1));
    prefetcher.focus({ itemId: 'm1', isSeries: false });
    await vi.advanceTimersByTimeAsync(100);
    expect(core.getItem).not.toHaveBeenCalled();
    prefetcher.focus({ itemId: 'm2', isSeries: false }); // moved on before the delay
    await vi.advanceTimersByTimeAsync(150);
    expect(vi.mocked(core.getItem).mock.calls.map((c) => c[1])).toEqual(['m2']);
  });

  it('a show also loads its next episode, its seasons and that season’s episodes', async () => {
    const prefetcher = createDetailPrefetcher(client, session, 0);
    prefetcher.focus({ itemId: 'show', isSeries: true }, episode('e3', 1, 3));
    await vi.advanceTimersByTimeAsync(1);
    expect(core.getItem).toHaveBeenCalledWith(session, 'show', expect.anything());
    expect(core.getNextEpisode).toHaveBeenCalledWith(session, 'show', expect.anything());
    expect(core.getSeasons).toHaveBeenCalledWith(session, 'show', expect.anything());
    expect(core.getEpisodes).toHaveBeenCalledWith(
      session,
      'show',
      expect.objectContaining({ seasonId: 'season-1' }),
    );
  });

  it('aborts the previous prefetch when focus moves on', async () => {
    const prefetcher = createDetailPrefetcher(client, session, 0);
    prefetcher.focus({ itemId: 'm1', isSeries: false }, item('m1'));
    await vi.advanceTimersByTimeAsync(1);
    expect(signals.get('item:m1')?.aborted).toBe(false);
    prefetcher.focus({ itemId: 'm2', isSeries: false }, item('m2'));
    await vi.advanceTimersByTimeAsync(1);
    expect(signals.get('item:m1')?.aborted).toBe(true);
    expect(signals.get('item:m2')?.aborted).toBe(false);
  });

  it('cancel keeps requests a screen observes meanwhile (the page OK opened)', async () => {
    const prefetcher = createDetailPrefetcher(client, session, 0);
    prefetcher.focus({ itemId: 'm1', isSeries: false }, item('m1'));
    await vi.advanceTimersByTimeAsync(1);
    const observer = new QueryObserver(client, {
      queryKey: queryKeys.item(session, 'm1'),
      queryFn: () => new Promise(() => undefined),
    });
    const unsubscribe = observer.subscribe(() => undefined);
    prefetcher.cancel({ defer: 300 });
    await vi.advanceTimersByTimeAsync(300);
    expect(signals.get('item:m1')?.aborted).toBe(false);
    unsubscribe();

    // Home covered without opening anything: the request is aborted.
    prefetcher.focus({ itemId: 'm2', isSeries: false }, item('m2'));
    await vi.advanceTimersByTimeAsync(1);
    prefetcher.cancel({ defer: 300 });
    await vi.advanceTimersByTimeAsync(300);
    expect(signals.get('item:m2')?.aborted).toBe(true);
  });
});
