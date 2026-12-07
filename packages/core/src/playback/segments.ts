import type { components } from '../api/generated/jellyfin-openapi';
import type { UserSession } from '../session';
import { ticksToSeconds } from '../util/ticks';

type MediaSegmentDto = components['schemas']['MediaSegmentDto'];
type MediaSegmentDtoQueryResult = components['schemas']['MediaSegmentDtoQueryResult'];

/** Jellyfin media segment type (10.10+). */
export type MediaSegmentType = 'Intro' | 'Outro' | 'Recap' | 'Preview' | 'Commercial' | 'Unknown';

/** A marked section of an item (intro, credits, …), times in seconds. */
export interface MediaSegment {
  readonly id: string;
  readonly itemId: string;
  readonly type: MediaSegmentType;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

const TYPES: readonly MediaSegmentType[] = [
  'Intro',
  'Outro',
  'Recap',
  'Preview',
  'Commercial',
  'Unknown',
];

/** Maps segment DTOs; drops invalid ones (no type, end ≤ start) and sorts by start. */
export function toMediaSegments(
  dtos: readonly Partial<MediaSegmentDto>[] | null | undefined,
): MediaSegment[] {
  const result: MediaSegment[] = [];
  for (const dto of dtos ?? []) {
    const type = TYPES.find((t) => t === dto.Type);
    const start = dto.StartTicks;
    const end = dto.EndTicks;
    if (!type || typeof start !== 'number' || typeof end !== 'number') continue;
    const startSeconds = Math.max(0, ticksToSeconds(start));
    const endSeconds = ticksToSeconds(end);
    if (!(endSeconds > startSeconds)) continue;
    result.push({ id: dto.Id ?? '', itemId: dto.ItemId ?? '', type, startSeconds, endSeconds });
  }
  return result.sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds);
}

/**
 * Media segments of an item (`GET /MediaSegments/{itemId}`, Jellyfin 10.10+),
 * sorted by start. `types` restricts the result (`includeSegmentTypes`).
 */
export async function getMediaSegments(
  session: UserSession,
  itemId: string,
  options: { types?: readonly MediaSegmentType[]; signal?: AbortSignal } = {},
): Promise<MediaSegment[]> {
  const result = await session.api.get<MediaSegmentDtoQueryResult | undefined>(
    `/MediaSegments/${encodeURIComponent(itemId)}`,
    { query: { includeSegmentTypes: options.types }, signal: options.signal },
  );
  return toMediaSegments(result?.Items);
}

/**
 * The segment containing `positionSeconds` (start inclusive, end exclusive).
 * With overlapping segments, the one that started last wins. `segments` must be
 * sorted by start (as returned by {@link getMediaSegments}).
 */
export function activeSegment(
  segments: readonly MediaSegment[],
  positionSeconds: number,
): MediaSegment | undefined {
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    if (!segment || segment.startSeconds > positionSeconds) continue;
    if (positionSeconds < segment.endSeconds) return segment;
  }
  return undefined;
}

/** When to offer "Skip intro" & co. */
export interface SkipOfferPolicy {
  /** Segment types that get a skip button. Default: Intro, Recap, Preview, Commercial, Outro. */
  readonly types?: readonly MediaSegmentType[];
  /** Segments shorter than this are ignored. Default 3 s. */
  readonly minDurationSeconds?: number;
  /** How long (in playback seconds) the button stays visible. Default 8 s. */
  readonly visibleSeconds?: number;
  /**
   * No offer when less than this remains of the segment (the skip would hardly
   * save anything). Default 2 s.
   */
  readonly minRemainingSeconds?: number;
}

/** A visible skip button. */
export interface SkipOffer {
  readonly segment: MediaSegment;
  /** Where skipping jumps to (segment end). */
  readonly targetSeconds: number;
  /** Position at which the offer appeared. */
  readonly shownAtSeconds: number;
  /** Position at which it disappears by itself. */
  readonly hideAtSeconds: number;
}

