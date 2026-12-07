import type { ItemKind, MediaItem } from '@cleanfin/core';

/**
 * Pure search logic: query normalisation, what to ask the server, how hits
 * are grouped into rails and which rail comes first. No Solid, no network.
 */

/** Result groups (one rail each), in their tie-break order. */
export const SEARCH_GROUPS = ['movies', 'shows', 'episodes', 'collections'] as const;
export type SearchGroupKey = (typeof SEARCH_GROUPS)[number];

/** Server item type of each group (one request per group, so no group crowds out another). */
export const GROUP_ITEM_TYPE: Readonly<Record<SearchGroupKey, ItemKind>> = {
  movies: 'Movie',
  shows: 'Series',
  episodes: 'Episode',
  collections: 'BoxSet',
};

/** Hits requested per group: a rail never needs more to be useful. */
export const GROUP_LIMIT = 20;

/**
 * Searching starts with the first character. One character is answered with
 * a *prefix* query (`nameStartsWith`: titles beginning with "m"), which the
 * server answers from its sort-name index and which is meaningful on its
 * own; from two characters on it is a full-text query (`searchTerm`,
 * "contains"), whose one-letter form would match nearly everything.
 */
export const MIN_QUERY_LENGTH = 1;

/** The query as sent: trimmed, inner whitespace collapsed (code points, not UTF-16 units). */
export function normalizeQuery(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/** Length in user-visible characters (code points). */
export function queryLength(term: string): number {
  return Array.from(term).length;
}

export interface SearchRequest {
  readonly searchTerm?: string;
  readonly nameStartsWith?: string;
}

/** How a normalized term is asked for (see {@link MIN_QUERY_LENGTH}); `null` = no search. */
export function searchRequest(term: string): SearchRequest | null {
  const length = queryLength(term);
  if (length < MIN_QUERY_LENGTH) return null;
  return length === 1 ? { nameStartsWith: term } : { searchTerm: term };
}

/** Lower case without diacritics: "Amélie" matches "amelie". */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * How well `name` matches `term` (both raw): exact title 100, title prefix
 * 80, a word prefix 60, anywhere 40, else 20 (the server matched another
 * field, e.g. the original title).
 */
export function matchScore(term: string, name: string | undefined): number {
  if (!name) return 0;
  const t = foldText(term);
  const n = foldText(name);
  if (t === '') return 0;
  if (n === t) return 100;
  if (n.startsWith(t)) return 80;
  if (n.split(/[\s\-–:.,'’"()]+/).some((word) => word.startsWith(t))) return 60;
  if (n.includes(t)) return 40;
  return 20;
}

/** Score of one hit: an episode also matches by its show's name. */
export function itemScore(term: string, item: MediaItem): number {
  const own = matchScore(term, item.name);
  return item.kind === 'Episode' ? Math.max(own, matchScore(term, item.seriesName) - 1) : own;
}

/**
 * Episodes are the noisiest group (hundreds of titles per show): on equal
 * match quality a movie, show or collection comes first.
 */
const GROUP_PENALTY: Readonly<Record<SearchGroupKey, number>> = {
  movies: 0,
  shows: 0,
  episodes: 5,
  collections: 2,
};

export interface SearchGroup {
  readonly key: SearchGroupKey;
  readonly items: readonly MediaItem[];
  /** Best hit's score (minus the group's penalty): decides the group order. */
  readonly score: number;
}

export type GroupHits = Partial<Record<SearchGroupKey, readonly MediaItem[]>>;

/**
 * Groups to show: empty groups are omitted; within a group the best matches
 * come first (stable: the server's order otherwise); the group with the best
 * match comes first, ties in {@link SEARCH_GROUPS} order.
 */
export function buildGroups(term: string, hits: GroupHits): SearchGroup[] {
  const groups: SearchGroup[] = [];
  for (const key of SEARCH_GROUPS) {
    const items = hits[key];
    if (!items || items.length === 0) continue;
    const scored = items.map((item, index) => ({ item, index, score: itemScore(term, item) }));
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    groups.push({
      key,
      items: scored.map((s) => s.item),
      score: (scored[0]?.score ?? 0) - GROUP_PENALTY[key],
    });
  }
  const order = (key: SearchGroupKey): number => SEARCH_GROUPS.indexOf(key);
  return groups.sort((a, b) => b.score - a.score || order(a.key) - order(b.key));
}

/** Total number of hits. */
export function hitCount(groups: readonly SearchGroup[]): number {
  return groups.reduce((sum, g) => sum + g.items.length, 0);
}

/** Rail kind of a group: episodes are 16:9 stills, everything else posters. */
export function groupKind(key: SearchGroupKey): 'poster' | 'landscape' {
  return key === 'episodes' ? 'landscape' : 'poster';
}

/** What OK on a hit does – as on Home: an episode opens its show (at that episode). */
export type HitAction = 'detail' | 'show';

export function hitAction(item: MediaItem): HitAction {
  return item.kind === 'Episode' && item.seriesId ? 'show' : 'detail';
}

/** Where focus belongs after the results changed under it. */
export type FocusAfterUpdate =
  | { readonly kind: 'stay' }
  | { readonly kind: 'item'; readonly group: SearchGroupKey; readonly index: number }
  | { readonly kind: 'keyboard' };

/**
 * Focus rule when new results replace the shown ones while a result tile has
 * focus: the same item (by id) in the same group keeps the focus, at its new
 * position; if it is gone, focus returns to the keyboard – never to some
 * random tile that slid into its place.
 */
export function focusAfterUpdate(
  focused: { readonly group: SearchGroupKey; readonly itemId: string } | null,
  next: readonly SearchGroup[],
): FocusAfterUpdate {
  if (!focused) return { kind: 'stay' };
  const group = next.find((g) => g.key === focused.group);
  const index = group ? group.items.findIndex((i) => i.id === focused.itemId) : -1;
  return index < 0 ? { kind: 'keyboard' } : { kind: 'item', group: focused.group, index };
}
