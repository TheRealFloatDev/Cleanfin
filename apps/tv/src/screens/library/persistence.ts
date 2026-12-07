import type { KeyValueStorage } from '@cleanfin/core';
import { registerProfileKey } from '../../session/profile-data';
import {
  DEFAULT_DIRECTION,
  DEFAULT_FILTERS,
  sortFields,
  type LibraryFilters,
  type LibraryKind,
  type SortField,
} from './model';

/**
 * The sort/filter selection of the Movies and TV Shows grids, remembered per
 * profile and kind in the platform storage (one small JSON entry per
 * profile). Reading never throws: anything unreadable or no longer valid
 * falls back to the default for that field.
 */

const STORAGE_PREFIX = 'cleanfin.library.';
const VERSION = 1;

export function libraryStorageKey(profileId: string): string {
  return STORAGE_PREFIX + profileId;
}
registerProfileKey(libraryStorageKey);

type Stored = Partial<Record<LibraryKind, unknown>>;

function readAll(storage: KeyValueStorage, profileId: string): Stored {
  try {
    const raw = storage.get(libraryStorageKey(profileId));
    if (!raw) return {};
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return {};
    const record = data as { version?: unknown; kinds?: unknown };
    if (record.version !== VERSION || typeof record.kinds !== 'object' || record.kinds === null) {
      return {};
    }
    return record.kinds;
  } catch {
    return {};
  }
}

/** Tolerant parse of one kind's stored selection. */
export function parseFilters(kind: LibraryKind, value: unknown): LibraryFilters {
  if (typeof value !== 'object' || value === null) return DEFAULT_FILTERS;
  const v = value as Record<string, unknown>;
  const sortValue = (typeof v.sort === 'object' && v.sort !== null ? v.sort : {}) as Record<
    string,
    unknown
  >;
  const field = sortFields(kind).includes(sortValue.field as SortField)
    ? (sortValue.field as SortField)
    : DEFAULT_FILTERS.sort.field;
  const direction =
    sortValue.direction === 'asc' || sortValue.direction === 'desc'
      ? sortValue.direction
      : field === DEFAULT_FILTERS.sort.field
        ? DEFAULT_FILTERS.sort.direction
        : DEFAULT_DIRECTION[field];
  const decade =
    typeof v.decade === 'number' &&
    Number.isInteger(v.decade) &&
    v.decade > 0 &&
    v.decade % 10 === 0
      ? v.decade
      : null;
  return {
    sort: { field, direction },
    genre: typeof v.genre === 'string' && v.genre !== '' ? v.genre : null,
    decade,
    unwatched: v.unwatched === true,
    favorites: v.favorites === true,
  };
}

export function loadFilters(
  storage: KeyValueStorage,
  profileId: string,
  kind: LibraryKind,
): LibraryFilters {
  return parseFilters(kind, readAll(storage, profileId)[kind]);
}

/** Stores the selection of one kind; storage errors are ignored (the choice still applies now). */
export function saveFilters(
  storage: KeyValueStorage,
  profileId: string,
  kind: LibraryKind,
  filters: LibraryFilters,
): void {
  const kinds: Stored = { ...readAll(storage, profileId), [kind]: filters };
  try {
    storage.set(libraryStorageKey(profileId), JSON.stringify({ version: VERSION, kinds }));
  } catch {
    // Quota / unavailable storage: the selection lasts for this session only.
  }
}
