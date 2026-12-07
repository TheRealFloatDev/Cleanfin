import { describe, expect, it } from 'vitest';
import { createApiClient } from '../http/client';
import type { UserSession } from '../session';
import { EPISODE_DTO, MOVIE_DTO } from '../testing/fixtures';
import { createMockFetch, json, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { toLibrary, toMediaItem } from './mapping';
import {
  getCollectionItems,
  getFavorites,
  getGenres,
  getItem,
  getItems,
  getLatestItems,
  getLibraries,
  getLocalTrailers,
  getNextEpisode,
  getNextUp,
  getResumeItems,
  getSeasons,
  getSimilarItems,
  getYears,
  searchItems,
} from './queries';
import { getUserData, setFavorite, setPlayed } from './user-data';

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

const params = (mock: ReturnType<typeof createMockFetch>, path: string) =>
  Object.fromEntries(mock.last(path)?.url.searchParams ?? []);

describe('mapping', () => {
  it('maps a movie with details to the domain type', () => {
    const movie = toMediaItem(MOVIE_DTO, 'srv1');
    expect(movie).toMatchObject({
      serverId: 'srv1',
      id: 'movie1',
      kind: 'Movie',
      name: 'Dracula',
      productionYear: 1931,
      durationSeconds: 4464,
      genres: ['Horror'],
      studios: ['Universal'],
      providerIds: { Imdb: 'tt0021814', Tmdb: '138' },
      userData: { isFavorite: true, played: true, playCount: 2, positionSeconds: 0 },
    });
    expect(movie.people[0]).toEqual({
      serverId: 'srv1',
      id: 'p1',
      name: 'Bela Lugosi',
      type: 'Actor',
      role: 'Count Dracula',
      primaryImageTag: 'p1-tag',
      blurHash: 'LBELUGOSI',
    });
    expect(movie.chapters).toEqual([
      { index: 0, name: 'Opening', startSeconds: 0, imageTag: 'c0' },
      { index: 1, name: 'Castle', startSeconds: 600, imageTag: undefined },
    ]);
    const source = movie.mediaSources[0];
    expect(source).toMatchObject({
      id: 'movie1',
      container: 'mov,mp4,m4a,3gp,3g2,mj2',
      durationSeconds: 4464,
      supportsDirectPlay: true,
      defaultAudioStreamIndex: 1,
    });
    expect(source?.streams[0]).toMatchObject({
      index: 0,
      type: 'video',
      codec: 'h264',
      width: 1920,
      height: 1080,
      frameRate: 24,
      videoRangeType: 'SDR',
    });
    expect(source?.streams[1]).toMatchObject({ type: 'audio', channels: 2, language: 'eng' });
  });

  it('maps an episode with series context and resume position', () => {
    const episode = toMediaItem(EPISODE_DTO, 'srv1');
    expect(episode).toMatchObject({
      kind: 'Episode',
      seriesId: 'series1',
      seriesName: 'Pioneer One',
      parentIndexNumber: 1,
      indexNumber: 2,
      people: [],
      mediaSources: [],
    });
    expect(episode.userData?.positionSeconds).toBeCloseTo(723.875, 3);
    expect(episode.userData?.playedPercentage).toBe(31.2);
  });

  it('tolerates an almost empty DTO', () => {
    const item = toMediaItem({ MediaType: 'Unknown' }, 'srv1');
    expect(item).toMatchObject({ id: '', name: '', kind: 'Folder', genres: [], people: [] });
    expect(item.userData).toBeUndefined();
    expect(
      toLibrary({ Id: 'l', Name: 'Filme', CollectionType: 'movies', MediaType: 'Unknown' }, 's'),
    ).toMatchObject({
      serverId: 's',
      id: 'l',
      name: 'Filme',
      type: 'movies',
    });
  });
});

describe('queries', () => {
  it('loads libraries', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/UserViews', {
      Items: [{ Id: 'lib1', Name: 'Filme', CollectionType: 'movies', ImageTags: { Primary: 'x' } }],
    });
    const libraries = await getLibraries(session);
    expect(libraries).toEqual([
      expect.objectContaining({ serverId: 'srv1', id: 'lib1', name: 'Filme', type: 'movies' }),
    ]);
    expect(params(mock, '/UserViews')).toEqual({ userId: 'u1' });
  });

  it('loads resume items with small field sets', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/UserItems/Resume', {
      Items: [EPISODE_DTO],
      TotalRecordCount: 1,
      StartIndex: 0,
    });
    const page = await getResumeItems(session, { limit: 10 });
    expect(page.totalCount).toBe(1);
    expect(page.items[0]?.id).toBe('ep1');
    expect(params(mock, '/UserItems/Resume')).toMatchObject({
      userId: 'u1',
      mediaTypes: 'Video',
      limit: '10',
      fields: 'PrimaryImageAspectRatio,Overview,Genres',
      enableImageTypes: 'Primary,Backdrop,Thumb,Logo',
      imageTypeLimit: '1',
    });
  });

  it('loads next up and latest', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Shows/NextUp', { Items: [EPISODE_DTO], TotalRecordCount: 1 });
    mock.on('GET', '/Items/Latest', [MOVIE_DTO]);
    const nextUp = await getNextUp(session);
    expect(nextUp.items).toHaveLength(1);
    expect(params(mock, '/Shows/NextUp')).toMatchObject({
      enableResumable: 'false',
      enableRewatching: 'false',
    });
    const latest = await getLatestItems(session, 'lib1', { fields: ['DateCreated'] });
    expect(latest[0]?.name).toBe('Dracula');
    expect(params(mock, '/Items/Latest')).toMatchObject({
      parentId: 'lib1',
      groupItems: 'true',
      fields: 'PrimaryImageAspectRatio,Overview,Genres,DateCreated',
    });
  });

  it('loads item details', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Items/movie1', MOVIE_DTO);
    const item = await getItem(session, 'movie1');
    expect(item.mediaSources).toHaveLength(1);
    expect(params(mock, '/Items/movie1')).toEqual({ userId: 'u1' });
  });

  it('pages, sorts and filters grids', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Items', { Items: [MOVIE_DTO], TotalRecordCount: 120, StartIndex: 60 });
    const page = await getItems(session, {
      parentId: 'lib1',
      includeItemTypes: ['Movie'],
      sortBy: ['DateCreated', 'SortName'],
      sortOrder: 'Descending',
      genres: ['Horror', 'Drama'],
      years: [1931, 1932],
      isPlayed: false,
      isFavorite: true,
      startIndex: 60,
      limit: 60,
    });
    expect(page).toMatchObject({ startIndex: 60, totalCount: 120 });
    expect(params(mock, '/Items')).toMatchObject({
      parentId: 'lib1',
      includeItemTypes: 'Movie',
      recursive: 'true',
      sortBy: 'DateCreated,SortName',
      sortOrder: 'Descending',
      genres: 'Horror|Drama',
      years: '1931,1932',
      isPlayed: 'false',
      isFavorite: 'true',
      startIndex: '60',
      limit: '60',
      fields: 'PrimaryImageAspectRatio',
    });
  });

  it('sends one sort order per sort key', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Items', { Items: [], TotalRecordCount: 0 });
    await getItems(session, {
      sortBy: ['CommunityRating', 'SortName'],
      sortOrder: ['Descending', 'Ascending'],
    });
    expect(params(mock, '/Items')).toMatchObject({
      sortBy: 'CommunityRating,SortName',
      sortOrder: 'Descending,Ascending',
    });
  });

  it('lists the genres and production years of a library', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Genres', { Items: [{ Name: 'Drama' }, { Name: '' }, { Name: 'Horror' }] });
    mock.on('GET', '/Years', {
      Items: [{ Name: '1999' }, { Name: '1931' }, { Name: 'n/a' }, { Name: '1931' }, {}],
    });
    expect(await getGenres(session, { includeItemTypes: ['Movie'] })).toEqual(['Drama', 'Horror']);
    expect(await getYears(session, { includeItemTypes: ['Movie'] })).toEqual([1931, 1999]);
    expect(params(mock, '/Years')).toMatchObject({
      userId: 'u1',
      includeItemTypes: 'Movie',
      recursive: 'true',
    });
  });

  it('builds favourites, search and collection queries', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Items', { Items: [], TotalRecordCount: 0 });
    await getFavorites(session);
    expect(params(mock, '/Items')).toMatchObject({
      isFavorite: 'true',
      includeItemTypes: 'Movie,Series,Episode',
    });
    await searchItems(session, 'drac');
    expect(params(mock, '/Items')).toMatchObject({
      searchTerm: 'drac',
      includeItemTypes: 'Movie,Series,Episode,BoxSet',
    });
    await getCollectionItems(session, 'box1');
    expect(params(mock, '/Items')).toMatchObject({
      parentId: 'box1',
      recursive: 'false',
      sortBy: 'ProductionYear,PremiereDate,SortName',
    });
  });

  it('loads seasons and similar items', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Shows/series1/Seasons', {
      Items: [{ Id: 's1', Name: 'Season 1', Type: 'Season', IndexNumber: 1 }],
    });
    mock.on('GET', '/Items/movie1/Similar', { Items: [MOVIE_DTO] });
    expect((await getSeasons(session, 'series1'))[0]).toMatchObject({
      id: 's1',
      kind: 'Season',
      indexNumber: 1,
    });
    expect(await getSimilarItems(session, 'movie1', { limit: 5 })).toHaveLength(1);
    expect(params(mock, '/Items/movie1/Similar')).toMatchObject({ limit: '5' });
  });

  describe('getNextEpisode (Jellyfin 10.11 behaviour)', () => {
    const ep = (id: string, patch: Record<string, unknown> = {}) => ({
      ...EPISODE_DTO,
      Id: id,
      ...patch,
    });
    const seasons = [
      { Id: 'specials', Name: 'Specials', Type: 'Season', IndexNumber: 0 },
      { Id: 'season1', Name: 'Season 1', Type: 'Season', IndexNumber: 1 },
    ];

    function routes(options: { resume?: unknown[]; nextUp?: unknown[] }) {
      const ctx = setup();
      ctx.mock.on('GET', '/UserItems/Resume', () => json({ Items: options.resume ?? [] }));
      ctx.mock.on('GET', '/Shows/NextUp', () => json({ Items: options.nextUp ?? [] }));
      ctx.mock.on('GET', '/Shows/series1/Seasons', { Items: seasons });
      ctx.mock.on('GET', '/Shows/series1/Episodes', (request: { url: URL }) => {
        const season = request.url.searchParams.get('seasonId');
        if (season === 'specials')
          return json({ Items: [ep('special1', { SeasonId: 'specials' })] });
        if (season === 'season1') return json({ Items: [ep('s1e1')] });
        // Without a season the server lists specials first.
        return json({ Items: [ep('special1', { SeasonId: 'specials' }), ep('s1e1')] });
      });
      return ctx;
    }

    it('prefers the most recently played episode in progress over next up', async () => {
      const { mock, session } = routes({
        resume: [ep('s1e2-in-progress')],
        nextUp: [ep('s1e6')],
      });
      expect((await getNextEpisode(session, 'series1'))?.id).toBe('s1e2-in-progress');
      expect(params(mock, '/UserItems/Resume')).toMatchObject({ parentId: 'series1', limit: '1' });
    });

    it('ignores resume entries of other shows', async () => {
      const { session } = routes({
        resume: [ep('other', { SeriesId: 'series2' })],
        nextUp: [ep('s1e6')],
      });
      expect((await getNextEpisode(session, 'series1'))?.id).toBe('s1e6');
    });

    it('uses next up (with resumable episodes, without rewatching)', async () => {
      const { mock, session } = routes({ nextUp: [ep('s1e3')] });
      expect((await getNextEpisode(session, 'series1'))?.id).toBe('s1e3');
      expect(params(mock, '/Shows/NextUp')).toMatchObject({
        seriesId: 'series1',
        enableResumable: 'true',
        enableRewatching: 'false',
        limit: '1',
      });
    });

    it('a fully watched or unstarted show starts at the first regular episode, not a special', async () => {
      const { mock, session } = routes({});
      expect((await getNextEpisode(session, 'series1'))?.id).toBe('s1e1');
      expect(params(mock, '/Shows/series1/Episodes')).toMatchObject({
        seasonId: 'season1',
        limit: '1',
      });
    });

    it('falls back to specials only when there is no regular season', async () => {
      const { mock, session } = setup();
      mock.on('GET', '/UserItems/Resume', { Items: [] });
      mock.on('GET', '/Shows/NextUp', { Items: [] });
      mock.on('GET', '/Shows/series1/Seasons', { Items: [seasons[0]] });
      mock.on('GET', '/Shows/series1/Episodes', { Items: [ep('special1')] });
      expect((await getNextEpisode(session, 'series1'))?.id).toBe('special1');
    });

    it('is undefined for a show without episodes', async () => {
      const { mock, session } = setup();
      mock.on('GET', '/UserItems/Resume', { Items: [] });
      mock.on('GET', '/Shows/NextUp', { Items: [] });
      mock.on('GET', '/Shows/series1/Seasons', { Items: [] });
      mock.on('GET', '/Shows/series1/Episodes', { Items: [] });
      expect(await getNextEpisode(session, 'series1')).toBeUndefined();
    });
  });

  it('loads local trailers as items', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/Items/movie1/LocalTrailers', [
      { ...MOVIE_DTO, Id: 'trailer1', Type: 'Trailer' },
    ]);
    const trailers = await getLocalTrailers(session, 'movie1');
    expect(trailers.map((t) => t.id)).toEqual(['trailer1']);
    expect(params(mock, '/Items/movie1/LocalTrailers')).toEqual({ userId: 'u1' });
  });
});

