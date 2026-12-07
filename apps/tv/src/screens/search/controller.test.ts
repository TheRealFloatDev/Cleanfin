import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSearchController, type SearchSnapshot } from './controller';

interface Call {
  query: string;
  signal: AbortSignal;
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

function setup(debounceMs = 250) {
  const calls: Call[] = [];
  const snapshots: SearchSnapshot<string>[] = [];
  const controller = createSearchController<string>({
    debounceMs,
    fetch: (query, signal) =>
      new Promise<string>((resolve, reject) => {
        calls.push({ query, signal, resolve, reject });
      }),
    onChange: (s) => snapshots.push(s),
  });
  const last = (): SearchSnapshot<string> | undefined => snapshots[snapshots.length - 1];
  return { controller, calls, snapshots, last };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('search controller', () => {
  it('debounces: only the query typed last is requested, after the rest', () => {
    const { controller, calls } = setup();
    controller.setQuery('n');
    vi.advanceTimersByTime(100);
    controller.setQuery('ni');
    vi.advanceTimersByTime(100);
    controller.setQuery('nig');
    vi.advanceTimersByTime(249);
    expect(calls).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(calls.map((c) => c.query)).toEqual(['nig']);
  });

  it('aborts the running request on every change', () => {
    const { controller, calls } = setup();
    controller.setQuery('ni');
    vi.advanceTimersByTime(250);
    const first = calls[0];
    expect(first?.signal.aborted).toBe(false);
    controller.setQuery('nig');
    expect(first?.signal.aborted).toBe(true);
  });

  it('never shows a result of an older query, even if it arrives late', async () => {
    const { controller, calls, last } = setup();
    controller.setQuery('ni');
    vi.advanceTimersByTime(250);
    controller.setQuery('nig');
    vi.advanceTimersByTime(250);
    // The aborted request ignores its signal and answers after the newer one.
    calls[1]?.resolve('result nig');
    await flush();
    calls[0]?.resolve('result ni');
    await flush();
    expect(last()).toMatchObject({ query: 'nig', resultQuery: 'nig', result: 'result nig' });
  });

  it('keeps the previous result while the next one loads (no flicker)', async () => {
    const { controller, calls, snapshots, last } = setup();
    controller.setQuery('ni');
    vi.advanceTimersByTime(250);
    calls[0]?.resolve('A');
    await flush();
    const from = snapshots.length;
    controller.setQuery('nig');
    expect(last()).toEqual({ query: 'nig', resultQuery: 'ni', result: 'A', status: 'loading' });
    vi.advanceTimersByTime(250);
    calls[1]?.resolve('B');
    await flush();
    expect(last()).toEqual({ query: 'nig', resultQuery: 'nig', result: 'B', status: 'ready' });
    // Never an empty result in between.
    expect(snapshots.slice(from).every((s) => s.result !== null)).toBe(true);
  });

  it('serves earlier queries from the cache at once (Backspace)', async () => {
    const { controller, calls, last } = setup();
    controller.setQuery('ni');
    vi.advanceTimersByTime(250);
    calls[0]?.resolve('A');
    await flush();
    controller.setQuery('nig');
    vi.advanceTimersByTime(250);
    calls[1]?.resolve('B');
    await flush();
    controller.setQuery('ni');
    expect(last()).toMatchObject({ resultQuery: 'ni', result: 'A', status: 'ready' });
    expect(calls).toHaveLength(2);
  });

  it('the empty query clears the results and cancels everything', () => {
    const { controller, calls, last } = setup();
    controller.setQuery('ni');
    vi.advanceTimersByTime(250);
    controller.setQuery('  ');
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(last()).toEqual({ query: '', resultQuery: '', result: null, status: 'idle' });
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(1);
  });

  it('ignores changes that do not change the normalized query', () => {
    const { controller, calls } = setup();
    controller.setQuery('night');
    vi.advanceTimersByTime(250);
    controller.setQuery('night ');
    controller.setQuery(' night');
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal.aborted).toBe(false);
  });

  it('reports errors of the latest query and retries without debounce', async () => {
    const { controller, calls, last } = setup();
    controller.setQuery('ni');
    vi.advanceTimersByTime(250);
    calls[0]?.reject(new Error('offline'));
    await flush();
    expect(last()?.status).toBe('error');
    controller.retry();
    expect(calls).toHaveLength(2);
    calls[1]?.resolve('A');
    await flush();
    expect(last()).toMatchObject({ status: 'ready', result: 'A' });
  });

  it('ignores errors of aborted requests', async () => {
    const { controller, calls, last } = setup();
    controller.setQuery('ni');
    vi.advanceTimersByTime(250);
    controller.setQuery('nig');
    calls[0]?.reject(new Error('aborted'));
    await flush();
    expect(last()?.status).toBe('loading');
  });

  it('does nothing after dispose', async () => {
    const { controller, calls, snapshots } = setup();
    controller.setQuery('ni');
    vi.advanceTimersByTime(250);
    controller.dispose();
    expect(calls[0]?.signal.aborted).toBe(true);
    const count = snapshots.length;
    calls[0]?.resolve('late');
    await flush();
    controller.setQuery('x');
    expect(snapshots).toHaveLength(count);
  });
});
