import type { ImageHost, MediaItem } from '@cleanfin/core';
import { backdropUrl, logoUrl } from '../../data/images';
import { episodeNumbers, qualityBadges } from '../../data/media';

/** What the home hero shows for an item. */
export interface HeroData {
  /** Identity (cross-fades on change). */
  readonly key: string;
  readonly title: string;
  readonly logo: string | undefined;
  readonly meta: readonly string[];
  readonly badges: readonly string[];
  readonly overview: string | undefined;
  readonly backdrop: string | undefined;
}

export interface HeroFormat {
  /** Runtime, e.g. `2 h 18 min`. */
  duration(seconds: number): string;
  /** `S2 · E4 Title` */
  episode(season: number, episode: number, title: string): string;
}

/**
 * Maps an item to hero content.
 *
 * - Episode: the show's logo/title, meta `S2 · E4 Title`, the episode's overview.
 * - Movie: `year · runtime`. Show: `year`.
 * - Badges: the rating (as on the detail page), then 4K, HDR/Dolby Vision,
 *   Atmos – those only if the item carries stream
 *   info – list items usually do not; `details` (e.g. prefetched) is used when
 *   given, nothing is loaded for it.
 */
export function heroFromItem(
  host: ImageHost,
  item: MediaItem,
  format: HeroFormat,
  details?: MediaItem,
): HeroData {
  const meta: string[] = [];
  const numbers = episodeNumbers(item);
  if (item.kind === 'Episode') {
    if (numbers) meta.push(format.episode(numbers.season, numbers.episode, item.name));
    else meta.push(item.name);
  } else {
    if (item.productionYear) meta.push(String(item.productionYear));
    if (item.kind !== 'Series' && item.durationSeconds && item.durationSeconds > 0) {
      meta.push(format.duration(item.durationSeconds));
    }
  }
  const source = details?.id === item.id ? details : item;
  // The rating is a badge, as on the detail page – first, before 4K/HDR/Atmos.
  const badges: string[] = [...qualityBadges(source)];
  if (item.officialRating) badges.unshift(item.officialRating);
  return {
    key: item.id,
    title: item.kind === 'Episode' ? (item.seriesName ?? item.name) : item.name,
    logo: logoUrl(host, item),
    meta,
    badges,
    overview: item.overview ?? source.overview,
    backdrop: backdropUrl(host, item),
  };
}