describe('user data', () => {
  it('sets and clears favourites', async () => {
    const { mock, session } = setup();
    mock.on('POST', '/UserFavoriteItems/movie1', { IsFavorite: true, Played: false, PlayCount: 0 });
    mock.on('DELETE', '/UserFavoriteItems/movie1', { IsFavorite: false });
    expect((await setFavorite(session, 'movie1', true)).isFavorite).toBe(true);
    expect(params(mock, '/UserFavoriteItems/movie1')).toEqual({ userId: 'u1' });
    expect((await setFavorite(session, 'movie1', false)).isFavorite).toBe(false);
  });

  it('marks played and unplayed', async () => {
    const { mock, session } = setup();
    mock.on('POST', '/UserPlayedItems/movie1', { Played: true, PlayCount: 1 });
    mock.on('DELETE', '/UserPlayedItems/movie1', new Response(null, { status: 204 }));
    expect(await setPlayed(session, 'movie1', true)).toMatchObject({ played: true, playCount: 1 });
    expect(await setPlayed(session, 'movie1', false)).toMatchObject({ played: false });
    expect(mock.requests.map((r) => r.method)).toEqual(['POST', 'DELETE']);
  });

  it('reads the current user data', async () => {
    const { mock, session } = setup();
    mock.on('GET', '/UserItems/movie1/UserData', { IsFavorite: true, Played: false, PlayCount: 0 });
    expect((await getUserData(session, 'movie1')).isFavorite).toBe(true);
    expect(params(mock, '/UserItems/movie1/UserData')).toEqual({ userId: 'u1' });
  });
});
