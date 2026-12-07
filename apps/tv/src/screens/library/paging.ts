import type { Page } from '@cleanfin/core';
import { QueryObserver, type QueryClient, type QueryKey } from '@tanstack/solid-query';

/**
 * Sparse, position-driven paging for the library grid.
 *
 * Every page is its own query (`key(page)`), so pages are cached, refreshed,
 * patched by the optimistic user-data mutations (`mapCachedItems` understands
 * `Page`) and garbage-collected individually. What is observed follows the
 * grid's rendered window:
 *
 * - Pages under the window (plus `prefetch` items ahead) are observed and
 *   enabled: they load, and refetch when stale.
 * - Pages that have data stay observed but disabled when the window moves
 *   on: their items stay in the list (no skeleton when scrolling back, no
 *   garbage collection while the screen lives) and they are not refetched
 *   until they are in view again.
 * - A page that leaves the window *before* its data arrived is dropped: its
 *   request is cancelled (the query function consumes the abort signal), so
 *   holding a key through 2000 items does not queue a request per page.
 *
 * Pages are fetched at different times, so the server list may have changed
 * in between (an item added, a favourite removed under "My List"). Positions
 * would then shift between pages: holes and duplicates. So whenever a page
 * comes back with a different total, or a loaded page was refetched (refresh
 * on return, a user-data change), all other cached pages of the selection are
 * invalidated: the ones in view refetch at once (their items stay until
 * replaced), the others as soon as they are in view again. Items that still
 * appear twice are shown once (the newer page wins) as a safety net.
 */

export interface PageWindow {
  readonly first: number;
  readonly last: number;
}

/** Pages covering items `first … last` (clamped to `total` when known). */
export function pagesForRange(
  first: number,
  last: number,
  pageSize: number,
  total?: number,
): number[] {
  if (pageSize <= 0) return [];
  const end = total === undefined ? last : Math.min(last, total - 1);
  const start = Math.max(0, first);
  if (end < start) return total === undefined || total > 0 ? [0] : [];
  const from = Math.floor(start / pageSize);
  const to = Math.floor(end / pageSize);
  const pages: number[] = [];
  for (let p = from; p <= to; p++) pages.push(p);
  return pages;
}

/**
 * Items of the loaded pages at their positions (`undefined` = not loaded),
 * cut to `total`.
 */
export function assembleItems<T>(
  pages: ReadonlyMap<number, Page<T>>,
  pageSize: number,
  total: number,
  dedupe?: {
    readonly id: (item: T) => string;
    /** Page indices, preferred (newest) first: their copy of a duplicate is kept. */
    readonly order: readonly number[];
    /** Receives the pages whose copy of a duplicate was dropped. */
    readonly dropped?: (page: number) => void;
  },
): (T | undefined)[] {
  let length = 0;
  for (const [index, page] of pages) {
    length = Math.max(length, index * pageSize + page.items.length);
  }
  length = Math.min(length, total);
  const items = new Array<T | undefined>(length);
  const seen = dedupe ? new Set<string>() : undefined;
  const order = dedupe ? dedupe.order : [...pages.keys()];
  for (const index of order) {
    const page = pages.get(index);
    if (!page) continue;
    const offset = index * pageSize;
    const n = Math.min(page.items.length, length - offset);
    for (let i = 0; i < n; i++) {
      const item = page.items[i];
      if (item !== undefined && seen && dedupe) {
        const id = dedupe.id(item);
        if (seen.has(id)) {
          dedupe.dropped?.(index);
          continue;
        }
        seen.add(id);
      }
      items[offset + i] = item;
    }
  }
  return items;
}

export type PagedStatus = 'pending' | 'error' | 'success';

export interface PagedListOptions<T> {
  readonly pageSize: number;
  /** Items beyond the window's end that are loaded ahead. */
  readonly prefetch: number;
  readonly key: (page: number) => QueryKey;
  readonly fetchPage: (page: number, signal: AbortSignal) => Promise<Page<T>>;
  /** Called (at most once per microtask) whenever items, total or status may have changed. */
  readonly onChange: () => void;
  /** Item identity: an item that two pages both list is shown once. */
  readonly getId?: (item: T) => string;
}

export interface PagedSnapshot<T> {
  readonly items: readonly (T | undefined)[];
  /** Total number of items, once any page has answered. */
  readonly total: number | undefined;
  /** `error` only while nothing could be loaded at all. */
  readonly status: PagedStatus;
  /** Pages currently observed (for tests and diagnostics). */
  readonly observed: readonly number[];
}

