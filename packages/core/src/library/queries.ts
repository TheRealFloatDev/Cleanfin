import type { BaseItemDto, BaseItemDtoQueryResult, ItemFields, SortOrder } from '../api/dto';
import type { QueryParams } from '../http/query';
import type { UserSession } from '../session';
import { CARD_FIELDS, EPISODE_FIELDS, LIST_IMAGE_TYPES, mergeFields, ROW_FIELDS } from './fields';
import { toLibrary, toMediaItem } from './mapping';
import type { ItemKind, ItemSortField, Library, MediaItem, Page } from './types';

/** Options shared by all queries. */
export interface QueryOptions {
  readonly signal?: AbortSignal | undefined;
  /** Additional `Fields` to request on top of the query's preset. */
  readonly fields?: readonly ItemFields[] | undefined;
}

export interface ListOptions extends QueryOptions {
  readonly limit?: number | undefined;
  readonly startIndex?: number | undefined;
}

function listParams(
  session: UserSession,
  fields: readonly ItemFields[],
  extra?: readonly ItemFields[],
): QueryParams {
  return {
    userId: session.userId,
    fields: mergeFields(fields, extra),
    enableImageTypes: LIST_IMAGE_TYPES,
    imageTypeLimit: 1,
    enableUserData: true,
  };
}

function toPage(session: UserSession, result: BaseItemDtoQueryResult | undefined): Page<MediaItem> {
  const items = (result?.Items ?? []).map((dto) => toMediaItem(dto, session.serverId));
  return {
    items,
    startIndex: result?.StartIndex ?? 0,
    totalCount: result?.TotalRecordCount ?? items.length,
  };
}

async function getPage(
  session: UserSession,
  path: string,
  query: QueryParams,
  signal: AbortSignal | undefined,
): Promise<Page<MediaItem>> {
  const result = await session.api.get<BaseItemDtoQueryResult | undefined>(path, { query, signal });
  return toPage(session, result);
}

/** The user's libraries / views (`/UserViews`), in the user's configured order. */
export async function getLibraries(
  session: UserSession,
  options: { signal?: AbortSignal } = {},
): Promise<Library[]> {
  const result = await session.api.get<BaseItemDtoQueryResult | undefined>('/UserViews', {
    query: { userId: session.userId },
    signal: options.signal,
  });
  return (result?.Items ?? []).map((dto) => toLibrary(dto, session.serverId));
}

/** "Continue watching": partially watched videos (`/UserItems/Resume`). */
export async function getResumeItems(
  session: UserSession,
  options: ListOptions & { parentId?: string } = {},
): Promise<Page<MediaItem>> {
  return getPage(
    session,
    '/UserItems/Resume',
    {
      ...listParams(session, ROW_FIELDS, options.fields),
      mediaTypes: ['Video'],
      parentId: options.parentId,
      limit: options.limit ?? 24,
      startIndex: options.startIndex,
    },
    options.signal,
  );
}

export interface NextUpOptions extends ListOptions {
  readonly seriesId?: string | undefined;
  readonly parentId?: string | undefined;
  /** Include episodes that are already in progress. Default `false` (they are in Resume). */
  readonly enableResumable?: boolean | undefined;
  /** Offer series the user finished again. Default `false`. */
  readonly enableRewatching?: boolean | undefined;
  /** Hide series not watched since this ISO date. */
  readonly nextUpDateCutoff?: string | undefined;
}

/** "Next up": the next unwatched episode of series in progress (`/Shows/NextUp`). */
export async function getNextUp(
  session: UserSession,
  options: NextUpOptions = {},
): Promise<Page<MediaItem>> {
  return getPage(
    session,
    '/Shows/NextUp',
    {
      ...listParams(session, ROW_FIELDS, options.fields),
      seriesId: options.seriesId,
      parentId: options.parentId,
      limit: options.limit ?? 24,
      startIndex: options.startIndex,
      enableResumable: options.enableResumable ?? false,
      enableRewatching: options.enableRewatching ?? false,
      nextUpDateCutoff: options.nextUpDateCutoff,
      disableFirstEpisode: false,
    },
    options.signal,
  );
}

/** Recently added items of one library (`/Items/Latest`); episodes are grouped by series. */
export async function getLatestItems(
  session: UserSession,
  parentId: string,
  options: QueryOptions & {
    limit?: number;
    includeItemTypes?: readonly ItemKind[];
    groupItems?: boolean;
  } = {},
): Promise<MediaItem[]> {
  const items = await session.api.get<BaseItemDto[] | undefined>('/Items/Latest', {
    query: {
      ...listParams(session, ROW_FIELDS, options.fields),
      parentId,
      limit: options.limit ?? 16,
      includeItemTypes: options.includeItemTypes,
      groupItems: options.groupItems ?? true,
    },
    signal: options.signal,
  });
  return (items ?? []).map((dto) => toMediaItem(dto, session.serverId));
}

