import { createProfileStore, type MediaItem } from '@cleanfin/core';
import * as core from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import { createLocalStorage } from '@cleanfin/platform';
import { render } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { bootstrap, type AppServices } from '../../bootstrap';
import { episode, item, library, source, userData } from '../../data/fixtures';
import { makeProfile } from '../../test-utils';

/**
 * Detail page against mocked core calls. The home screen opens with one
 * "New in …" row whose single tile is `state.tile`; OK opens its page.
 */
const state = {
  tile: item('show', { kind: 'Series', name: 'The Show' }),
  /** What `getItem` returns, if not the tile (the full item behind a list item). */
  full: undefined as MediaItem | undefined,
  s1e2Played: false,
  itemFails: false,
  seasonsFail: false,
  episodesFail: false,
  trailers: [] as MediaItem[],
  collection: [] as MediaItem[],
};
const s1 = item('season-1', { kind: 'Season', name: 'Season 1', indexNumber: 1, seriesId: 'show' });
const s2 = item('season-2', { kind: 'Season', name: 'Season 2', indexNumber: 2, seriesId: 'show' });
const eps = (season: number): MediaItem[] =>
  [1, 2].map((n) =>
    episode(`s${String(season)}e${String(n)}`, season, n, {
      userData: userData({ played: season === 1 && (n === 1 || state.s1e2Played) }),
    }),
  );

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  const page = <T,>(items: T[]) =>
    Promise.resolve({ items, totalCount: items.length, startIndex: 0 });
  return {
    ...actual,
    getLibraries: vi.fn(() => Promise.resolve([library('shows', 'tvshows', 'Shows')])),
    getResumeItems: vi.fn(() => page([])),
    getNextUp: vi.fn(() => page([])),
    getFavorites: vi.fn(() => page([])),
    getLatestItems: vi.fn(() => Promise.resolve([state.tile])),
    getItems: vi.fn(() => page([])),
    getCollectionItems: vi.fn(() => page(state.collection)),
    getItem: vi.fn(() =>
      state.itemFails
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(state.full ?? state.tile),
    ),
    getSimilarItems: vi.fn(() => Promise.resolve([])),
    getLocalTrailers: vi.fn(() => Promise.resolve(state.trailers)),
    getSeasons: vi.fn(() =>
      state.seasonsFail ? Promise.reject(new Error('offline')) : Promise.resolve([s1, s2]),
    ),
    getEpisodes: vi.fn((_s: unknown, _id: string, o: { seasonId: string }) =>
      state.episodesFail
        ? Promise.reject(new Error('offline'))
        : page(eps(o.seasonId === 'season-1' ? 1 : 2)),
    ),
    getNextEpisode: vi.fn(() => Promise.resolve(state.s1e2Played ? eps(2)[0] : eps(1)[1])),
    setPlayed: vi.fn(() => {
      state.s1e2Played = true;
      return Promise.resolve(userData({ played: true }));
    }),
    getUserData: vi.fn(() => Promise.resolve(userData())),
  };
});

let dispose: (() => void) | undefined;
let services: AppServices | undefined;

beforeEach(() => {
  localStorage.clear();
  state.tile = item('show', { kind: 'Series', name: 'The Show' });
  state.full = undefined;
  state.s1e2Played = false;
  state.itemFails = false;
  state.seasonsFail = false;
  state.episodesFail = false;
  state.trailers = [];
  state.collection = [];
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  (services?.platform as { dispose?: () => void } | undefined)?.dispose?.();
  services = undefined;
});

const wait = (ms = 0): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const settle = async (rounds = 10): Promise<void> => {
  for (let i = 0; i < rounds; i++) await wait(10);
};
function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
}
async function hold(key: string): Promise<void> {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await wait(650);
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
  await wait(20);
}
const focused = (): Element | null => document.querySelector('[data-focused]');
const focusedLabel = (): string | null => {
  const el = focused();
  return el?.getAttribute('aria-label') ?? el?.textContent ?? null;
};
/** The page's main action (first button of the header). */
const mainAction = (): Element | null =>
  document.querySelector('.detail-header__actions [role=button]');
