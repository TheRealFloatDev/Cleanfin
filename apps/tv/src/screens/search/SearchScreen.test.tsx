import * as core from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import type { ItemQuery, MediaItem, Page } from '@cleanfin/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { episode, item, library } from '../../data/fixtures';
import { makeProfile } from '../../test-utils';
import {
  hold,
  press,
  settle,
  startApp,
  stopApp,
  topScreen,
  type Harness,
} from '../screen-test-utils';
import { recentKey } from './recent';

const CATALOGUE: MediaItem[] = [
  item('m1', { name: 'Night of the Living Dead', productionYear: 1968 }),
  item('m2', { name: 'Nightcrawler', productionYear: 2014 }),
  item('m3', { name: 'Dune', productionYear: 2021 }),
  item('s1', { kind: 'Series', name: 'Night Court' }),
  episode('e1', 1, 3, { name: 'Alone in the Night', seriesId: 'show1', seriesName: 'Pioneer One' }),
];

function searchPage(query: ItemQuery): Page<MediaItem> {
  const term = (query.searchTerm ?? query.nameStartsWith ?? '').toLowerCase();
  const types = query.includeItemTypes ?? [];
  const items = CATALOGUE.filter((i) => {
    if (!types.includes(i.kind)) return false;
    const name = i.name.toLowerCase();
    return query.nameStartsWith ? name.startsWith(term) : name.includes(term);
  });
  return { items, totalCount: items.length, startIndex: 0 };
}

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  const page = <T,>(items: T[]) =>
    Promise.resolve({ items, totalCount: items.length, startIndex: 0 });
  return {
    ...actual,
    getLibraries: vi.fn(() => Promise.resolve([library('movies', 'movies', 'Movies')])),
    getResumeItems: vi.fn(() => page([item('r1', { name: 'Resume One' })])),
    getNextUp: vi.fn(() => page([])),
    getFavorites: vi.fn(() => page([])),
    getLatestItems: vi.fn(() => Promise.resolve([])),
    getItems: vi.fn((_s: unknown, query: ItemQuery) => {
      if (query.searchTerm !== undefined || query.nameStartsWith !== undefined) {
        return Promise.resolve(searchPage(query));
      }
      // "Recently added" suggestions (Home's collections ask for BoxSets).
      return page(
        query.includeItemTypes?.includes('Movie') ? [item('new1', { name: 'Newest' })] : [],
      );
    }),
    getItem: vi.fn((_s: unknown, id: string) =>
      Promise.resolve(item(id, { kind: id === 'show1' ? 'Series' : 'Movie' })),
    ),
    getNextEpisode: vi.fn(() => Promise.resolve(undefined)),
    getSeasons: vi.fn(() =>
      Promise.resolve([item('season-1', { kind: 'Season', name: 'Season 1', indexNumber: 1 })]),
    ),
    getEpisodes: vi.fn(() =>
      page([
        episode('e0', 1, 1, { seriesId: 'show1' }),
        episode('e2', 1, 2, { seriesId: 'show1' }),
        episode('e1', 1, 3, { seriesId: 'show1', name: 'Alone in the Night' }),
      ]),
    ),
    getSimilarItems: vi.fn(() => Promise.resolve([])),
    getLocalTrailers: vi.fn(() => Promise.resolve([])),
  };
});

afterEach(() => {
  stopApp();
  vi.clearAllMocks();
});

const wait = (ms = 0): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Debounce (250 ms) + mocked requests + render. */
const results = async (): Promise<void> => {
  await wait(300);
  await settle();
};

const PROFILE = makeProfile('anna');

async function openSearch(): Promise<Harness> {
  const h = await startApp({ profiles: [PROFILE] });
  h.services.profileStore.setActiveProfile(PROFILE.id);
  for (let i = 0; i < 5; i++) await wait(10);
  // Home → top bar → Search.
  press('ArrowUp');
  await settle();
  for (let i = 0; i < 3; i++) {
    press('ArrowRight');
    await settle();
  }
  press('Enter');
  for (let i = 0; i < 5; i++) await wait(10);
  return h;
}

const focusedEl = (): Element | null => document.querySelector('[data-focused]');
const focusedKey = (): string | null => focusedEl()?.getAttribute('data-key') ?? null;
const focusedLabel = (): string => focusedEl()?.getAttribute('aria-label') ?? '';
const focusedRail = (): string | null | undefined =>
  focusedEl()?.closest('.cf-rail')?.querySelector('.cf-rail__title')?.textContent;