/**
 * Tracks the skip offer while playing; feed every position update.
 *
 * Rules: the offer appears when the position enters an eligible segment (from
 * its start or wherever playback enters it), disappears after
 * `visibleSeconds` of playback or at the segment end, and is not offered again
 * for a segment the user skipped or ignored (timed out / dismissed) – unless
 * the position jumps back by more than 1 s to before the segment's end, i.e.
 * the user rewinds into (or before) the segment. Feed only settled positions
 * (not while a seek is in flight).
 */
export interface SkipOfferTracker {
  /** Updates with the current position; returns the offer to show (or `undefined`). */
  update(positionSeconds: number): SkipOffer | undefined;
  /** The current offer. */
  readonly offer: SkipOffer | undefined;
  /** Hides the current offer (user ignored it); returns whether there was one. */
  dismiss(): boolean;
  /**
   * Marks the current offer as used and returns the seek target, or
   * `undefined` without an offer.
   */
  accept(): number | undefined;
  /** Replaces the segments (e.g. next item) and forgets all handled segments. */
  reset(segments: readonly MediaSegment[]): void;
}

const DEFAULT_SKIP_TYPES: readonly MediaSegmentType[] = [
  'Intro',
  'Recap',
  'Preview',
  'Commercial',
  'Outro',
];

/** Creates a {@link SkipOfferTracker}. */
export function createSkipOfferTracker(
  segments: readonly MediaSegment[],
  policy: SkipOfferPolicy = {},
): SkipOfferTracker {
  const types = policy.types ?? DEFAULT_SKIP_TYPES;
  const minDuration = policy.minDurationSeconds ?? 3;
  const visible = policy.visibleSeconds ?? 8;
  const minRemaining = policy.minRemainingSeconds ?? 2;
  let eligible: MediaSegment[] = [];
  /** Segments the user skipped or ignored (dismissed / timed out / left). */
  let handled = new Set<MediaSegment>();
  let offer: SkipOffer | undefined;
  let last: number | undefined;

  const setSegments = (list: readonly MediaSegment[]): void => {
    eligible = [...list]
      .filter((s) => types.includes(s.type) && s.endSeconds - s.startSeconds >= minDuration)
      .sort((a, b) => a.startSeconds - b.startSeconds);
    handled = new Set();
    offer = undefined;
    last = undefined;
  };
  setSegments(segments);

  const tracker: SkipOfferTracker = {
    get offer() {
      return offer;
    },
    update(position) {
      if (!Number.isFinite(position)) return offer;
      // Jumped back: segments ending after the new position may be offered again.
      if (last !== undefined && position < last - 1) {
        for (const segment of handled) if (segment.endSeconds > position) handled.delete(segment);
        if (offer && position < offer.shownAtSeconds) offer = undefined;
      }
      last = position;
      if (offer) {
        const inSegment =
          position >= offer.segment.startSeconds && position < offer.segment.endSeconds;
        if (inSegment && position < offer.hideAtSeconds) return offer;
        // Timed out or left the segment: counts as ignored.
        handled.add(offer.segment);
        offer = undefined;
      }
      const segment = activeSegment(eligible, position);
      if (!segment || handled.has(segment)) return undefined;
      if (segment.endSeconds - position < minRemaining) return undefined;
      offer = {
        segment,
        targetSeconds: segment.endSeconds,
        shownAtSeconds: position,
        hideAtSeconds: Math.min(segment.endSeconds, position + visible),
      };
      return offer;
    },
    dismiss() {
      if (!offer) return false;
      handled.add(offer.segment);
      offer = undefined;
      return true;
    },
    accept() {
      if (!offer) return undefined;
      const target = offer.targetSeconds;
      handled.add(offer.segment);
      offer = undefined;
      last = target;
      return target;
    },
    reset(list) {
      setSegments(list);
    },
  };
  return tracker;
}
