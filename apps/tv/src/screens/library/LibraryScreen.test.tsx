import * as core from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import type { ItemQuery, MediaItem, Page } from '@cleanfin/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { item, library, userData } from '../../data/fixtures';
import { makeProfile } from '../../test-utils';
import {
  byTestId,
  focusedText,
  settle,
  startApp,
  step,
  stopApp,
  topScreen,
  type Harness,
} from '../screen-test-utils';
import { libraryStorageKey } from './persistence';

const TOTAL = { value: 150 };
const FAIL = { value: false };

/** `TOTAL` movies; "unwatched" matches nothing, sorting is echoed in the names. */
function moviePage(query: ItemQuery): Promise<Page<MediaItem>> {
  if (FAIL.value) return Promise.reject(new Error('offline'));
  const total = query.isPlayed === false ? 0 : TOTAL.value;
  const start = query.startIndex ?? 0;
  const items: MediaItem[] = [];
  for (let i = start; i < Math.min(total, start + (query.limit ?? 60)); i++) {
    items.push(
      item(`m${String(i)}`, {
        name: `Movie ${String(i)}`,
        productionYear: 1990 + (i % 30),
        userData: userData({ played: true }),
      }),
    );
  }
  return Promise.resolve({ items, totalCount: total, startIndex: start });
}

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  const empty = () => Promise.resolve({ items: [], totalCount: 0, startIndex: 0 });
  return {
    ...actual,
    getLibraries: vi.fn(() => Promise.resolve([library('movies', 'movies', 'Movies')])),
    getResumeItems: vi.fn(empty),
    getNextUp: vi.fn(empty),
    getFavorites: vi.fn(() =>
      Promise.resolve({ items: [item('fav')], totalCount: 1, startIndex: 0 }),
    ),
    getLatestItems: vi.fn(() => Promise.resolve([])),
    getItems: vi.fn((_s: unknown, query: ItemQuery) => moviePage(query)),
    getItem: vi.fn((_s: unknown, id: string) => Promise.resolve(item(id))),
    getSimilarItems: vi.fn(() => Promise.resolve([])),
    getGenres: vi.fn(() => Promise.resolve(['Action', 'Comedy', 'Drama'])),
    getYears: vi.fn(() => Promise.resolve([1990, 1995, 2004, 2019])),
  };
});

const getItems = vi.mocked(core.getItems);
/** Query of the most recent first-page request. */
const lastQuery = (): ItemQuery | undefined =>
  getItems.mock.calls
    .map((call) => call[1])
    .filter((query) => query?.startIndex === 0)
    .pop();

let app: Harness | undefined;
const must = (harness: Harness | undefined): Harness => {
  if (!harness) throw new Error('app not started');
  return harness;
};

beforeEach(() => {
  vi.clearAllMocks();
  TOTAL.value = 150;
  FAIL.value = false;
});

afterEach(() => {
  stopApp();
  app = undefined;
});

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Lets a filter change cross-fade (first page head start, fade out/in). */
async function crossFade(): Promise<void> {
  await wait(250);
  await settle();
  await wait(250);
  await settle();
}

const pills = (host: HTMLElement): string[] =>
  [...host.querySelectorAll('.library-pill')].map(
    (p) => p.querySelector('.cf-control__label')?.textContent ?? '',
  );

/** Home → top bar → Movies; focus stays on the top bar's "Movies". */
async function openMovies(): Promise<HTMLElement> {
  app = await startApp({ profiles: [makeProfile('anna')] });
  app.services.profileStore.setActiveProfile('srv1:anna');
  for (let i = 0; i < 4; i++) await settle();
  await step('ArrowUp');
  await step('ArrowRight');
  await step('Enter');
  for (let i = 0; i < 3; i++) await settle();
  expect(topScreen(app.host)).toBe('library');
  return app.host;
}

