/** Jellyfin time unit: 1 tick = 100 ns, so 10,000,000 ticks per second. */
export const TICKS_PER_SECOND = 10_000_000;

/** Converts Jellyfin ticks to seconds (fractional). */
export function ticksToSeconds(ticks: number): number {
  return ticks / TICKS_PER_SECOND;
}

/** Converts seconds to whole Jellyfin ticks. Negative/non-finite input yields 0. */
export function secondsToTicks(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * TICKS_PER_SECOND);
}

/** `ticksToSeconds` for optional values. */
export function optionalTicksToSeconds(ticks: number | null | undefined): number | undefined {
  return typeof ticks === 'number' && Number.isFinite(ticks) ? ticksToSeconds(ticks) : undefined;
}
