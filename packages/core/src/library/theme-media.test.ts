import { describe, expect, it } from 'vitest';
import { createApiClient } from '../http/client';
import type { UserSession } from '../session';
import { createMockFetch, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { getThemeSongs, themeSongUrl } from './theme-media';

function setup() {
  const mock = createMockFetch();
  const session: UserSession = {
    api: createApiClient({
      address: 'http://srv:8096',
      accessToken: 'tok',
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: mock.fetch,
    }),
    serverId: 'srv1',
    userId: 'u1',
  };
  return { mock, session };
}

describe('theme songs', () => {
  it('lists the theme songs of an item (inherited from the show)', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Items/show1/ThemeSongs', {
      Items: [
        { Id: 'song1', Name: 'Main Theme', RunTimeTicks: 1_200_000_000, Type: 'Audio' },
        { Name: 'no id' },
      ],
      TotalRecordCount: 2,
    });
    expect(await getThemeSongs(session, 'show1')).toEqual([
      { id: 'song1', name: 'Main Theme', durationSeconds: 120 },
    ]);
    const url = mock.last('/Items/show1/ThemeSongs')?.url;
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({
      userId: 'u1',
      inheritFromParent: 'true',
    });
  });

  it('returns nothing for an empty answer', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Items/movie1/ThemeSongs', {});
    expect(await getThemeSongs(session, 'movie1')).toEqual([]);
  });

  it('builds a tokenised stream URL that direct-plays common formats', () => {
    const { session } = setup();
    const url = new URL(themeSongUrl(session.api, 'song1', 'u1'));
    expect(url.pathname).toBe('/Audio/song1/universal');
    expect(url.searchParams.get('ApiKey')).toBe('tok');
    expect(url.searchParams.get('userId')).toBe('u1');
    expect(url.searchParams.get('container')).toContain('mp3');
    expect(url.searchParams.get('transcodingContainer')).toBe('mp3');
  });
});