describe('LibraryScreen', () => {
  it('lists every movie by title with the count; the top bar keeps focus', async () => {
    const host = await openMovies();
    expect(focusedText(host)).toContain('Movies');
    const query = lastQuery();
    expect(query).toMatchObject({
      includeItemTypes: ['Movie'],
      recursive: true,
      sortBy: ['SortName'],
      sortOrder: ['Ascending'],
      startIndex: 0,
    });
    expect(byTestId(host, 'library-count')?.textContent).toBe('150 Movies');
    expect(pills(host)).toEqual(['Title A–Z', 'Genre', 'Year', 'Unwatched', 'My List']);
    await step('ArrowDown');
    expect(focusedText(host)).toBe('Title A–Z');
    await step('ArrowDown');
    expect(host.querySelector('[data-focused]')?.getAttribute('aria-label')).toContain('Movie 0');
  });

  it('sorts from the sheet, flips on re-select, remembers the choice and focuses the first title', async () => {
    const host = await openMovies();
    await step('ArrowDown');
    await step('Enter');
    expect(focusedText(host)).toBe('Title');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('Date Added');
    await step('Enter');
    await crossFade();
    expect(lastQuery()).toMatchObject({
      sortBy: ['DateCreated', 'SortName'],
      sortOrder: ['Descending', 'Ascending'],
    });
    expect(pills(host)[0]).toBe('Recently Added');
    expect(host.querySelector('[data-focused]')?.getAttribute('aria-label')).toContain('Movie 0');
    const stored = JSON.parse(
      must(app).services.platform.storage.get(libraryStorageKey('srv1:anna')) ?? '{}',
    ) as {
      kinds: { movies: { sort: unknown } };
    };
    expect(stored.kinds.movies.sort).toEqual({ field: 'dateAdded', direction: 'desc' });

    // Same field again: the direction flips.
    await step('ArrowUp');
    await step('Enter');
    await step('Enter');
    await crossFade();
    expect(pills(host)[0]).toBe('Earliest Added');
    expect(lastQuery()?.sortOrder).toEqual(['Ascending', 'Ascending']);
  });

  it('no match: a focusable "Reset Filters" brings the list back', async () => {
    const host = await openMovies();
    await step('ArrowDown');
    await step('ArrowRight');
    await step('ArrowRight');
    await step('ArrowRight');
    expect(focusedText(host)).toBe('Unwatched');
    await step('Enter');
    await crossFade();
    expect(lastQuery()?.isPlayed).toBe(false);
    expect(byTestId(host, 'library-no-matches')).not.toBeNull();
    expect(pills(host)).toContain('Reset');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('Reset Filters');
    await step('Enter');
    await crossFade();
    expect(byTestId(host, 'library-no-matches')).toBeNull();
    expect(pills(host)).not.toContain('Reset');
    expect(host.querySelector('[data-focused]')?.getAttribute('aria-label')).toContain('Movie 0');
  });

  it('shows an error with Retry when nothing could be loaded', async () => {
    FAIL.value = true;
    const host = await openMovies();
    // One automatic retry after a second, then the error state.
    for (let i = 0; i < 30 && !byTestId(host, 'library-error'); i++) await wait(100);
    expect(byTestId(host, 'library-error')).not.toBeNull();
    FAIL.value = false;
    await step('ArrowDown');
    expect(focusedText(host)).toBe('Try Again');
    await step('Enter');
    await settle();
    await settle();
    expect(byTestId(host, 'library-error')).toBeNull();
    expect(byTestId(host, 'library-count')?.textContent).toBe('150 Movies');
  });

  it('shows the empty state without any movies', async () => {
    TOTAL.value = 0;
    const host = await openMovies();
    await settle();
    expect(byTestId(host, 'library-empty')).not.toBeNull();
    expect(host.querySelector('.library-pill')).toBeNull();
  });

  it('Back: to the first row, then the top bar, then Home', async () => {
    const host = await openMovies();
    await step('ArrowDown');
    await step('ArrowDown');
    await step('ArrowDown');
    await step('ArrowDown');
    await step('ArrowRight');
    expect(host.querySelector('[data-focused]')?.getAttribute('aria-label')).toContain('Movie 13');
    expect(host.querySelector('.library')?.classList.contains('is-scrolled')).toBe(true);
    await step('Escape');
    expect(host.querySelector('[data-focused]')?.getAttribute('aria-label')).toContain('Movie 1,');
    expect(host.querySelector('.library')?.classList.contains('is-scrolled')).toBe(false);
    await step('Escape');
    expect(focusedText(host)).toContain('Movies');
    await step('Escape');
    await settle();
    expect(topScreen(host)).toBe('home');
  });

  it('opens a title and returns to the same tile without reloading the list', async () => {
    const host = await openMovies();
    await step('ArrowDown');
    await step('ArrowDown');
    await step('ArrowDown');
    await step('ArrowRight');
    await step('ArrowRight');
    const label = host.querySelector('[data-focused]')?.getAttribute('aria-label');
    expect(label).toContain('Movie 8');
    const calls = getItems.mock.calls.length;
    await step('Enter');
    await settle();
    expect(topScreen(host)).toBe('detail');
    await step('Escape');
    await settle();
    expect(topScreen(host)).toBe('library');
    expect(host.querySelector('[data-focused]')?.getAttribute('aria-label')).toBe(label);
    // Fresh data: no list request on the way back (pages are still fresh).
    expect(getItems.mock.calls.length).toBe(calls);
  });
});
