import type { Page } from '@cleanfin/core';
import { QueryClient } from '@tanstack/solid-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assembleItems, pagesForRange, PagedList } from './paging';

const PAGE = 10;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

/** `shift` items were inserted at the start of the list (later items move back). */
function pageOf(page: number, total: number, shift = 0): Page<string> {
  const items: string[] = [];
  for (let i = page * PAGE; i < Math.min(total, (page + 1) * PAGE); i++) {
    items.push(i < shift ? `new-${i}` : `item-${i - shift}`);
  }
  return { items, totalCount: total, startIndex: page * PAGE };
}

interface Call {
  page: number;
  signal: AbortSignal;
  resolve: () => void;
  reject: (error: Error) => void;
}

function setup(total = 95, { prefetch = 0 } = {}) {
  const server = { total, shift: 0 };
  // Like the app's defaults: data stays fresh for a while.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } },
  });
  const calls: Call[] = [];
  const onChange = vi.fn();
  const list = new PagedList<string>(client, {
    pageSize: PAGE,
    prefetch,
    key: (page) => ['test', page],
    fetchPage: (page, signal) =>
      new Promise<Page<string>>((resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
        calls.push({
          page,
          signal,
          resolve: () => {
            resolve(pageOf(page, server.total, server.shift));
          },
          reject,
        });
      }),
    onChange,
    getId: (item) => item,
  });
  const answer = async (page: number): Promise<void> => {
    const call = [...calls].reverse().find((c) => c.page === page && !c.signal.aborted);
    if (!call) throw new Error(`no open request for page ${String(page)}`);
    call.resolve();
    await flush();
  };
  return { client, calls, list, onChange, answer, server };
}

let current: ReturnType<typeof setup> | undefined;
afterEach(() => {
  current?.list.dispose();
  current?.client.clear();
  current = undefined;
  vi.useRealTimers();
});

describe('pagesForRange / assembleItems', () => {
  it('covers the range, clamped to the total', () => {
    expect(pagesForRange(0, 9, 10)).toEqual([0]);
    expect(pagesForRange(5, 25, 10)).toEqual([0, 1, 2]);
    expect(pagesForRange(5, 250, 10, 31)).toEqual([0, 1, 2, 3]);
    expect(pagesForRange(0, -1, 10)).toEqual([0]);
    expect(pagesForRange(0, 10, 10, 0)).toEqual([]);
  });

  it('places loaded pages at their positions', () => {
    const pages = new Map([
      [0, pageOf(0, 25)],
      [2, pageOf(2, 25)],
    ]);
    const items = assembleItems(pages, PAGE, 25);
    expect(items).toHaveLength(25);
    expect(items[0]).toBe('item-0');
    expect(items[15]).toBeUndefined();
    expect(items[24]).toBe('item-24');
  });
});