/** Full details of one item incl. media sources, streams, chapters and people. */
export async function getItem(
  session: UserSession,
  itemId: string,
  options: { signal?: AbortSignal } = {},
): Promise<MediaItem> {
  // `/Items/{id}` always returns all fields.
  const dto = await session.api.get<BaseItemDto>(`/Items/${encodeURIComponent(itemId)}`, {
    query: { userId: session.userId },
    signal: options.signal,
  });
  return toMediaItem(dto, session.serverId);
}

/** Seasons of a series, in order. */
export async function getSeasons(
  session: UserSession,
  seriesId: string,
  options: QueryOptions = {},
): Promise<MediaItem[]> {
  const page = await getPage(
    session,
    `/Shows/${encodeURIComponent(seriesId)}/Seasons`,
    listParams(session, CARD_FIELDS, options.fields),
    options.signal,
  );
  return [...page.items];
}

/** Episodes of a series, optionally restricted to one season. */
export async function getEpisodes(
  session: UserSession,
  seriesId: string,
  options: ListOptions & { seasonId?: string } = {},
): Promise<Page<MediaItem>> {
  return getPage(
    session,
    `/Shows/${encodeURIComponent(seriesId)}/Episodes`,
    {
      ...listParams(session, EPISODE_FIELDS, options.fields),
      seasonId: options.seasonId,
      limit: options.limit,
      startIndex: options.startIndex,
    },
    options.signal,
  );
}

/**
 * The episode the "Play" button of a series should start, checked against
 * Jellyfin 10.11:
 *
 * 1. The most recently played episode of the show that is in progress
 *    (`/UserItems/Resume` under the series). `/Shows/NextUp` alone is not
 *    enough: it follows the *last watched* episode, so an earlier episode
 *    left half-way (E2 in progress, E5 watched) would be skipped.
 * 2. Next up (`/Shows/NextUp?seriesId=…`): the episode after the last watched one.
 * 3. Nothing in progress and nothing next (not started, or fully watched): the
 *    first episode of the first *regular* season. `/Shows/{id}/Episodes`
 *    without a season lists specials (season 0) first, so it is not used.
 *
 * 1 and 2 run in parallel. `undefined` if the series has no episodes.
 */
export async function getNextEpisode(
  session: UserSession,
  seriesId: string,
  options: QueryOptions = {},
): Promise<MediaItem | undefined> {
  const [resume, nextUp] = await Promise.all([
    getResumeItems(session, { ...options, parentId: seriesId, limit: 1 }),
    getNextUp(session, {
      ...options,
      seriesId,
      limit: 1,
      enableResumable: true,
      enableRewatching: false,
    }),
  ]);
  const inProgress = resume.items.find(
    (item) => item.kind === 'Episode' && item.seriesId === seriesId,
  );
  if (inProgress) return inProgress;
  if (nextUp.items[0]) return nextUp.items[0];
  return getFirstEpisode(session, seriesId, options);
}

/** First episode of the first regular season (specials only if there is nothing else). */
export async function getFirstEpisode(
  session: UserSession,
  seriesId: string,
  options: QueryOptions = {},
): Promise<MediaItem | undefined> {
  const seasons = await getSeasons(session, seriesId, options);
  const ordered = [
    ...seasons.filter((s) => s.indexNumber !== 0),
    ...seasons.filter((s) => s.indexNumber === 0),
  ];
  for (const season of ordered) {
    const page = await getEpisodes(session, seriesId, {
      ...options,
      seasonId: season.id,
      limit: 1,
    });
    if (page.items[0]) return page.items[0];
  }
  if (ordered.length > 0) return undefined;
  // No seasons (flat show): whatever the server lists first.
  const first = await getEpisodes(session, seriesId, { ...options, limit: 1 });
  return first.items[0];
}

/**
 * Local trailers of an item (`/Items/{id}/LocalTrailers`): separate,
 * playable items. Empty when the item has none.
 */
export async function getLocalTrailers(
  session: UserSession,
  itemId: string,
  options: { signal?: AbortSignal } = {},
): Promise<MediaItem[]> {
  const items = await session.api.get<BaseItemDto[] | undefined>(
    `/Items/${encodeURIComponent(itemId)}/LocalTrailers`,
    { query: { userId: session.userId }, signal: options.signal },
  );
  return (items ?? []).map((dto) => toMediaItem(dto, session.serverId));
}

/** Titles similar to an item (`/Items/{id}/Similar`). */
export async function getSimilarItems(
  session: UserSession,
  itemId: string,
  options: QueryOptions & { limit?: number } = {},
): Promise<MediaItem[]> {
  const page = await getPage(
    session,
    `/Items/${encodeURIComponent(itemId)}/Similar`,
    {
      userId: session.userId,
      fields: mergeFields(CARD_FIELDS, options.fields),
      limit: options.limit ?? 12,
    },
    options.signal,
  );
  return [...page.items];
}

