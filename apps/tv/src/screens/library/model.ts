import type { ItemKind, ItemQuery, ItemSortField } from '@cleanfin/core';

/**
 * Sort and filter model of the Movies / TV Shows grids. Pure functions, no
 * Solid: what the pills show, what the server is asked for, and how a
 * selection is stored.
 */

export type LibraryKind = 'movies' | 'shows';
export type SortField = 'title' | 'dateAdded' | 'releaseDate' | 'rating' | 'runtime';
export type SortDirection = 'asc' | 'desc';

export interface LibrarySort {
  readonly field: SortField;
  readonly direction: SortDirection;
}

export interface LibraryFilters {
  readonly sort: LibrarySort;
  /** Genre name, `null` = all. */
  readonly genre: string | null;
  /** First year of a decade (1990 = 1990–1999), `null` = all. */
  readonly decade: number | null;
  readonly unwatched: boolean;
  /** "My List" (Jellyfin favourites). */
  readonly favorites: boolean;
}

/** Jellyfin item types listed per kind – across all of the user's libraries. */
export const LIBRARY_ITEM_TYPES: Readonly<Record<LibraryKind, readonly ItemKind[]>> = {
  movies: ['Movie'],
  shows: ['Series'],
};

/** Sort options per kind, in menu order (shows have no meaningful runtime). */
export function sortFields(kind: LibraryKind): readonly SortField[] {
  return kind === 'movies'
    ? ['title', 'dateAdded', 'releaseDate', 'rating', 'runtime']
    : ['title', 'dateAdded', 'releaseDate', 'rating'];
}

/** Direction a field starts with: what people usually want first. */
export const DEFAULT_DIRECTION: Readonly<Record<SortField, SortDirection>> = {
  title: 'asc',
  dateAdded: 'desc',
  releaseDate: 'desc',
  rating: 'desc',
  runtime: 'asc',
};

export const DEFAULT_SORT: LibrarySort = { field: 'title', direction: 'asc' };

export const DEFAULT_FILTERS: LibraryFilters = {
  sort: DEFAULT_SORT,
  genre: null,
  decade: null,
  unwatched: false,
  favorites: false,
};

/** Choosing a sort field: a new field starts in its default direction, the current one flips. */
export function selectSort(current: LibrarySort, field: SortField): LibrarySort {
  if (current.field === field) {
    return { field, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { field, direction: DEFAULT_DIRECTION[field] };
}

/** Any filter (not the sort) narrows the list. */
export function hasActiveFilters(filters: LibraryFilters): boolean {
  return (
    filters.genre !== null || filters.decade !== null || filters.unwatched || filters.favorites
  );
}

/** All filters off; the sort is kept. */
export function clearFilters(filters: LibraryFilters): LibraryFilters {
  return { ...DEFAULT_FILTERS, sort: filters.sort };
}

/**
 * Server sort keys per field. `SortName` and then `DateCreated` (practically
 * unique; the API has no sort by id) always follow as ascending tie-breakers,
 * so the order is stable from page to page and paging never shows an item
 * twice or skips one.
 */
const SORT_KEYS: Readonly<Record<SortField, readonly ItemSortField[]>> = {
  title: ['SortName'],
  dateAdded: ['DateCreated'],
  releaseDate: ['ProductionYear', 'PremiereDate'],
  rating: ['CommunityRating'],
  runtime: ['Runtime'],
};

const TIE_BREAKERS: readonly ItemSortField[] = ['SortName', 'DateCreated'];

export function decadeYears(decade: number): number[] {
  return Array.from({ length: 10 }, (_, i) => decade + i);
}

/** Decades that occur in `years`, newest first. */
export function decadesOf(years: readonly number[]): number[] {
  const set = new Set<number>();
  for (const year of years) if (Number.isInteger(year) && year > 0) set.add(year - (year % 10));
  return [...set].sort((a, b) => b - a);
}

/** The `/Items` query (without paging) for a kind and a selection. */
export function libraryQuery(
  kind: LibraryKind,
  filters: LibraryFilters,
): Pick<
  ItemQuery,
  | 'includeItemTypes'
  | 'recursive'
  | 'sortBy'
  | 'sortOrder'
  | 'genres'
  | 'years'
  | 'isPlayed'
  | 'isFavorite'
> {
  const order = filters.sort.direction === 'asc' ? 'Ascending' : 'Descending';
  const primary = SORT_KEYS[filters.sort.field];
  const sortBy: ItemSortField[] = [...primary];
  const sortOrder: ('Ascending' | 'Descending')[] = primary.map(() => order);
  for (const tieBreaker of TIE_BREAKERS) {
    if (sortBy.includes(tieBreaker)) continue;
    sortBy.push(tieBreaker);
    sortOrder.push('Ascending');
  }
  return {
    includeItemTypes: LIBRARY_ITEM_TYPES[kind],
    recursive: true,
    sortBy,
    sortOrder,
    genres: filters.genre !== null ? [filters.genre] : undefined,
    years: filters.decade !== null ? decadeYears(filters.decade) : undefined,
    isPlayed: filters.unwatched ? false : undefined,
    isFavorite: filters.favorites ? true : undefined,
  };
}

/** Stable identity of a selection (query keys, "did it change"). */
export function filtersKey(filters: LibraryFilters): string {
  return [
    filters.sort.field,
    filters.sort.direction,
    filters.genre ?? '',
    filters.decade ?? '',
    filters.unwatched ? 'u' : '',
    filters.favorites ? 'f' : '',
  ].join('|');
}

export function sameFilters(a: LibraryFilters, b: LibraryFilters): boolean {
  return filtersKey(a) === filtersKey(b);
}

/** Message key suffix of a sort's label (`library.sortLabel.<key>`). */
export function sortLabelKey(sort: LibrarySort): `${SortField}${'Asc' | 'Desc'}` {
  return `${sort.field}${sort.direction === 'asc' ? 'Asc' : 'Desc'}`;
}
