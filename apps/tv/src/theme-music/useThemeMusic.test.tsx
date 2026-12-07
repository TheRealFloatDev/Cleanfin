import { getThemeSongs } from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  byTestId,
  press,
  settle,
  startApp,
  stopApp,
  topScreen,
  type Harness,
} from '../screens/screen-test-utils';
import { makeProfile } from '../test-utils';
import type * as Service from './service';
import type { ThemeMusicService, ThemeMusicRequest } from './service';

/**
 * The detail page's hook against a fake service: when it asks for music,
 * what it loads, and how it stops (fade on Back, cut when video starts,
 * everything off when the app is hidden).
 */
const fake = vi.hoisted(() => ({
  requests: [] as unknown[],
  stops: [] as { ticket: number; immediate: boolean }[],
  stopAll: 0,
}));

vi.mock('./service', async (importOriginal) => {
  const actual = await importOriginal<typeof Service>();
  let next = 0;
  const service: ThemeMusicService = {
    play: (request: ThemeMusicRequest) => {
      fake.requests.push(request);
      next += 1;
      return next;
    },
    stop: (ticket: number, options?: { immediate?: boolean }) => {
      fake.stops.push({ ticket, immediate: options?.immediate === true });
    },
    stopAll: () => {
      fake.stopAll += 1;
    },
    state: () => 'idle',
  } as unknown as ThemeMusicService;
  return { ...actual, themeMusic: () => service };
});

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  const { item, library } = await import('../data/fixtures');
  const page = <T,>(items: T[]) =>
    Promise.resolve({ items, totalCount: items.length, startIndex: 0 });
  const trailers = [item('trailer-1', { kind: 'Trailer' })];
  const movie = item('movie', { kind: 'Movie', name: 'A Movie', localTrailerCount: 1 });
  return {
    ...actual,
    getLibraries: vi.fn(() => Promise.resolve([library('movies', 'movies', 'Movies')])),
    getResumeItems: vi.fn(() => page([])),
    getNextUp: vi.fn(() => page([])),
    getFavorites: vi.fn(() => page([])),
    getLatestItems: vi.fn(() => Promise.resolve([movie])),
    getItems: vi.fn(() => page([])),
    getItem: vi.fn(() => Promise.resolve(movie)),
    getSimilarItems: vi.fn(() => Promise.resolve([])),
    getLocalTrailers: vi.fn(() => Promise.resolve(trailers)),
    getThemeSongs: vi.fn(() => Promise.resolve([{ id: 'song-1', name: 'Theme' }])),
  };
});

const ANNA = makeProfile('anna');

beforeEach(() => {
  fake.requests = [];
  fake.stops = [];
  fake.stopAll = 0;
  vi.mocked(getThemeSongs).mockClear();
});
afterEach(() => {
  stopApp();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

async function openDetail(themeMusic: boolean): Promise<Harness> {
  const harness = await startApp({ profiles: [ANNA], active: ANNA.id });
  harness.services.settings.update({ themeMusic });
  const tile = byTestId(harness.host, `profile-${ANNA.id}`);
  tile?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle(8);
  press('Enter');
  await settle(5);
  expect(byTestId(harness.host, 'screen-detail')).not.toBeNull();
  return harness;
}

const firstRequest = (): ThemeMusicRequest => fake.requests[0] as ThemeMusicRequest;

describe('useThemeMusic on the detail page', () => {
  it('stays silent while the setting is off (the default)', async () => {
    await openDetail(false);
    expect(fake.requests).toHaveLength(0);
  });

  it('asks for the item’s theme song and streams the file as it is (no transcoding session)', async () => {
    await openDetail(true);
    expect(fake.requests).toHaveLength(1);
    const url = await firstRequest().load(new AbortController().signal);
    expect(getThemeSongs).toHaveBeenCalledWith(expect.anything(), 'movie', expect.anything());
    expect(url).toContain('/Audio/song-1/stream');
    expect(url).toContain('static=true');
    expect(url).not.toContain('deviceId');
  });

  it('plays once per page visit: back from the player it does not start again', async () => {
    await openDetail(true);
    firstRequest().onStart?.(); // the song started
    for (let i = 0; i < 4; i++) {
      const label = document.querySelector('[data-focused] .cf-control__label')?.textContent;
      if (label === 'Trailer') break;
      press('ArrowRight');
      await settle();
    }
    press('Enter');
    await settle(5);
    expect(document.querySelector('[data-testid=screen-player]')).not.toBeNull();
    for (let i = 0; i < 3 && topScreen(document.body) === 'player'; i++) {
      press('Escape');
      await settle(8);
    }
    expect(topScreen(document.body)).toBe('detail');
    expect(fake.requests).toHaveLength(1);
  });

  it('fades out on Back', async () => {
    await openDetail(true);
    press('Escape');
    await settle(5);
    expect(fake.stops).toEqual([{ ticket: expect.any(Number) as number, immediate: false }]);
  });

  it('cuts at once when a trailer (the player) opens', async () => {
    await openDetail(true);
    for (let i = 0; i < 4; i++) {
      const label = document.querySelector('[data-focused] .cf-control__label')?.textContent;
      if (label === 'Trailer') break;
      press('ArrowRight');
      await settle();
    }
    press('Enter');
    await settle(5);
    expect(document.querySelector('[data-testid=screen-player]')).not.toBeNull();
    expect(fake.stops).toEqual([{ ticket: expect.any(Number) as number, immediate: true }]);
  });

  it('stops everything while the app is hidden and asks again when it returns', async () => {
    await openDetail(true);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(fake.stops).toHaveLength(1);
    expect(fake.stopAll).toBe(1);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(fake.requests).toHaveLength(2);
  });

  it('switching the setting off stops the song', async () => {
    const { services } = await openDetail(true);
    services.settings.update({ themeMusic: false });
    await settle();
    expect(fake.stops).toEqual([{ ticket: expect.any(Number) as number, immediate: false }]);
    expect(fake.requests).toHaveLength(1);
  });
});
