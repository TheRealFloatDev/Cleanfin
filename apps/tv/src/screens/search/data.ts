import { getItems, type MediaItem, type UserSession } from '@cleanfin/core';
import { useQuery, type UseQueryResult } from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';
import { useActiveSession } from '../../session';
import {
  buildGroups,
  GROUP_ITEM_TYPE,
  GROUP_LIMIT,
  SEARCH_GROUPS,
  searchRequest,
  type GroupHits,
  type SearchGroup,
} from './results';

/** One answered query. */
export interface SearchResult {
  readonly query: string;
  readonly groups: readonly SearchGroup[];
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * Runs a search: one request per group, in parallel, all on the same
 * `signal` (a new key press aborts all of them). The result is delivered
 * once, complete – rails never pop in one after another. A failing group is
 * left out; only if every group fails does the search fail.
 */
export async function runSearch(
  session: UserSession,
  query: string,
  signal: AbortSignal,
): Promise<SearchResult> {
  const request = searchRequest(query);
  if (!request) return { query, groups: [] };
  const settled = await Promise.all(
    SEARCH_GROUPS.map((key) =>
      getItems(session, {
        ...request,
        includeItemTypes: [GROUP_ITEM_TYPE[key]],
        limit: GROUP_LIMIT,
        signal,
      }).then(
        (page) => ({ key, items: page.items, error: undefined }),
        (error: unknown) => ({ key, items: undefined, error }),
      ),
    ),
  );
  if (signal.aborted) throw new DOMException('Search aborted', 'AbortError');
  const hits: GroupHits = {};
  let failed: unknown;
  for (const entry of settled) {
    if (entry.items) hits[entry.key] = entry.items;
    else if (failed === undefined || isAbort(failed)) failed = entry.error;
  }
  if (Object.keys(hits).length === 0 && failed !== undefined) {
    throw failed instanceof Error ? failed : new Error('Search failed');
  }
  return { query, groups: buildGroups(query, hits) };
}

/** Number of "Recently added" suggestions (shown before typing). */
export const SUGGESTIONS_LIMIT = 20;

/** Quiet suggestions before the user types: the newest movies and shows. */
export function useSearchSuggestions(
  enabled: Accessor<boolean>,
): UseQueryResult<readonly MediaItem[]> {
  const s = useActiveSession();
  return useQuery(() => ({
    queryKey: s.key('search', 'suggestions'),
    queryFn: async ({ signal }) =>
      (
        await getItems(s, {
          includeItemTypes: ['Movie', 'Series'],
          // Newest first; titles added together stay in A–Z order.
          sortBy: ['DateCreated', 'SortName'],
          sortOrder: ['Descending', 'Ascending'],
          limit: SUGGESTIONS_LIMIT,
          signal,
        })
      ).items,
    enabled: enabled(),
    staleTime: 5 * 60_000,
  }));
}
