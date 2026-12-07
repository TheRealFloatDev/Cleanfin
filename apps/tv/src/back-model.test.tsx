import type * as Core from '@cleanfin/core';
import type { ItemQuery } from '@cleanfin/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { item, library } from './data/fixtures';
import {
  byTestId,
  settle,
  startApp,
  step,
  stopApp,
  topScreen,
  type Harness,
} from './screens/screen-test-utils';
import { makeProfile } from './test-utils';

/**
 * The Back model of the main sections (Home, Movies, Shows, Search,
 * Settings): content → (its own first step) → top bar → Home; the exit
 * question only on Home's top bar.
 */

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  const page = <T,>(items: T[]) =>
    Promise.resolve({ items, totalCount: items.length, startIndex: 0 });
  const titles = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) =>
      item(`${prefix}${String(i)}`, { name: `${prefix} ${String(i)}` }),
    );
  return {
    ...actual,
    getLibraries: vi.fn(() => Promise.resolve([library('movies', 'movies', 'Movies')])),
    getResumeItems: vi.fn(() => page(titles('resume', 3))),
    getNextUp: vi.fn(() => page([])),
    getFavorites: vi.fn(() => page([])),
    getLatestItems: vi.fn(() => Promise.resolve(titles('latest', 5))),
    getItems: vi.fn((_s: unknown, query: ItemQuery) =>
      page(query.searchTerm !== undefined ? [] : titles('title', 30)),
    ),
    getItem: vi.fn((_s: unknown, id: string) => Promise.resolve(item(id))),
    getGenres: vi.fn(() => Promise.resolve(['Drama'])),
    getYears: vi.fn(() => Promise.resolve([2001])),
  };
});

const ANNA = makeProfile('anna');
const NAV = ['Home', 'Movies', 'Shows', 'Search', 'Settings'] as const;

afterEach(() => {
  stopApp();
});

const focused = (): Element | null => document.querySelector('[data-focused]');
const onTopBar = (): boolean => focused()?.closest('.cf-topbar') != null;
const exitPrompt = (h: Harness): boolean =>
  h.host.ownerDocument.querySelector('[data-testid="exit-prompt"]') !== null;

async function start(): Promise<Harness> {
  const h = await startApp({ profiles: [ANNA] });
  h.services.profileStore.setActiveProfile(ANNA.id);
  for (let i = 0; i < 6; i++) await settle();
  expect(topScreen(h.host)).toBe('home');
  return h;
}

/** From anywhere on a main screen with a visible top bar: open a section. */
async function open(section: (typeof NAV)[number]): Promise<void> {
  for (let i = 0; i < 4 && !onTopBar(); i++) await step('ArrowUp');
  expect(onTopBar()).toBe(true);
  for (const key of NAV.map(() => 'ArrowLeft')) await step(key);
  for (let i = 0; i < NAV.indexOf(section); i++) await step('ArrowRight');
  await step('Enter');
  for (let i = 0; i < 4; i++) await settle();
}

describe('Back on the main sections', () => {
  it.each([
    ['Movies', 'library'],
    ['Shows', 'library'],
    ['Settings', 'settings'],
  ] as const)(
    '%s: content → top bar → Home (focus on its top bar), never the exit question',
    async (section, screen) => {
      const h = await start();
      await open(section);
      expect(topScreen(h.host)).toBe(screen);
      // Into the content.
      for (let i = 0; i < 3 && onTopBar(); i++) await step('ArrowDown');
      expect(onTopBar()).toBe(false);
      await step('Escape');
      expect(topScreen(h.host)).toBe(screen);
      expect(onTopBar()).toBe(true);
      expect(exitPrompt(h)).toBe(false);
      await step('Escape');
      await settle();
      expect(topScreen(h.host)).toBe('home');
      expect(onTopBar()).toBe(true);
      expect(exitPrompt(h)).toBe(false);
      // Home's top bar: now Back asks to exit.
      await step('Escape');
      expect(exitPrompt(h)).toBe(true);
    },
  );

  it('Search: keyboard → top bar → Home as it was left (Search opened from Home)', async () => {
    const h = await start();
    await open('Search');
    expect(topScreen(h.host)).toBe('search');
    expect(onTopBar()).toBe(false); // the keyboard
    await step('Escape');
    expect(topScreen(h.host)).toBe('search');
    expect(onTopBar()).toBe(true);
    await step('Escape');
    await settle();
    expect(topScreen(h.host)).toBe('home');
    // Home was still alive: its focus is where Search was opened from.
    expect(focused()?.getAttribute('aria-label')).toBe('Search');
    expect(exitPrompt(h)).toBe(false);
  });

  it('Search opened from Movies: Back ends on Home too', async () => {
    const h = await start();
    await open('Movies');
    await open('Search');
    expect(topScreen(h.host)).toBe('search');
    await step('Escape');
    await step('Escape');
    await settle();
    expect(topScreen(h.host)).toBe('home');
    expect(onTopBar()).toBe(true);
    expect(exitPrompt(h)).toBe(false);
  });

  it('Home: rows → top bar → exit question', async () => {
    const h = await start();
    expect(onTopBar()).toBe(false);
    await step('Escape');
    expect(onTopBar()).toBe(true);
    expect(exitPrompt(h)).toBe(false);
    await step('Escape');
    expect(exitPrompt(h)).toBe(true);
  });
});

describe('Back on "Who is watching?"', () => {
  it('reached via Settings › Switch Profile: Back returns to that profile’s Home', async () => {
    const h = await start();
    await open('Settings');
    const row = byTestId(h.host, 'settings-row-switchProfile');
    row?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 4; i++) await settle();
    expect(topScreen(h.host)).toBe('profiles');
    expect(h.services.profileStore.get().activeProfileId).toBeNull();
    await step('Escape');
    for (let i = 0; i < 4; i++) await settle();
    expect(exitPrompt(h)).toBe(false);
    expect(topScreen(h.host)).toBe('home');
    expect(h.services.profileStore.get().activeProfileId).toBe(ANNA.id);
  });

  it('after a cold start (no profile to return to): Back asks to exit', async () => {
    const h = await startApp({ profiles: [ANNA] });
    for (let i = 0; i < 4; i++) await settle();
    expect(topScreen(h.host)).toBe('profiles');
    await step('Escape');
    expect(exitPrompt(h)).toBe(true);
    expect(h.services.profileStore.get().activeProfileId).toBeNull();
  });
});
