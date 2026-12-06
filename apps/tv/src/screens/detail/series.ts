import type { MediaItem } from '@cleanfin/core';
import { episodeNumbers, resumePosition } from '../../data/media';

/**
 * Pure helpers for a show's page: which season is selected on open, which
 * episode is pre-focused, what the main button says.
 */

/**
 * Season selected when the page opens: the next episode's season; without
 * one (nothing watched, or no next-episode info yet) the first season with
 * unwatched episodes, else the first regular season (specials last resort).
 */
export function initialSeasonId(
  seasons: readonly MediaItem[],
  nextEpisode: MediaItem | null | undefined,
): string | undefined {
  if (seasons.length === 0) return undefined;
  if (nextEpisode?.seasonId && seasons.some((s) => s.id === nextEpisode.seasonId)) {
    return nextEpisode.seasonId;
  }
  const regular = seasons.filter((s) => s.indexNumber !== 0);
  const pool = regular.length > 0 ? regular : seasons;
  const unwatched = pool.find((s) => (s.userData?.unplayedItemCount ?? 0) > 0);
  return (unwatched ?? pool[0])?.id;
}

/** Index of the episode to pre-focus in a season's list (0 if it is not in this season). */
export function initialEpisodeIndex(
  episodes: readonly MediaItem[],
  nextEpisode: MediaItem | null | undefined,
): number {
  if (!nextEpisode) return 0;
  const index = episodes.findIndex((e) => e.id === nextEpisode.id);
  return index < 0 ? 0 : index;
}

export type MainAction =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'resume'; season?: number; episode?: number; remainingSeconds?: number }
  | { kind: 'play'; season?: number; episode?: number };

/**
 * The main button of a show: resume or play the next episode, labelled with
 * its number. `loading` while the next episode is unknown, `none` without
 * episodes.
 */
export function seriesMainAction(nextEpisode: MediaItem | null | undefined): MainAction {
  if (nextEpisode === undefined) return { kind: 'loading' };
  if (nextEpisode === null) return { kind: 'none' };
  const numbers = episodeNumbers(nextEpisode);
  const position = resumePosition(nextEpisode);
  if (position > 0) {
    return {
      kind: 'resume',
      ...numbers,
      remainingSeconds: nextEpisode.durationSeconds
        ? Math.max(0, nextEpisode.durationSeconds - position)
        : undefined,
    };
  }
  return { kind: 'play', ...numbers };
}

/** Season pill label input: number, or `specials` for season 0, or the season's own name. */
export function seasonTitle(
  season: MediaItem,
): { kind: 'number'; number: number } | { kind: 'specials' } | { kind: 'name'; name: string } {
  if (season.indexNumber === 0) return { kind: 'specials' };
  if (season.indexNumber !== undefined) return { kind: 'number', number: season.indexNumber };
  return { kind: 'name', name: season.name };
}