/** Filter, sort and paging for {@link getItems}. */
export interface ItemQuery extends ListOptions {
  /** Library, folder or collection to list. */
  readonly parentId?: string | undefined;
  readonly includeItemTypes?: readonly ItemKind[] | undefined;
  /** Default `true`: descend into folders. */
  readonly recursive?: boolean | undefined;
  /** Default `['SortName']`. */
  readonly sortBy?: readonly ItemSortField[] | undefined;
  /**
   * Default `Ascending`. One order applies to every `sortBy` key; a list
   * gives one order per key (e.g. rating descending, then title ascending).
   */
  readonly sortOrder?: SortOrder | readonly SortOrder[] | undefined;
  readonly genres?: readonly string[] | undefined;
  readonly years?: readonly number[] | undefined;
  /** `false` → only unwatched, `true` → only watched. */
  readonly isPlayed?: boolean | undefined;
  readonly isFavorite?: boolean | undefined;
  readonly searchTerm?: string | undefined;
  readonly nameStartsWith?: string | undefined;
  readonly personIds?: readonly string[] | undefined;
}

/** Paginated item list with sorting and filters (`/Items`), for grids. */
export async function getItems(
  session: UserSession,
  query: ItemQuery = {},
): Promise<Page<MediaItem>> {
  return getPage(
    session,
    '/Items',
    {
      ...listParams(session, CARD_FIELDS, query.fields),
      parentId: query.parentId,
      includeItemTypes: query.includeItemTypes,
      recursive: query.recursive ?? true,
      sortBy: query.sortBy ?? ['SortName'],
      sortOrder: query.sortOrder ?? 'Ascending',
      genres: query.genres?.length ? query.genres.join('|') : undefined,
      years: query.years,
      isPlayed: query.isPlayed,
      isFavorite: query.isFavorite,
      searchTerm: query.searchTerm,
      nameStartsWith: query.nameStartsWith,
      personIds: query.personIds,
      startIndex: query.startIndex ?? 0,
      limit: query.limit ?? 60,
      enableTotalRecordCount: true,
    },
    query.signal,
  );
}

/** The user's favourites. Default types: movies, series, episodes. */
export function getFavorites(
  session: UserSession,
  query: Omit<ItemQuery, 'isFavorite'> = {},
): Promise<Page<MediaItem>> {
  return getItems(session, {
    includeItemTypes: ['Movie', 'Series', 'Episode'],
    ...query,
    isFavorite: true,
  });
}

/** Full-text search. Default types: movies, series, episodes, collections. */
export function searchItems(
  session: UserSession,
  searchTerm: string,
  query: Omit<ItemQuery, 'searchTerm'> = {},
): Promise<Page<MediaItem>> {
  return getItems(session, {
    includeItemTypes: ['Movie', 'Series', 'Episode', 'BoxSet'],
    sortBy: ['SortName'],
    limit: 24,
    ...query,
    searchTerm,
  });
}

/** Contents of a collection (BoxSet), by release year by default. */
export function getCollectionItems(
  session: UserSession,
  collectionId: string,
  query: Omit<ItemQuery, 'parentId'> = {},
): Promise<Page<MediaItem>> {
  return getItems(session, {
    recursive: false,
    sortBy: ['ProductionYear', 'PremiereDate', 'SortName'],
    limit: 200,
    ...query,
    parentId: collectionId,
  });
}

/**
 * Production years that occur in the user's items (for a year/decade
 * filter), ascending. `/Years` – optionally restricted to a library and item types.
 */
export async function getYears(
  session: UserSession,
  options: { parentId?: string; includeItemTypes?: readonly ItemKind[]; signal?: AbortSignal } = {},
): Promise<number[]> {
  const result = await session.api.get<BaseItemDtoQueryResult | undefined>('/Years', {
    query: {
      userId: session.userId,
      parentId: options.parentId,
      includeItemTypes: options.includeItemTypes,
      recursive: true,
      sortBy: ['SortName'],
      sortOrder: 'Ascending',
      enableImages: false,
      enableUserData: false,
    },
    signal: options.signal,
  });
  const years = new Set<number>();
  for (const dto of result?.Items ?? []) {
    const year = Number(dto.Name);
    if (Number.isInteger(year) && year > 0) years.add(year);
  }
  return [...years].sort((a, b) => a - b);
}

/** Genre names available in a library (for grid filters). */
export async function getGenres(
  session: UserSession,
  options: { parentId?: string; includeItemTypes?: readonly ItemKind[]; signal?: AbortSignal } = {},
): Promise<string[]> {
  const result = await session.api.get<BaseItemDtoQueryResult | undefined>('/Genres', {
    query: {
      userId: session.userId,
      parentId: options.parentId,
      includeItemTypes: options.includeItemTypes,
      sortBy: ['SortName'],
      enableImages: false,
      enableTotalRecordCount: false,
    },
    signal: options.signal,
  });
  return (result?.Items ?? []).map((g) => g.Name ?? '').filter(Boolean);
}