/** Delay before pages in view that failed are requested again. */
export const PAGE_RETRY_MS = 4000;

interface Entry<T> {
  readonly observer: QueryObserver<Page<T>>;
  readonly stop: () => void;
  enabled: boolean;
}

/** Framework-free core of the paging (see the file comment). Call `dispose()` when done. */
export class PagedList<T> {
  readonly #client: QueryClient;
  readonly #options: PagedListOptions<T>;
  readonly #entries = new Map<number, Entry<T>>();
  #window: PageWindow = { first: 0, last: 0 };
  #enabled = true;
  #scheduled = false;
  #disposed = false;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Pages invalidated to catch up with a changed list (their refetch is no new change). */
  readonly #refreshing = new Set<number>();
  #assembled:
    | {
        readonly pages: ReadonlyMap<number, Page<T>>;
        readonly total: number | undefined;
        readonly items: readonly (T | undefined)[];
      }
    | undefined;

  constructor(client: QueryClient, options: PagedListOptions<T>) {
    this.#client = client;
    this.#options = options;
  }

  /** The rendered window of the grid changed. */
  setWindow(window: PageWindow): void {
    if (window.first === this.#window.first && window.last === this.#window.last) return;
    this.#window = window;
    this.#sync();
  }

  /** Pauses all network work (screen covered) or resumes it. */
  setEnabled(enabled: boolean): void {
    if (this.#enabled === enabled) return;
    this.#enabled = enabled;
    this.#sync();
  }

  /** Asks again for the pages in view that failed (loaded pages are left alone). */
  retry(): void {
    for (const page of this.#wanted()) {
      const entry = this.#entries.get(page);
      if (!entry?.enabled) continue;
      const result = entry.observer.getCurrentResult();
      if (result.status === 'error' || (!result.data && result.fetchStatus === 'idle')) {
        void entry.observer.refetch();
      }
    }
  }

  snapshot(): PagedSnapshot<T> {
    const pages = new Map<number, Page<T>>();
    const wanted = this.#wanted();
    let failed = false;
    for (const [index, { observer }] of this.#entries) {
      const result = observer.getCurrentResult();
      if (result.data) pages.set(index, result.data);
      else if (result.status === 'error' && wanted.includes(index)) failed = true;
    }
    const total = this.#total();
    const status: PagedStatus =
      total !== undefined ? 'success' : failed && !this.#loading() ? 'error' : 'pending';
    // Same pages (by reference) and total: the same array, so nothing re-renders.
    const last = this.#assembled;
    const unchanged =
      last !== undefined &&
      last.total === total &&
      last.pages.size === pages.size &&
      [...pages].every(([index, page]) => last.pages.get(index) === page);
    if (!unchanged) {
      const getId = this.#options.getId;
      const stale = new Set<number>();
      const updatedAt = (index: number): number =>
        this.#entries.get(index)?.observer.getCurrentResult().dataUpdatedAt ?? 0;
      this.#assembled = {
        pages,
        total,
        items:
          total === undefined
            ? []
            : assembleItems(
                pages,
                this.#options.pageSize,
                total,
                getId && {
                  id: getId,
                  order: [...pages.keys()].sort((a, b) => updatedAt(b) - updatedAt(a) || a - b),
                  dropped: (index) => stale.add(index),
                },
              ),
      };
      // A duplicate means the list moved under an older page: bring it up to date.
      if (stale.size > 0) {
        queueMicrotask(() => {
          for (const index of stale) this.#invalidate(index);
        });
      }
    }
    return {
      items: this.#assembled?.items ?? [],
      total,
      status,
      observed: [...this.#entries.keys()].sort((a, b) => a - b),
    };
  }

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#retryTimer);
    for (const entry of this.#entries.values()) entry.stop();
    this.#entries.clear();
  }

  #loading(): boolean {
    for (const { observer } of this.#entries.values()) {
      if (observer.getCurrentResult().fetchStatus === 'fetching') return true;
    }
    return false;
  }

  /** Total of the most recently loaded page. */
  #total(): number | undefined {
    let total: number | undefined;
    let newest = -1;
    for (const { observer } of this.#entries.values()) {
      const result = observer.getCurrentResult();
      if (result.data && result.dataUpdatedAt > newest) {
        newest = result.dataUpdatedAt;
        total = result.data.totalCount;
      }
    }
    return total;
  }

