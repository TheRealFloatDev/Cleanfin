import type { SkipOffer } from '@cleanfin/core';

/** The offer counts as "reached by playback" when it appeared this close to the segment start. */
export const SKIP_FOCUS_START_WINDOW_SECONDS = 2;
/** …and the button arrives within this much playback after the offer appeared. */
export const SKIP_FOCUS_ARRIVAL_SECONDS = 1.5;

/**
 * Whether the skip button takes focus when it appears: only when playback
 * ran into the segment from its start (the tvOS behaviour). A seek or scrub
 * into the middle of an intro, or an offer coming back after the panel
 * closed, shows the button without stealing the D-pad from the surface.
 */
export function shouldFocusSkip(
  offer: Pick<SkipOffer, 'segment' | 'shownAtSeconds'> | undefined,
  positionSeconds: number,
  options: { scrubbing?: boolean; seeking?: boolean } = {},
): boolean {
  if (!offer || options.scrubbing === true || options.seeking === true) return false;
  const fromStart = offer.shownAtSeconds - offer.segment.startSeconds;
  if (fromStart < 0 || fromStart > SKIP_FOCUS_START_WINDOW_SECONDS) return false;
  const since = positionSeconds - offer.shownAtSeconds;
  return since >= 0 && since <= SKIP_FOCUS_ARRIVAL_SECONDS;
}