const buttonLabels = (): string[] =>
  [...document.querySelectorAll('[role=button] .cf-control__label')].map((l) => l.textContent);
const selectedPill = (): string | null =>
  document.querySelector('.episodes__pill.is-selected')?.textContent ?? null;

/** Starts the app, waits for home and opens the page of the (only) tile. */
async function openDetail(options: { thenPlay?: boolean } = {}): Promise<AppServices> {
  const store = createProfileStore(createLocalStorage(window));
  store.saveProfile(makeProfile('anna'));
  services = await bootstrap({ window });
  const s = services;
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(
    () => (
      <App
        services={s}
        routerOptions={{
          schedule: (cb) => {
            cb();
          },
          selectGuardMs: 0,
        }}
      />
    ),
    host,
  );
  await wait();
  s.profileStore.setActiveProfile('srv1:anna');
  await settle(8);
  press('Enter');
  // "Play" while the page is still flying in (the double-OK guard is off here).
  if (options.thenPlay) press('Enter');
  await settle();
  expect(document.querySelector('[data-testid=screen-detail]')).not.toBeNull();
  return s;
}

describe('DetailScreen', () => {
  it('loads its sections even when covered at once by the player (Back shows a full page)', async () => {
    state.tile = item('movie', { kind: 'Movie', name: 'A Movie' });
    const similar = vi.mocked(core.getSimilarItems);
    similar.mockClear();
    await openDetail({ thenPlay: true });
    expect(document.querySelector('[data-testid=screen-player]')).not.toBeNull();
    expect(similar).toHaveBeenCalled();
  });

  it('keeps the season and the focused episode after marking the last episode of the season watched', async () => {
    await openDetail();
    press('ArrowDown'); // into the episode rail (pre-focused: S1 E2, the next episode)
    await settle(5);
    const before = focusedLabel();
    expect(before).toContain('Episode 2');
    expect(selectedPill()).toContain('1');

    await hold('Enter'); // long OK → menu
    press('ArrowDown'); // Play → Mark as Watched
    await wait(20);
    press('Enter');
    await settle(20);

    // The show's next episode moved to S2 E1; the user did not ask to change seasons.
    expect(selectedPill()).toContain('1');
    expect(focusedLabel()).toBe(before);
  });

  it('shows an inline error with Retry when the details fail behind the list item', async () => {
    state.tile = item('movie', { kind: 'Movie', name: 'A Movie' });
    state.itemFails = true;
    await openDetail();
    await wait(1200); // first attempt + one retry (1 s back-off)
    await settle();
    expect(document.querySelector('[data-testid=detail-inline-error]')).not.toBeNull();
    // The page still shows the list item (title), not a full-screen error.
    expect(document.querySelector('[data-testid=detail-error]')).toBeNull();
    expect(document.querySelector('.detail-header__title')?.textContent).toBe('A Movie');

    state.itemFails = false;
    press('ArrowRight'); // Play → Try Again
    await wait(20);
    expect(focusedLabel()).toBe('Try Again');
    press('Enter');
    await settle();
    expect(document.querySelector('[data-testid=detail-inline-error]')).toBeNull();
  });

  it('episodes that fail to load show a focusable Retry in place of the rail', async () => {
    state.seasonsFail = true;
    state.episodesFail = true;
    await openDetail();
    await wait(1200);
    await settle();
    expect(document.querySelector('[data-testid=episodes-error]')).not.toBeNull();
    press('ArrowDown');
    await settle(3);
    expect(focusedLabel()).toBe('Try Again');
    expect(focused()?.closest('.episodes')).not.toBeNull();

    state.seasonsFail = false;
    state.episodesFail = false;
    press('Enter');
    await settle();
    expect(document.querySelector('[data-testid=episodes-error]')).toBeNull();
    expect(selectedPill()).toContain('1');
  });

  it('shows each section once when the cast arrives after the list item', async () => {
    // The list item (home row) has no people; the full item adds the cast above the file info.
    state.tile = item('movie', { kind: 'Movie', name: 'A Movie', mediaSources: [source()] });
    const full = item('movie', {
      kind: 'Movie',
      name: 'A Movie',
      mediaSources: [source()],
      people: [{ serverId: 'srv1', id: 'p1', name: 'Ada Actor', type: 'Actor', role: 'Hero' }],
    });
    vi.mocked(core.getItem).mockImplementationOnce(async () => {
      await wait(50);
      return full;
    });
    await openDetail();
    await wait(100);
    await settle();
    const titles = [...document.querySelectorAll('[data-testid=screen-detail] .cf-list__section')]
      .map((s) => s.querySelector('h2, .cf-rail__title, .detail-file__title')?.textContent ?? '')
      .filter(Boolean);
    expect(titles.filter((t) => t === 'Cast & Crew')).toHaveLength(1);
    expect(titles).toContain('File Info');
  });

  it('Back from a scrolled page returns to the top (main action) first, then leaves', async () => {
    state.tile = item('movie', {
      kind: 'Movie',
      name: 'A Movie',
      mediaSources: [source()],
      people: [{ serverId: 'srv1', id: 'p1', name: 'Ada Actor', type: 'Actor', role: 'Hero' }],
    });
    await openDetail();
    await settle();
    expect(focused()).toBe(mainAction());
    // Off the main action, then down into the cast.
    press('ArrowRight');
    await wait(20);
    expect(focused()).not.toBe(mainAction());
    press('ArrowDown');
    await settle();
    expect(focusedLabel()).toContain('Ada Actor');
    press('Escape');
    await settle();
    expect(document.querySelector('[data-testid=screen-detail]')).not.toBeNull();
    expect(focused()).toBe(mainAction());
    // At the top: Back leaves.
    press('Escape');
    await settle();
    expect(document.querySelector('[data-testid=screen-detail]')).toBeNull();
  });

  it('plays the first local trailer from its start; no button without one', async () => {
    state.tile = item('movie', { kind: 'Movie', name: 'A Movie', localTrailerCount: 1 });
    state.trailers = [item('trailer-1', { kind: 'Trailer' })];
    await openDetail();
    await settle();
    expect(buttonLabels()).toContain('Trailer');
    // Move to the trailer button (last in the row) and press OK.
    for (let i = 0; i < 4 && focusedLabel() !== 'Trailer'; i++) {
      press('ArrowRight');
      await wait(20);
    }
    expect(focusedLabel()).toBe('Trailer');
    press('Enter');
    await settle();
    expect(document.querySelector('[data-testid=screen-player]')).not.toBeNull();
  });

  it('a movie without local trailers has no trailer button', async () => {
    state.tile = item('movie', { kind: 'Movie', name: 'A Movie' });
    await openDetail();
    await settle();
    expect(buttonLabels()).toContain('Play');
    expect(buttonLabels()).not.toContain('Trailer');
  });

  it('a collection: years and count, plays its first unwatched title, lists its titles', async () => {
    state.tile = item('box', { kind: 'BoxSet', name: 'The Trilogy' });
    state.collection = [
      item('part-1', {
        name: 'Part One',
        productionYear: 1977,
        userData: userData({ played: true }),
      }),
      item('part-2', {
        name: 'Part Two',
        productionYear: 1980,
        durationSeconds: 7000,
        userData: userData({ positionSeconds: 1200 }),
      }),
      item('part-3', { name: 'Part Three', productionYear: 1983 }),
    ];
    await openDetail();
    await settle();
    expect(document.querySelector('.detail-header__facts')?.textContent).toBe(
      '1977–1983 · 3 Titles',
    );
    // A generic main button; the title it plays is named beside it.
    expect(buttonLabels()).toContain('Resume');
    expect(buttonLabels()).toContain('Start Over');
    expect(buttonLabels()).not.toContain('Mark as Watched');
    expect(focusedLabel()).toContain('Resume');
    expect(document.querySelector('[data-testid=detail-collection-target]')?.textContent).toBe(
      'Continues “Part Two”',
    );
    press('ArrowDown');
    await settle(3);
    // The rail starts on that title.
    expect(focusedLabel()).toContain('Part Two');
    press('ArrowUp');
    await settle(3);
    press('Enter');
    await settle();
    expect(document.querySelector('[data-testid=screen-player]')).not.toBeNull();
  });
});
