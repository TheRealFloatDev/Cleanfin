import * as core from '@cleanfin/core';
import { createProfileStore, type MediaItem, type Page } from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import { createLocalStorage } from '@cleanfin/platform';
import { render } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { bootstrap, type AppServices } from '../../bootstrap';
import { episode, item, library } from '../../data/fixtures';
import { makeProfile } from '../../test-utils';

// The library calls of core are mocked; everything else (session, images, …) is real.
vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  const page = <T,>(items: T[]) =>
    Promise.resolve({ items, totalCount: items.length, startIndex: 0 });
  return {
    ...actual,
    getLibraries: vi.fn(() => Promise.resolve([library('movies', 'movies', 'Movies')])),
    getResumeItems: vi.fn(() => page([item('r1', { name: 'Resume One' }), item('r2')])),
    getNextUp: vi.fn(() => page([episode('n1', 1, 2)])),
    getFavorites: vi.fn(() => page([item('f1', { name: 'Fav One' })])),
    getLatestItems: vi.fn(() => Promise.resolve([item('l1'), item('l2')])),
    getItems: vi.fn(() => page([])),
    getItem: vi.fn((_s: unknown, id: string) => Promise.resolve(item(id))),
    getNextEpisode: vi.fn(() => Promise.resolve(undefined)),
    getSeasons: vi.fn(() => Promise.resolve([])),
    checkAccessToken: vi.fn(() => Promise.resolve('valid')),
  };
});

let dispose: (() => void) | undefined;
let services: AppServices | undefined;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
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

function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
}

async function startHome(): Promise<HTMLElement> {
  const store = createProfileStore(createLocalStorage(window));
  store.saveProfile(makeProfile('anna'));
  services = await bootstrap({ window });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const s = services;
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
  // Queries resolve, rows render, the start focus settles.
  for (let i = 0; i < 5; i++) await wait(10);
  return host;
}

const focused = (host: HTMLElement): Element | null => host.querySelector('[data-focused]');
const focusedRow = (host: HTMLElement): string | null | undefined =>
  focused(host)?.closest('.cf-list__section')?.querySelector('.cf-rail__title')?.textContent;
const topBar = (host: HTMLElement): Element | null => host.querySelector('.cf-topbar');

describe('HomeScreen', () => {
  it('shows the rows in order and starts on the first card of the first row', async () => {
    const host = await startHome();
    const titles = [...host.querySelectorAll('.home__rows .cf-rail__title')].map(
      (t) => t.textContent,
    );
    // Rows below the viewport (+ overscan) are not mounted yet.
    expect(titles).toEqual(['Continue Watching', 'Up Next', 'My List']);
    expect(focusedRow(host)).toBe('Continue Watching');
    expect(focused(host)?.getAttribute('aria-label')).toContain('Resume One');
    expect(topBar(host)?.classList.contains('is-hidden')).toBe(false);
  });

  it('Up from the first row moves into the top bar', async () => {
    const host = await startHome();
    press('ArrowUp');
    await wait();
    expect(focused(host)?.closest('.cf-topbar')).not.toBeNull();
    expect(focused(host)?.textContent).toContain('Home');
  });

  it('hides the top bar below the first row; Back scrolls up, then the top bar, there it asks to exit', async () => {
    const host = await startHome();
    press('ArrowDown');
    await wait();
    press('ArrowDown');
    await wait(20);
    expect(focusedRow(host)).toBe('My List');
    expect(topBar(host)?.classList.contains('is-hidden')).toBe(true);

    press('ArrowDown');
    await wait(20);
    expect(focusedRow(host)).toBe('New in Movies');

    press('Escape');
    await wait(20);
    expect(focusedRow(host)).toBe('Continue Watching');
    expect(topBar(host)?.classList.contains('is-hidden')).toBe(false);
    expect(host.querySelector('[data-testid="exit-prompt"]')).toBeNull();

    press('Escape');
    await wait();
    expect(host.querySelector('[data-focused]')?.closest('.cf-topbar')).not.toBeNull();
    expect(host.querySelector('[data-testid="exit-prompt"]')).toBeNull();

    press('Escape');
    await wait();
    expect(host.querySelector('[data-testid="exit-prompt"]')).not.toBeNull();
  });

  it('pointer: the top edge brings the hidden top bar back (keys: no edge zone)', async () => {
    const host = await startHome();
    press('ArrowDown');
    await wait();
    press('ArrowDown');
    await wait(20);
    expect(topBar(host)?.classList.contains('is-hidden')).toBe(true);
    // Keys: no hover zone.
    expect(host.querySelector('[data-testid="topnav-edge"]')).toBeNull();
    // The pointer moves somewhere on the rows (pointer mode), then to the top edge.
    document.body.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 900, clientY: 900 }),
    );
    await wait();
    const edge = host.querySelector('[data-testid="topnav-edge"]');
    expect(edge).not.toBeNull();
    edge?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 900, clientY: 4 }));
    await wait(20);
    expect(topBar(host)?.classList.contains('is-hidden')).toBe(false);
    expect(host.querySelector('[data-testid="topnav-edge"]')).toBeNull();
  });
});

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const pageOf = (items: MediaItem[]): Page<MediaItem> => ({
  items,
  totalCount: items.length,
  startIndex: 0,
});
const heroText = (host: HTMLElement): string =>
  host.querySelector('[data-testid="home-hero"]')?.textContent ?? '';

