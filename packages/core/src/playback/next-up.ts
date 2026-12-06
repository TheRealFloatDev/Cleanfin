import type { BaseItemDtoQueryResult } from '../api/dto';
import { EPISODE_FIELDS, LIST_IMAGE_TYPES } from '../library/fields';
import { toMediaItem } from '../library/mapping';
import type { MediaItem } from '../library/types';
import type { UserSession } from '../session';
import type { MediaSegment } from './segments';

export interface NextEpisodeOptions {
  /**
   * Skip specials (season 0) that the server lists after the current episode.
   * Default `false`: the server's order is followed, which places specials
   * inline only when the library is set up that way ("display specials within
   * seasons"); otherwise they form season 0 before season 1 and never follow a
   * regular episode.
   */
  readonly skipSpecials?: boolean;
}

/**
 * Pure part of {@link getEpisodeAfter}: the episode after `currentId` in a list
 * in the server's playback order (must contain the current episode).
 * Crosses season boundaries; `undefined` after the last episode.
 */
export function pickNextEpisode(
  episodes: readonly MediaItem[],
  currentId: string,
  options: NextEpisodeOptions = {},
): MediaItem | undefined {
  const index = episodes.findIndex((e) => e.id === currentId);
  if (index < 0) return undefined;
  const current = episodes[index];
  for (const episode of episodes.slice(index + 1)) {
    if (episode.kind !== 'Episode' || episode.id === currentId) continue;
    if (
      options.skipSpecials === true &&
      episode.parentIndexNumber === 0 &&
      current?.parentIndexNumber !== 0
    ) {
      continue;
    }
    return episode;
  }
  return undefined;
}

/**
 * The episode that follows `episode` in its series
 * (`/Shows/{seriesId}/Episodes?startItemId=…`, missing episodes excluded), or
 * `undefined` for the last episode or non-episodes.
 */
export async function getEpisodeAfter(
  session: UserSession,
  episode: Pick<MediaItem, 'id' | 'kind' | 'seriesId'>,
  options: NextEpisodeOptions & { signal?: AbortSignal } = {},
): Promise<MediaItem | undefined> {
  if (episode.kind !== 'Episode' || !episode.seriesId) return undefined;
  const result = await session.api.get<BaseItemDtoQueryResult | undefined>(
    `/Shows/${encodeURIComponent(episode.seriesId)}/Episodes`,
    {
      query: {
        userId: session.userId,
        startItemId: episode.id,
        limit: 20,
        isMissing: false,
        fields: EPISODE_FIELDS,
        enableImageTypes: LIST_IMAGE_TYPES,
        imageTypeLimit: 1,
        enableUserData: true,
      },
      signal: options.signal,
    },
  );
  const items = (result?.Items ?? []).map((dto) => toMediaItem(dto, session.serverId));
  return pickNextEpisode(items, episode.id, options);
}

export interface NextUpTiming {
  /** Without a usable outro segment: show the card this long before the end. Default 30 s. */
  readonly secondsBeforeEnd?: number;
  /**
   * Outro segments starting before this fraction of the duration are ignored
   * (mis-detections, mid-episode credits). Default 0.5.
   */
  readonly minOutroFraction?: number;
}

/**
 * When the "Next episode" card appears: at the start of the (last) outro
 * segment, else `secondsBeforeEnd` before the end. `undefined` without a
 * known duration.
 */
export function nextUpStartSeconds(
  durationSeconds: number | undefined,
  segments: readonly MediaSegment[],
  timing: NextUpTiming = {},
): number | undefined {
  if (durationSeconds === undefined || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return undefined;
  }
  const minStart = durationSeconds * (timing.minOutroFraction ?? 0.5);
  const outros = segments.filter(
    (s) => s.type === 'Outro' && s.startSeconds >= minStart && s.startSeconds < durationSeconds,
  );
  const outro = outros[outros.length - 1];
  if (outro) return outro.startSeconds;
  return Math.max(0, durationSeconds - (timing.secondsBeforeEnd ?? 30));
}

/** State of the "Next episode" card. */
export interface NextUpCardState {
  readonly visible: boolean;
  /**
   * Seconds left until the next episode starts by itself, while the countdown
   * runs (`undefined` without countdown: autoplay off, dismissed or "still
   * watching?" pending).
   */
  readonly remainingSeconds: number | undefined;
  /** The countdown reached zero: start the next episode now. */
  readonly due: boolean;
}

/**
 * Card + countdown model, driven by the playback position (so pausing pauses
 * the countdown). The card is visible from `startSeconds` on; with
 * `countdown`, it counts `countdownSeconds` of continuous playback down and
 * then reports `due`. A jump of the position (seek within the credits)
 * restarts the countdown, so the card stays without starting at once. `dismiss()` hides the card and cancels the countdown until the
 * position goes back before `startSeconds`.
 */
export interface NextUpCardTracker {
  update(positionSeconds: number): NextUpCardState;
  readonly state: NextUpCardState;
  dismiss(): void;
  /** Turns the countdown on/off (e.g. "still watching?" pending). */
  setCountdown(enabled: boolean): void;
}

const HIDDEN: NextUpCardState = { visible: false, remainingSeconds: undefined, due: false };

/** Position steps above this (seconds) are jumps, not playback (time updates come every ≤ 1 s, even at 2×). */
const MAX_CONTINUOUS_STEP_SECONDS = 3;

export function createNextUpCardTracker(options: {
  startSeconds: number;
  countdownSeconds?: number;
  countdown: boolean;
  /**
   * Position steps larger than this (seconds, either direction) are jumps
   * that restart the countdown. Default 3 (time updates arrive every ≤ 1 s
   * of playback, also at 2×). Feed positions at least that often.
   */
  maxStepSeconds?: number;
}): NextUpCardTracker {
  const length = options.countdownSeconds ?? 10;
  const maxStep = options.maxStepSeconds ?? MAX_CONTINUOUS_STEP_SECONDS;
  let countdown = options.countdown;
  let shownAt: number | undefined;
  let dismissed = false;
  let state: NextUpCardState = HIDDEN;
  let last = 0;

  const compute = (position: number): NextUpCardState => {
    if (position < options.startSeconds) {
      shownAt = undefined;
      dismissed = false;
      return HIDDEN;
    }
    if (dismissed) return HIDDEN;
    shownAt ??= position;
    if (!countdown) return { visible: true, remainingSeconds: undefined, due: false };
    const remaining = Math.max(0, length - (position - shownAt));
    return { visible: true, remainingSeconds: remaining, due: remaining <= 0 };
  };

  return {
    get state() {
      return state;
    },
    update(position) {
      if (Number.isFinite(position)) {
        // Only continuous playback counts: a jump (seek inside the credits)
        // restarts the countdown instead of consuming it.
        if (shownAt !== undefined && Math.abs(position - last) > maxStep) {
          shownAt = position;
        }
        last = position;
      }
      state = compute(last);
      return state;
    },
    dismiss() {
      dismissed = true;
      state = HIDDEN;
    },
    setCountdown(enabled) {
      if (enabled === countdown) return;
      countdown = enabled;
      // A countdown starts fresh from the moment it is (re-)enabled.
      if (shownAt !== undefined) shownAt = last;
      state = compute(last);
    },
  };
}

/**
 * "Are you still watching?": ask instead of auto-starting once `limit`
 * episodes in a row were started automatically without any user input.
 * `limit <= 0` disables the question.
 */
export function shouldAskStillWatching(autoStartedInARow: number, limit: number): boolean {
  return limit > 0 && autoStartedInARow >= limit;
}
