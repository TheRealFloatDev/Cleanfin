import type { MediaItem } from '@cleanfin/core';
import { isPlayed, resumePosition } from '../../data/media';

/** Pure helpers for a collection's (BoxSet) page. */

export interface CollectionPlayTarget {
  item: MediaItem;
  /** The item was started and is resumed. */
  resume: boolean;
}

/**
 * What the collection's main button plays: the first title (in release
 * order, as listed) not yet watched — resumed if it was started — else the
 * first title again. `undefined` without items.
 */
export function collectionPlayTarget(
  items: readonly MediaItem[] | undefined,
): CollectionPlayTarget | undefined {
  const next = items?.find((item) => !isPlayed(item));
  if (next) return { item: next, resume: resumePosition(next) > 0 };
  const first = items?.[0];
  return first ? { item: first, resume: false } : undefined;
}

/** Release years spanned by the titles: "1977–1983", "2001", or `undefined`. */
export function collectionYears(items: readonly MediaItem[] | undefined): string | undefined {
  let first = Infinity;
  let last = -Infinity;
  for (const item of items ?? []) {
    const year = item.productionYear;
    if (!year) continue;
    first = Math.min(first, year);
    last = Math.max(last, year);
  }
  if (first === Infinity) return undefined;
  return first === last ? String(first) : `${String(first)}–${String(last)}`;
}
