import { getGenres, getItems, getYears, type MediaItem } from '@cleanfin/core';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/solid-query';
import { createEffect, createSignal, onCleanup, untrack, type Accessor } from 'solid-js';
import { useActiveSession, type AppSession } from '../../session';
import {
  filtersKey,
  LIBRARY_ITEM_TYPES,
  libraryQuery,
  type LibraryFilters,
  type LibraryKind,
} from './model';
import { PagedList, type PagedStatus, type PageWindow } from './paging';

/** Query keys of the library screens (all under `['profile', id, 'library']`). */
export const libraryKeys = {
  all: (s: AppSession) => s.key('library'),
  kind: (s: AppSession, kind: LibraryKind) => s.key('library', kind),
  page: (
    s: AppSession,
    kind: LibraryKind,
    filters: LibraryFilters,
    pageSize: number,
    page: number,
  ) => s.key('library', kind, 'items', filtersKey(filters), pageSize, page),
  genres: (s: AppSession, kind: LibraryKind) => s.key('library', kind, 'genres'),
  years: (s: AppSession, kind: LibraryKind) => s.key('library', kind, 'years'),
};

/** Query of one page of a selection (shared by the grid and the cross-fade's head start). */
export function libraryPageQuery(
  s: AppSession,
  kind: LibraryKind,
  filters: LibraryFilters,
  pageSize: number,
  page: number,
) {
  const query = libraryQuery(kind, filters);
  return {
    queryKey: libraryKeys.page(s, kind, filters, pageSize, page),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getItems(s, { ...query, startIndex: page * pageSize, limit: pageSize, signal }),
  };
}

export interface LibraryList {
  /** Loaded items at their positions (`undefined` = not loaded yet). */
  readonly items: Accessor<readonly (MediaItem | undefined)[]>;
  /** Total number of items, once known. */
  readonly total: Accessor<number | undefined>;
  readonly status: Accessor<PagedStatus>;
  /** Report the grid's rendered window (drives what is loaded). */
  setWindow(window: PageWindow): void;
  retry(): void;
}

export interface LibraryListOptions {
  readonly kind: LibraryKind;
  readonly filters: LibraryFilters;
  readonly pageSize: number;
  /** Items loaded ahead of the rendered window. */
  readonly prefetch: number;
  /** The screen is on top (covered screens do no network work). */
  readonly enabled: Accessor<boolean>;
}

/**
 * The items of one kind and selection, paged by the grid's position (see
 * `PagedList`). Create one per selection; it is disposed with its owner.
 */
export function useLibraryList(options: LibraryListOptions): LibraryList {
  const client = useQueryClient();
  const session = useActiveSession();
  const [items, setItems] = createSignal<readonly (MediaItem | undefined)[]>([]);
  const [total, setTotal] = createSignal<number | undefined>();
  const [status, setStatus] = createSignal<PagedStatus>('pending');

  const list: PagedList<MediaItem> = new PagedList<MediaItem>(client, {
    pageSize: options.pageSize,
    prefetch: options.prefetch,
    key: (page) => libraryKeys.page(session, options.kind, options.filters, options.pageSize, page),
    fetchPage: (page, signal) =>
      libraryPageQuery(session, options.kind, options.filters, options.pageSize, page).queryFn({
        signal,
      }),
    getId: (item) => item.id,
    onChange: () => {
      const snapshot = list.snapshot();
      setItems(snapshot.items);
      setTotal(snapshot.total);
      setStatus(snapshot.status);
    },
  });
  onCleanup(() => {
    list.dispose();
  });
  createEffect(() => {
    list.setEnabled(options.enabled());
  });
  untrack(() => {
    list.setEnabled(options.enabled());
    list.setWindow({ first: 0, last: options.pageSize - 1 });
  });

  return {
    items,
    total,
    status,
    setWindow: (window) => {
      list.setWindow(window);
    },
    retry: () => {
      list.retry();
    },
  };
}

/** Genres of the kind across the user's libraries (filter menu). */
export function useLibraryGenres(
  kind: LibraryKind,
  enabled: Accessor<boolean>,
): UseQueryResult<readonly string[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: libraryKeys.genres(s, kind),
    queryFn: ({ signal }) => getGenres(s, { includeItemTypes: LIBRARY_ITEM_TYPES[kind], signal }),
    enabled: enabled(),
  }));
}

/** Production years of the kind (decade filter). */
export function useLibraryYears(
  kind: LibraryKind,
  enabled: Accessor<boolean>,
): UseQueryResult<readonly number[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: libraryKeys.years(s, kind),
    queryFn: ({ signal }) => getYears(s, { includeItemTypes: LIBRARY_ITEM_TYPES[kind], signal }),
    enabled: enabled(),
  }));
}
