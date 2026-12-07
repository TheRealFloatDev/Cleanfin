import type { Direction, Rect } from './types';

/** Weight of the gap on the orthogonal axis (candidates that do not line up). */
const ORTHO_GAP_WEIGHT = 5;
/** Weight of the centre offset on the orthogonal axis (tie-breaker among aligned candidates). */
const CENTER_WEIGHT = 0.1;

/**
 * Distance score for moving from `from` to `to` in direction `dir`; lower is
 * better, `Infinity` means "not in that direction".
 *
 * score = primary gap + 5 × orthogonal gap + 0.1 × orthogonal centre offset
 *
 * - primary gap: free space between the facing edges along the movement axis
 *   (0 if they touch or overlap),
 * - orthogonal gap: 0 if the two rects overlap in their projection onto the
 *   orthogonal axis, otherwise the distance between them – so a candidate that
 *   lines up with the origin beats a slightly closer one that is off to the side,
 * - centre offset: prefers the best-aligned among overlapping candidates.
 *
 * With `strict`, a candidate counts as "in direction" only if its centre lies
 * beyond the origin's centre and its far edge beyond the origin's far edge.
 * Without `strict` (entering a container whose children are all on the other
 * side anyway) every rect is scored.
 */
export function directionalScore(from: Rect, to: Rect, dir: Direction, strict = true): number {
  const horizontal = dir === 'left' || dir === 'right';
  const fStart = horizontal ? from.left : from.top;
  const fEnd = horizontal ? from.right : from.bottom;
  const tStart = horizontal ? to.left : to.top;
  const tEnd = horizontal ? to.right : to.bottom;
  const fOStart = horizontal ? from.top : from.left;
  const fOEnd = horizontal ? from.bottom : from.right;
  const tOStart = horizontal ? to.top : to.left;
  const tOEnd = horizontal ? to.bottom : to.right;

  const forward = dir === 'right' || dir === 'down';
  const fCenter = fStart + fEnd;
  const tCenter = tStart + tEnd;
  let gap: number;
  if (forward) {
    if (strict && !(tCenter > fCenter && tEnd > fEnd)) return Infinity;
    gap = tStart - fEnd;
  } else {
    if (strict && !(tCenter < fCenter && tStart < fStart)) return Infinity;
    gap = fStart - tEnd;
  }
  if (!strict) gap = Math.max(gap, tStart - fEnd, fStart - tEnd);
  const primary = gap > 0 ? gap : 0;

  const overlap = Math.min(fOEnd, tOEnd) - Math.max(fOStart, tOStart);
  const orthoGap = overlap < 0 ? -overlap : 0;
  const centerOffset = Math.abs(tOStart + tOEnd - fOStart - fOEnd) / 2;

  return primary + ORTHO_GAP_WEIGHT * orthoGap + CENTER_WEIGHT * centerOffset;
}

/** `null` and empty rects (zero width or height: hidden, `display: none`) are no candidates. */
export function isEmptyRect(rect: Rect | null | undefined): boolean {
  return !rect || !(rect.right > rect.left) || !(rect.bottom > rect.top);
}

/**
 * Index of the best candidate in `rects` (entries may be `null` or empty =
 * skip), or -1. Ties resolve to the earlier index, i.e. to tree order.
 */
export function pickNearest(
  from: Rect,
  rects: readonly (Rect | null)[],
  count: number,
  dir: Direction,
  strict: boolean,
): number {
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < count; i++) {
    const rect = rects[i];
    if (!rect || isEmptyRect(rect)) continue;
    const score = directionalScore(from, rect, dir, strict);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}