const query = (h: Harness): string =>
  h.host.querySelector('.search-query__text')?.textContent ?? '';
const railTitles = (h: Harness): (string | null)[] =>
  [...h.host.querySelectorAll('[data-testid="search-results"] .cf-rail__title')].map(
    (t) => t.textContent,
  );

/** Presses a key as a physical keyboard would (keydown + keyup on the document). */
function typeKeys(text: string): void {
  for (const key of Array.from(text)) press(key);
}

async function step(key: string, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    press(key);
    await settle();
  }
}

describe('SearchScreen', () => {
  it('opens from the top bar on the keyboard; Back: top bar, then Home and its focus', async () => {
    const h = await openSearch();
    expect(topScreen(h.host)).toBe('search');
    expect(focusedKey()).toBe('a');
    // Before typing: the quiet suggestions rail.
    expect(railTitles(h)).toEqual(['Recently Added']);
    // Newest first: only the date runs descending (ties in A–Z order).
    expect(
      vi
        .mocked(core.getItems)
        .mock.calls.find(([, q]) => q?.includeItemTypes?.includes('Movie'))?.[1],
    ).toMatchObject({
      sortBy: ['DateCreated', 'SortName'],
      sortOrder: ['Descending', 'Ascending'],
    });
    await step('Escape');
    expect(topScreen(h.host)).toBe('search');
    expect(focusedEl()?.closest('.cf-topbar')).not.toBeNull();
    await step('Escape');
    await wait(50);
    expect(topScreen(h.host)).toBe('home');
    expect(focusedEl()?.closest('.cf-topbar')).not.toBeNull();
    expect(focusedLabel() || focusedEl()?.textContent).toContain('Search');
  });

  it('types with the on-screen keyboard and from a physical keyboard anywhere', async () => {
    const h = await openSearch();
    // On-screen: OK on "a", then Right + OK on "b".
    await step('Enter');
    await step('ArrowRight');
    await step('Enter');
    expect(query(h)).toBe('ab');
    // Physical keys, Space included; Backspace deletes instead of going back.
    typeKeys('c d');
    await settle();
    expect(query(h)).toBe('abc d');
    await step('Backspace', 2);
    expect(query(h)).toBe('abc');
    expect(topScreen(h.host)).toBe('search');
    // Typing works with the focus in the top bar as well.
    await step('ArrowUp');
    expect(focusedEl()?.closest('.cf-topbar')).not.toBeNull();
    typeKeys('x');
    await settle();
    expect(query(h)).toBe('abcx');
    await step('Backspace', 4);
    expect(query(h)).toBe('');
    expect(topScreen(h.host)).toBe('search');
    // Backspace on an empty query is Back (as everywhere else): from the top bar, Home.
    await step('Backspace');
    await wait(50);
    expect(topScreen(h.host)).toBe('home');
  });

  it('a digit from the number keys of the remote never turns the next OK into "search"', async () => {
    const h = await openSearch();
    press('2'); // number key on the remote
    await settle();
    expect(query(h)).toBe('2');
    await step('Enter'); // OK on the focused on-screen key "a" types it
    expect(query(h)).toBe('2a');
    // A letter proves a physical keyboard: its Enter searches (nothing typed).
    typeKeys('b');
    await settle();
    await step('Enter');
    expect(query(h)).toBe('2ab');
  });

  it('groups results by kind, best group first; Right enters the first rail, Left/Back return to the last key', async () => {
    const h = await openSearch();
    typeKeys('night');
    await results();
    expect(railTitles(h)).toEqual(['Movies', 'TV Shows', 'Episodes']);
    expect(focusedKey()).toBe('a');
    // Move to "c", then to the right edge of the row, then into the results.
    await step('ArrowRight', 2);
    expect(focusedKey()).toBe('c');
    await step('ArrowRight', 3);
    expect(focusedKey()).toBe('f');
    await step('ArrowRight');
    expect(focusedRail()).toBe('Movies');
    expect(focusedLabel()).toContain('Night of the Living Dead');
    await step('ArrowDown');
    expect(focusedRail()).toBe('TV Shows');
    // Left from the first tile: back to the key used last.
    await step('ArrowLeft');
    expect(focusedKey()).toBe('f');
    // Right again enters the first rail, not the one visited last.
    await step('ArrowRight');
    expect(focusedRail()).toBe('Movies');
    await step('ArrowRight');
    expect(focusedLabel()).toContain('Nightcrawler');
    // Back from the results: the keyboard, not leaving the screen.
    await step('Escape');
    expect(focusedKey()).toBe('f');
    expect(topScreen(h.host)).toBe('search');
  });

  it('keeps the focus on a tile that survives new results; returns it to the keyboard when the tile is gone', async () => {
    const h = await openSearch();
    typeKeys('night');
    await results();
    await step('ArrowRight', 6);
    await step('ArrowRight');
    expect(focusedLabel()).toContain('Nightcrawler');
    // "nightc": Nightcrawler survives (now first) – the focus follows it.
    typeKeys('c');
    await results();
    expect(railTitles(h)).toEqual(['Movies']);
    expect(focusedLabel()).toContain('Nightcrawler');
    // "nightcx": nothing left – the focus goes back to the key used last.
    typeKeys('x');
    await results();
    expect(focusedKey()).toBe('f');
    expect(h.host.querySelector('[data-testid="search-no-results"]')?.textContent).toContain(
      'nightcx',
    );
  });

  it('shows a new answer from the top, even after scrolling down the previous one', async () => {
    const h = await openSearch();
    typeKeys('night');
    await results();
    await step('ArrowRight', 6);
    await step('ArrowDown', 2);
    expect(focusedRail()).toBe('Episodes');
    typeKeys('zz');
    await results();
    expect(focusedKey()).toBe('f');
    expect(h.host.querySelector('[data-testid="search-no-results"]')).not.toBeNull();
    const track = h.host.querySelector<HTMLElement>(
      '[data-testid="search-results"] .cf-list__track',
    );
    expect(track?.style.transform ?? '').not.toMatch(/-\d/);
  });

  it('keeps recent searches per profile: ✓ saves, OK searches again, long OK removes', async () => {
    const h = await openSearch();
    typeKeys('dune');
    await results();
    // ✓ (done): the search is kept and the focus goes to its results.
    h.manager.focus('search-keyboard-done');
    await settle();
    await step('Enter');
    expect(focusedLabel()).toContain('Dune');
    expect(localStorage.getItem(`cleanfin:${recentKey(PROFILE.id)}`)).toBe('["dune"]');

    // Clear the query: recent searches appear above the suggestions.
    await step('Escape');
    await step('Backspace', 4);
    expect(railTitles(h)).toEqual(['Recently Added']);
    expect(h.host.querySelector('.search-recent')?.textContent).toContain('dune');

    // OK on the recent search runs it and enters its results (Right from ✓ enters the column).
    await step('ArrowRight');
    expect(focusedEl()?.textContent).toContain('dune');
    await step('Enter');
    await results();
    expect(query(h)).toBe('dune');
    expect(focusedLabel()).toContain('Dune');

    // Long OK on a recent search removes it.
    await step('Escape');
    await step('Backspace', 4);
    await step('ArrowRight');
    await hold('Enter');
    expect(h.host.querySelector('.search-recent')).toBeNull();
    expect(localStorage.getItem(`cleanfin:${recentKey(PROFILE.id)}`)).toBeNull();
  });

  it('opens an episode as its show at that episode; Back restores query, results and focus', async () => {
    const h = await openSearch();
    typeKeys('night');
    await results();
    await step('ArrowRight', 6);
    await step('ArrowDown', 2);
    expect(focusedRail()).toBe('Episodes');
    await step('Enter');
    for (let i = 0; i < 10; i++) await wait(20);
    expect(topScreen(h.host)).toBe('detail');
    expect(vi.mocked(core.getItem).mock.calls.some(([, id]) => id === 'show1')).toBe(true);
    // The show opens on the searched episode.
    expect(focusedLabel()).toContain('Alone in the Night');

    await step('Escape');
    for (let i = 0; i < 10; i++) await wait(20);
    expect(topScreen(h.host)).toBe('search');
    expect(query(h)).toBe('night');
    // Same scroll position: the rails far above the focused one are not mounted.
    expect(railTitles(h)).toEqual(['TV Shows', 'Episodes']);
    expect(focusedRail()).toBe('Episodes');
    expect(focusedLabel()).toContain('Pioneer One');
    // The search was kept.
    expect(localStorage.getItem(`cleanfin:${recentKey(PROFILE.id)}`)).toBe('["night"]');
  });

  it('long OK on a result opens its context menu', async () => {
    const h = await openSearch();
    typeKeys('dune');
    await results();
    await step('ArrowRight', 6);
    await hold('Enter');
    expect(h.host.ownerDocument.querySelector('.cf-menu')).not.toBeNull();
    // The menu is modal: typing does not edit the query behind it.
    typeKeys('q');
    await settle();
    expect(query(h)).toBe('dune');
  });
});