  /** Pages the window needs; only its first one while the total is unknown. */
  #wanted(): number[] {
    const { pageSize, prefetch } = this.#options;
    const total = this.#total();
    const pages = pagesForRange(this.#window.first, this.#window.last + prefetch, pageSize, total);
    return total === undefined ? pages.slice(0, 1) : pages;
  }

  #lastPage(): number | undefined {
    const total = this.#total();
    return total === undefined
      ? undefined
      : Math.max(0, Math.ceil(total / this.#options.pageSize) - 1);
  }

  /** Something to add, drop or switch on/off. */
  #needsSync(): boolean {
    const wanted = this.#wanted();
    for (const page of wanted) {
      const entry = this.#entries.get(page);
      if (entry?.enabled !== this.#enabled) return true;
    }
    const last = this.#lastPage();
    for (const [page, entry] of this.#entries) {
      if (last !== undefined && page > last) return true;
      if (!wanted.includes(page) && (entry.enabled || !entry.observer.getCurrentResult().data)) {
        return true;
      }
    }
    return false;
  }

  #sync(): void {
    if (this.#disposed) return;
    const wanted = new Set(this.#wanted());
    const last = this.#lastPage();
    for (const [page, entry] of this.#entries) {
      if (wanted.has(page)) continue;
      // Beyond the end, or left before its data arrived: drop (cancels the request).
      if ((last !== undefined && page > last) || !entry.observer.getCurrentResult().data) {
        entry.stop();
        this.#entries.delete(page);
      } else {
        this.#setEnabled(page, entry, false);
      }
    }
    for (const page of wanted) {
      const entry = this.#entries.get(page);
      if (entry) {
        this.#setEnabled(page, entry, this.#enabled);
        continue;
      }
      const observer = new QueryObserver<Page<T>>(
        this.#client,
        this.#queryOptions(page, this.#enabled),
      );
      const stop = observer.subscribe(() => {
        this.#changed();
      });
      this.#entries.set(page, { observer, stop, enabled: this.#enabled });
    }
    this.#changed();
  }

  #setEnabled(page: number, entry: Entry<T>, enabled: boolean): void {
    if (entry.enabled === enabled) return;
    entry.enabled = enabled;
    entry.observer.setOptions(this.#queryOptions(page, enabled));
  }

  #queryOptions(page: number, enabled: boolean) {
    const queryKey = this.#options.key(page);
    return {
      queryKey,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const had = this.#client.getQueryData(queryKey) !== undefined;
        const data = await this.#options.fetchPage(page, signal);
        this.#fetched(page, data, had);
        return data;
      },
      enabled,
    };
  }

  /**
   * A page arrived from the server. If the list changed since the other pages
   * were loaded (another total, or a loaded page was refetched for a reason of
   * its own), the other pages are invalidated.
   */
  #fetched(page: number, data: Page<T>, refetch: boolean): void {
    if (this.#disposed) return;
    const catchingUp = this.#refreshing.delete(page);
    let changed = refetch && !catchingUp;
    if (!changed) {
      for (const [index, entry] of this.#entries) {
        if (index === page || this.#refreshing.has(index)) continue;
        const other = entry.observer.getCurrentResult().data;
        if (other && other.totalCount !== data.totalCount) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    for (const [index, entry] of this.#entries) {
      if (index !== page && entry.observer.getCurrentResult().data) this.#invalidate(index);
    }
  }

  /** Marks a loaded page outdated: refetched now if in view, else when it is in view again. */
  #invalidate(page: number): void {
    if (this.#disposed || this.#refreshing.has(page) || !this.#entries.has(page)) return;
    this.#refreshing.add(page);
    void this.#client.invalidateQueries({
      queryKey: this.#options.key(page),
      exact: true,
      refetchType: 'active',
    });
  }

  #changed(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      if (this.#disposed) return;
      // A total arrived (more pages wanted, pages beyond the end): adjust first.
      if (this.#needsSync()) {
        this.#sync();
        return;
      }
      this.#scheduleRetry();
      this.#options.onChange();
    });
  }

  /** Pages in view that failed are asked for again after a pause. */
  #scheduleRetry(): void {
    // Nothing loaded at all: the screen shows its error state with a Retry action instead.
    if (this.#retryTimer !== undefined || !this.#enabled || this.#total() === undefined) return;
    const failed = this.#wanted().some((page) => {
      const result = this.#entries.get(page)?.observer.getCurrentResult();
      return result?.status === 'error' && result.fetchStatus === 'idle';
    });
    if (!failed) return;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      if (!this.#disposed && this.#enabled) this.retry();
    }, PAGE_RETRY_MS);
  }
}