describe('PagedList', () => {
  it('asks for the first page only until the total is known, then for the window', async () => {
    current = setup(95);
    const { list, calls, answer } = current;
    list.setWindow({ first: 0, last: 35 });
    await flush();
    expect(calls.map((c) => c.page)).toEqual([0]);
    expect(list.snapshot().status).toBe('pending');
    await answer(0);
    expect(calls.map((c) => c.page)).toEqual([0, 1, 2, 3]);
    const snap = list.snapshot();
    expect(snap.total).toBe(95);
    expect(snap.status).toBe('success');
    expect(snap.items).toHaveLength(10);
    await answer(1);
    await answer(3);
    const later = list.snapshot();
    expect(later.items).toHaveLength(40);
    expect(later.items[25]).toBeUndefined();
    expect(later.items[35]).toBe('item-35');
  });

  it('loads `prefetch` items beyond the window', async () => {
    current = setup(95, { prefetch: 15 });
    const { list, calls, answer } = current;
    list.setWindow({ first: 0, last: 9 });
    await flush();
    await answer(0);
    expect(calls.map((c) => c.page)).toEqual([0, 1, 2]);
  });

  it('cancels pages that leave the window before they answered; keeps loaded ones without refetching', async () => {
    current = setup(95);
    const { list, calls, answer } = current;
    list.setWindow({ first: 0, last: 9 });
    await flush();
    await answer(0);
    list.setWindow({ first: 20, last: 29 });
    await flush();
    const page2 = calls.find((c) => c.page === 2);
    expect(page2?.signal.aborted).toBe(false);
    // Moved on before page 2 answered: cancelled and no longer observed.
    list.setWindow({ first: 60, last: 69 });
    await flush();
    expect(page2?.signal.aborted).toBe(true);
    expect(list.snapshot().observed).toEqual([0, 6]);
    await answer(6);
    // Back to the start: page 0 is still there, no new request for it.
    const before = calls.length;
    list.setWindow({ first: 0, last: 9 });
    await flush();
    expect(calls.length).toBe(before);
    expect(list.snapshot().items[0]).toBe('item-0');
    expect(list.snapshot().items[65]).toBe('item-65');
  });

  it('returns the same items array while nothing changed (no re-render)', async () => {
    current = setup(95);
    const { list, answer } = current;
    list.setWindow({ first: 0, last: 9 });
    await flush();
    await answer(0);
    const a = list.snapshot().items;
    list.setWindow({ first: 0, last: 5 });
    await flush();
    expect(list.snapshot().items).toBe(a);
  });

  it('pauses while disabled and resumes', async () => {
    current = setup(95);
    const { list, calls, answer } = current;
    list.setWindow({ first: 0, last: 9 });
    await flush();
    await answer(0);
    list.setEnabled(false);
    list.setWindow({ first: 10, last: 19 });
    await flush();
    expect(calls.map((c) => c.page)).toEqual([0]);
    list.setEnabled(true);
    await flush();
    expect(calls.map((c) => c.page)).toEqual([0, 1]);
  });

  it('reports an error only while nothing could be loaded; retry asks again', async () => {
    current = setup(95);
    const { list, calls } = current;
    list.setWindow({ first: 0, last: 9 });
    await flush();
    calls[0]?.reject(new Error('offline'));
    await flush();
    expect(list.snapshot().status).toBe('error');
    list.retry();
    await flush();
    expect(calls).toHaveLength(2);
    expect(list.snapshot().status).toBe('pending');
  });

  it('retries failed pages in view after a pause once the total is known', async () => {
    current = setup(95);
    const { list, calls, answer } = current;
    list.setWindow({ first: 0, last: 19 });
    await flush();
    await answer(0);
    vi.useFakeTimers();
    calls.find((c) => c.page === 1)?.reject(new Error('flaky'));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(list.snapshot().status).toBe('success');
    const before = calls.length;
    await vi.advanceTimersByTimeAsync(4100);
    expect(calls.slice(before).map((c) => c.page)).toEqual([1]);
    expect(calls[calls.length - 1]?.page).toBe(1);
  });

  it('starts with the window’s first page and never asks beyond the total', async () => {
    current = setup(95);
    const { list, calls, answer } = current;
    list.setWindow({ first: 80, last: 129 });
    await flush();
    expect(calls.map((c) => c.page)).toEqual([8]);
    await answer(8);
    expect(list.snapshot().observed).toEqual([8, 9]);
    await answer(9);
    expect(list.snapshot().items).toHaveLength(95);
    expect(list.snapshot().items[94]).toBe('item-94');
  });

  it('a page with another total invalidates the other pages (in view now, the rest when in view)', async () => {
    current = setup(95);
    const { list, calls, answer, server } = current;
    list.setWindow({ first: 50, last: 59 });
    await flush();
    await answer(5);
    list.setWindow({ first: 0, last: 9 });
    await flush();
    await answer(0);
    // An item was added at the start of the list before page 1 was asked for.
    server.total = 96;
    server.shift = 1;
    list.setWindow({ first: 0, last: 19 });
    await flush();
    await answer(1);
    const opened = (page: number): number => calls.filter((c) => c.page === page).length;
    expect(opened(0)).toBe(2); // in view: refetched at once
    expect(opened(5)).toBe(1); // out of view: not yet
    expect(list.snapshot().items[0]).toBe('item-0'); // old content stays until replaced
    await answer(0);
    expect(list.snapshot().items.slice(0, 2)).toEqual(['new-0', 'item-0']);
    expect(opened(1)).toBe(1); // what caught up does not start another round
    list.setWindow({ first: 50, last: 59 });
    await flush();
    expect(opened(5)).toBe(2);
    await answer(5);
    expect(list.snapshot().items[50]).toBe('item-49');
  });

  it('a refetched page (refresh on return, a changed favourite) invalidates the other pages', async () => {
    current = setup(95);
    const { list, calls, answer, client } = current;
    list.setWindow({ first: 0, last: 19 });
    await flush();
    await answer(0);
    await answer(1);
    void client.invalidateQueries({ queryKey: ['test', 0], exact: true });
    await flush();
    await answer(0);
    expect(calls.filter((c) => c.page === 1)).toHaveLength(2);
    await answer(1);
    // Settled: no further rounds.
    await flush();
    expect(calls).toHaveLength(4);
  });

  it('shows an item listed by two pages once (the newer page wins) and refreshes the older page', async () => {
    current = setup(95);
    const { list, calls, answer, client } = current;
    list.setWindow({ first: 0, last: 19 });
    await flush();
    await answer(0);
    // Page 1 now (wrongly) also lists item-9 – e.g. an item moved between requests.
    client.setQueryData(['test', 1], {
      items: ['item-9', ...pageOf(1, 95).items.slice(1)],
      totalCount: 95,
      startIndex: 10,
    });
    await flush();
    const items = list.snapshot().items;
    expect(items.filter((item) => item === 'item-9')).toHaveLength(1);
    expect(items[10]).toBe('item-9');
    expect(items[9]).toBeUndefined();
    await flush();
    expect(calls.filter((c) => c.page === 0)).toHaveLength(2);
  });
});