describe('HomeScreen start focus', () => {
  it('is focusable while the first row loads, then focuses and shows the first row – not the row that loaded first', async () => {
    const resume = deferred<Page<MediaItem>>();
    vi.mocked(core.getResumeItems).mockReturnValueOnce(resume.promise);
    const host = await startHome();
    // Continue Watching is still loading: its skeleton holds the focus, the hero waits.
    expect(focused(host)?.classList.contains('home-rail__holder')).toBe(true);
    expect(focusedRow(host)).toBe('Continue Watching');
    expect(heroText(host)).not.toContain('Fav One');
    expect(heroText(host)).not.toContain('Item n1');

    resume.resolve(pageOf([item('r1', { name: 'Resume One' })]));
    for (let i = 0; i < 4; i++) await wait(10);
    expect(focused(host)?.getAttribute('aria-label')).toContain('Resume One');
    expect(heroText(host)).toContain('Resume One');
  });

  it('when the first row turns out empty, the next row takes over', async () => {
    const resume = deferred<Page<MediaItem>>();
    vi.mocked(core.getResumeItems).mockReturnValueOnce(resume.promise);
    const host = await startHome();
    resume.resolve(pageOf([]));
    for (let i = 0; i < 4; i++) await wait(10);
    expect(focusedRow(host)).toBe('Up Next');
    expect(heroText(host)).toContain('Show');
  });

  it('does not pull focus back once the user moved', async () => {
    const resume = deferred<Page<MediaItem>>();
    vi.mocked(core.getResumeItems).mockReturnValueOnce(resume.promise);
    const host = await startHome();
    press('ArrowDown');
    await wait(20);
    expect(focusedRow(host)).toBe('Up Next');
    resume.resolve(pageOf([item('r1', { name: 'Resume One' })]));
    for (let i = 0; i < 4; i++) await wait(10);
    expect(focusedRow(host)).toBe('Up Next');
  });

  it('keeps the focus on the row the user is on when a row above it vanishes', async () => {
    const resume = deferred<Page<MediaItem>>();
    vi.mocked(core.getResumeItems).mockReturnValueOnce(resume.promise);
    const host = await startHome();
    press('ArrowDown');
    await wait(20);
    press('ArrowDown');
    await wait(20);
    expect(focusedRow(host)).toBe('My List');
    const card = focused(host);
    resume.resolve(pageOf([]));
    for (let i = 0; i < 4; i++) await wait(10);
    // The row is not re-mounted: the very same card keeps the focus.
    expect(focusedRow(host)).toBe('My List');
    expect(focused(host)).toBe(card);
    press('ArrowUp');
    await wait(20);
    expect(focusedRow(host)).toBe('Up Next');
  });

  it('shows the description of a My List item once its details arrive, without moving focus', async () => {
    vi.mocked(core.getItem).mockImplementation((_s: unknown, id: string) =>
      Promise.resolve(item(id, { name: 'Fav One', overview: 'A story told late.' })),
    );
    const host = await startHome();
    press('ArrowDown');
    await wait(20);
    press('ArrowDown');
    await wait(20);
    const card = focused(host);
    expect(card?.getAttribute('aria-label')).toContain('Fav One');
    await wait(600); // focus settles (hero), then the details are prefetched
    for (let i = 0; i < 3; i++) await wait(10);
    expect(heroText(host)).toContain('Fav One');
    expect(heroText(host)).toContain('A story told late.');
    expect(focused(host)).toBe(card);
  });

  it('shows the rows that loaded although the libraries (/UserViews) failed', async () => {
    vi.mocked(core.getLibraries).mockRejectedValue(new Error('views failed'));
    const host = await startHome();
    await wait(1200); // the query's one retry
    expect(host.querySelector('[data-testid="home-error"]')).toBeNull();
    expect(focusedRow(host)).toBe('Continue Watching');
    vi.mocked(core.getLibraries).mockReset();
    vi.mocked(core.getLibraries).mockImplementation(() =>
      Promise.resolve([library('movies', 'movies', 'Movies')]),
    );
  });

  it('after Retry the first row gets the focus; "Sign In Again" is offered', async () => {
    const fail = (): Promise<never> => Promise.reject(new Error('network'));
    vi.mocked(core.getLibraries).mockImplementation(fail);
    vi.mocked(core.getResumeItems).mockImplementation(fail);
    vi.mocked(core.getNextUp).mockImplementation(fail);
    vi.mocked(core.getFavorites).mockImplementation(fail);
    vi.mocked(core.getItems).mockImplementation(fail);
    const host = await startHome();
    await wait(1200);
    for (let i = 0; i < 3; i++) await wait(10);
    expect(host.querySelector('[data-testid="home-error"]')).not.toBeNull();
    const labels = [...host.querySelectorAll('[data-testid="home-error"] [role=button]')].map(
      (b) => b.querySelector('.cf-control__label')?.textContent,
    );
    expect(labels).toEqual(['Try Again', 'Sign In Again', 'Switch Profile']);

    vi.mocked(core.getLibraries).mockImplementation(() =>
      Promise.resolve([library('movies', 'movies', 'Movies')]),
    );
    vi.mocked(core.getResumeItems).mockImplementation(() =>
      Promise.resolve(pageOf([item('r1', { name: 'Resume One' })])),
    );
    vi.mocked(core.getNextUp).mockImplementation(() =>
      Promise.resolve(pageOf([episode('n1', 1, 2)])),
    );
    vi.mocked(core.getFavorites).mockImplementation(() => Promise.resolve(pageOf([])));
    vi.mocked(core.getItems).mockImplementation(() => Promise.resolve(pageOf([])));
    expect(focused(host)?.textContent).toContain('Try Again');
    press('Enter');
    for (let i = 0; i < 6; i++) await wait(10);
    expect(host.querySelector('[data-testid="home-error"]')).toBeNull();
    expect(focused(host)?.getAttribute('aria-label')).toContain('Resume One');
  });

  describe('nothing loads and every request fails without HTTP status', () => {
    const failAll = (): void => {
      const fail = (): Promise<never> =>
        Promise.reject(new core.NetworkError('Failed to fetch', { url: 'http://jf.local' }));
      vi.mocked(core.getLibraries).mockImplementation(fail);
      vi.mocked(core.getResumeItems).mockImplementation(fail);
      vi.mocked(core.getNextUp).mockImplementation(fail);
      vi.mocked(core.getFavorites).mockImplementation(fail);
      vi.mocked(core.getItems).mockImplementation(fail);
    };
    afterEach(() => {
      vi.mocked(core.getLibraries).mockImplementation(() =>
        Promise.resolve([library('movies', 'movies', 'Movies')]),
      );
      vi.mocked(core.getResumeItems).mockImplementation(() =>
        Promise.resolve(pageOf([item('r1', { name: 'Resume One' })])),
      );
      vi.mocked(core.getNextUp).mockImplementation(() => Promise.resolve(pageOf([])));
      vi.mocked(core.getFavorites).mockImplementation(() => Promise.resolve(pageOf([])));
      vi.mocked(core.getItems).mockImplementation(() => Promise.resolve(pageOf([])));
      vi.mocked(core.checkAccessToken).mockImplementation(() => Promise.resolve('valid'));
    });

    it('server reachable but the token fails (proxy 401 without CORS): signed out like a 401', async () => {
      failAll();
      vi.mocked(core.checkAccessToken).mockImplementation(() => Promise.resolve('suspect'));
      const host = await startHome();
      let sawError = false;
      for (
        let i = 0;
        i < 30 && host.querySelector('[data-testid="screen-profiles"]') === null;
        i++
      ) {
        await wait(50);
        if (host.querySelector('[data-testid="home-error"]')) sawError = true;
      }
      // Never the generic "Home could not be loaded": straight to "Who's watching?", marked signed out.
      expect(sawError).toBe(false);
      expect(host.querySelector('[data-testid="screen-profiles"]')).not.toBeNull();
      expect(services?.profileStore.get().activeProfileId).toBeNull();
      expect(host.textContent).toContain('Signed out');
    });

    it('server unreachable: the generic error stays', async () => {
      failAll();
      vi.mocked(core.checkAccessToken).mockImplementation(() => Promise.resolve('unreachable'));
      const host = await startHome();
      await wait(1200);
      for (let i = 0; i < 3; i++) await wait(10);
      expect(host.querySelector('[data-testid="home-error"]')).not.toBeNull();
      expect(services?.profileStore.get().activeProfileId).toBe('srv1:anna');
    });
  });
});
