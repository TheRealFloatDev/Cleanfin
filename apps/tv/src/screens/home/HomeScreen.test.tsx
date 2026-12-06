import { createProfileStore } from '@cleanfin/core';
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
  };
});

let dispose: (() => void) | undefined;
let services: AppServices | undefined;

beforeEach(() => {
  localStorage.clear();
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

  it('hides the top bar below the first row; Back scrolls up, Back at the top asks to exit', async () => {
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
    expect(host.querySelector('[data-testid="exit-prompt"]')).not.toBeNull();
  });
});
