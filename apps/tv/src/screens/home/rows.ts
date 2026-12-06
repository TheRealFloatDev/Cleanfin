import type { Library, MediaItem } from '@cleanfin/core';

/**
 * Pure home-row logic: which rows exist, in which order, and what OK on a
 * card does. No Solid, no network – unit tested.
 */

export type HomeRowType = 'resume' | 'nextUp' | 'favorites' | 'latest' | 'collections';
export type RowKind = 'landscape' | 'poster';

/** State of one row's query. */
export interface RowQueryState {
  readonly status: 'pending' | 'error' | 'success';
  readonly items: readonly MediaItem[] | undefined;
}

export interface HomeRowSource {
  /** Stable key (focus/scroll memory, structure diffing). */
  readonly key: string;
  readonly type: HomeRowType;
  readonly title: string;
  readonly query: RowQueryState;
  /** For `latest` rows. */
  readonly library?: Library;
}

export interface HomeRow extends HomeRowSource {
  readonly kind: RowKind;
  /** Items (empty while loading). */
  readonly items: readonly MediaItem[];
  /** Still loading: render skeleton tiles (same height as the loaded rail). */
  readonly loading: boolean;
}

export function rowKind(type: HomeRowType): RowKind {
  return type === 'resume' || type === 'nextUp' ? 'landscape' : 'poster';
}

/**
 * Rows to show, in source order: loading rows (as skeletons) and rows with
 * items. Rows that loaded empty, or failed without data, are left out (a
 * failed row is not worth an error tile – the next refetch may bring it back).
 */
export function buildHomeRows(sources: readonly HomeRowSource[]): HomeRow[] {
  const rows: HomeRow[] = [];
  for (const source of sources) {
    const { status, items } = source.query;
    const loading = status === 'pending' && (items === undefined || items.length === 0);
    // Items win over the status: a failed background refetch keeps the row.
    if (!loading && (!items || items.length === 0)) continue;
    rows.push({ ...source, kind: rowKind(source.type), items: items ?? [], loading });
  }
  return rows;
}

/** Libraries that get a "New in …" row, in the user's order. */
export function latestLibraries(libraries: readonly Library[]): Library[] {
  return libraries.filter((l) => l.type === 'movies' || l.type === 'tvshows');
}

export type HomeState = 'loading' | 'content' | 'empty' | 'error';

/**
 * Overall state: content as soon as any row has items – even if the
 * libraries (`/UserViews`, only needed for the "New in …" rows) failed;
 * loading while anything is pending; `error` when the libraries could not be
 * loaded or every row failed; `empty` when everything loaded and nothing is
 * there.
 */
export function homeState(
  librariesStatus: 'pending' | 'error' | 'success',
  sources: readonly HomeRowSource[],
): HomeState {
  const rows = buildHomeRows(sources);
  if (rows.some((r) => !r.loading)) return 'content';
  if (librariesStatus === 'pending' || sources.some((s) => s.query.status === 'pending')) {
    return 'loading';
  }
  if (librariesStatus === 'error') return 'error';
  if (sources.length > 0 && sources.every((s) => s.query.status === 'error')) return 'error';
  return 'empty';
}

/** What OK on a card does (`show`: the detail page of the episode's show). */
export type CardAction = 'play' | 'detail' | 'show';

const PLAYABLE = new Set(['Episode', 'Movie', 'Video', 'MusicVideo']);

/**
 * Continue Watching and Next Up start playback directly (that is what those
 * rows are for); everything else – and shows/seasons that sneak into those
 * rows – opens the detail page. A single new episode in "New in <shows>"
 * (the server groups several into their show) opens its show.
 */
export function cardAction(row: HomeRowType, item: MediaItem): CardAction {
  if ((row === 'resume' || row === 'nextUp') && PLAYABLE.has(item.kind)) return 'play';
  if (item.kind === 'Episode' && item.seriesId) return 'show';
  return 'detail';
}

/**
 * What to prefetch for a focused tile: what OK opens (see {@link cardAction}) –
 * the show for an episode that opens its show, nothing for a tile that starts
 * playback.
 */
export function prefetchTargetFor(
  row: HomeRowType,
  item: MediaItem,
): { itemId: string; isSeries: boolean } | undefined {
  const action = cardAction(row, item);
  if (action === 'play') return undefined;
  if (action === 'show' && item.seriesId) return { itemId: item.seriesId, isSeries: true };
  return { itemId: item.id, isSeries: item.kind === 'Series' };
}

/**
 * Where focus goes after the row structure changed: the row with the same key,
 * else the row that took the old position (or the last one).
 */
export function refocusRowIndex(
  keys: readonly string[],
  focusedKey: string | undefined,
  previousIndex: number,
): number {
  if (keys.length === 0) return -1;
  const same = focusedKey === undefined ? -1 : keys.indexOf(focusedKey);
  if (same >= 0) return same;
  return Math.min(Math.max(previousIndex, 0), keys.length - 1);
}
