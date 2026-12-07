import { describe, expect, it } from 'vitest';
import { memoryStorage } from '../../test-utils';
import {
  clearFilters,
  decadesOf,
  DEFAULT_FILTERS,
  filtersKey,
  hasActiveFilters,
  libraryQuery,
  sameFilters,
  selectSort,
  sortFields,
  sortLabelKey,
  type LibraryFilters,
} from './model';
import { libraryStorageKey, loadFilters, parseFilters, saveFilters } from './persistence';

const filters = (patch: Partial<LibraryFilters>): LibraryFilters => ({
  ...DEFAULT_FILTERS,
  ...patch,
});

describe('libraryQuery', () => {
  it('lists one item type across all libraries, by title', () => {
    expect(libraryQuery('movies', DEFAULT_FILTERS)).toEqual({
      includeItemTypes: ['Movie'],
      recursive: true,
      sortBy: ['SortName', 'DateCreated'],
      sortOrder: ['Ascending', 'Ascending'],
      genres: undefined,
      years: undefined,
      isPlayed: undefined,
      isFavorite: undefined,
    });
    expect(libraryQuery('shows', DEFAULT_FILTERS).includeItemTypes).toEqual(['Series']);
  });

  it('appends ascending tie-breakers to every sort (stable paging)', () => {
    const q = libraryQuery(
      'movies',
      filters({ sort: { field: 'releaseDate', direction: 'desc' } }),
    );
    expect(q.sortBy).toEqual(['ProductionYear', 'PremiereDate', 'SortName', 'DateCreated']);
    expect(q.sortOrder).toEqual(['Descending', 'Descending', 'Ascending', 'Ascending']);
    const added = libraryQuery(
      'shows',
      filters({ sort: { field: 'dateAdded', direction: 'asc' } }),
    );
    expect(added.sortBy).toEqual(['DateCreated', 'SortName']);
    expect(added.sortOrder).toEqual(['Ascending', 'Ascending']);
  });

  it('maps the filters', () => {
    const q = libraryQuery(
      'movies',
      filters({ genre: 'Drama', decade: 1990, unwatched: true, favorites: true }),
    );
    expect(q.genres).toEqual(['Drama']);
    expect(q.years).toEqual([1990, 1991, 1992, 1993, 1994, 1995, 1996, 1997, 1998, 1999]);
    expect(q.isPlayed).toBe(false);
    expect(q.isFavorite).toBe(true);
  });
});

describe('sort and filter model', () => {
  it('a new field starts in its natural direction; the same field flips', () => {
    const byDate = selectSort(DEFAULT_FILTERS.sort, 'dateAdded');
    expect(byDate).toEqual({ field: 'dateAdded', direction: 'desc' });
    expect(selectSort(byDate, 'dateAdded')).toEqual({ field: 'dateAdded', direction: 'asc' });
    expect(selectSort(byDate, 'title')).toEqual({ field: 'title', direction: 'asc' });
  });

  it('offers runtime for movies only', () => {
    expect(sortFields('movies')).toContain('runtime');
    expect(sortFields('shows')).not.toContain('runtime');
  });

  it('reset clears the filters but keeps the sort', () => {
    const active = filters({
      sort: { field: 'rating', direction: 'desc' },
      genre: 'Comedy',
      favorites: true,
    });
    expect(hasActiveFilters(active)).toBe(true);
    const cleared = clearFilters(active);
    expect(hasActiveFilters(cleared)).toBe(false);
    expect(cleared.sort).toEqual(active.sort);
    // The sort alone is not a filter.
    expect(hasActiveFilters(filters({ sort: { field: 'rating', direction: 'desc' } }))).toBe(false);
  });

  it('decades from production years, newest first', () => {
    expect(decadesOf([1999, 2004, 1990, 2010, 0, 1.5, 2001])).toEqual([2010, 2000, 1990]);
  });

  it('identity and labels', () => {
    const a = filters({ genre: 'Drama' });
    expect(sameFilters(a, filters({ genre: 'Drama' }))).toBe(true);
    expect(sameFilters(a, filters({ genre: 'Drama', unwatched: true }))).toBe(false);
    expect(filtersKey(a)).not.toBe(filtersKey(DEFAULT_FILTERS));
    expect(sortLabelKey({ field: 'releaseDate', direction: 'desc' })).toBe('releaseDateDesc');
  });
});

describe('persistence', () => {
  it('remembers the selection per profile and kind', () => {
    const storage = memoryStorage();
    const movies = filters({ sort: { field: 'rating', direction: 'desc' }, decade: 1980 });
    const shows = filters({ genre: 'Comedy', unwatched: true });
    saveFilters(storage, 'p1', 'movies', movies);
    saveFilters(storage, 'p1', 'shows', shows);
    expect(loadFilters(storage, 'p1', 'movies')).toEqual(movies);
    expect(loadFilters(storage, 'p1', 'shows')).toEqual(shows);
    expect(loadFilters(storage, 'p2', 'movies')).toEqual(DEFAULT_FILTERS);
  });

  it('falls back field by field on unreadable or outdated data', () => {
    const storage = memoryStorage();
    storage.set(libraryStorageKey('p'), '{not json');
    expect(loadFilters(storage, 'p', 'movies')).toEqual(DEFAULT_FILTERS);
    storage.set(libraryStorageKey('p'), JSON.stringify({ version: 0, kinds: { movies: {} } }));
    expect(loadFilters(storage, 'p', 'movies')).toEqual(DEFAULT_FILTERS);
    // Runtime is not a show sort; a bad direction takes the field's default.
    expect(parseFilters('shows', { sort: { field: 'runtime', direction: 'asc' } }).sort).toEqual(
      DEFAULT_FILTERS.sort,
    );
    expect(parseFilters('movies', { sort: { field: 'dateAdded', direction: 'up' } }).sort).toEqual({
      field: 'dateAdded',
      direction: 'desc',
    });
    expect(
      parseFilters('movies', { genre: '', decade: 1995, unwatched: 'yes', favorites: true }),
    ).toEqual({ ...DEFAULT_FILTERS, favorites: true });
  });

  it('ignores storage errors when saving', () => {
    const storage = memoryStorage();
    storage.set = () => {
      throw new Error('quota');
    };
    expect(() => {
      saveFilters(storage, 'p', 'movies', DEFAULT_FILTERS);
    }).not.toThrow();
  });
});
