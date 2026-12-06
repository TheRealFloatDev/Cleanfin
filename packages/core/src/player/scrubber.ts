// Remote-control scrubbing: Left/Right move a preview position (accelerating
// while held); the seek happens on release (after a short delay) or OK.

export interface ScrubPolicy {
  /**
   * Step sizes by hold duration: the last entry whose `afterMs` has elapsed
   * since the key went down applies. Default 10 s, 30 s after 1.5 s, 60 s after
   * 4 s, 120 s after 8 s.
   */
  readonly steps?: readonly { readonly afterMs: number; readonly stepSeconds: number }[];
  /**
   * Steps closer together than this (key repeat) count as one hold; a longer
   * gap or a direction change starts a new hold. Default 600 ms.
   */
  readonly repeatWindowMs?: number;
  /** Delay between key release and the seek. Default 800 ms. */
  readonly commitDelayMs?: number;
  /**
   * Scrubbing forward stops this far before the end (seconds), so holding
   * Right never lands on the end (marking the item played / starting the
   * next episode). Default 5.
   */
  readonly endMarginSeconds?: number;
}

export interface ScrubState {
  /** Preview position (what the trickplay thumbnail shows). */
  readonly positionSeconds: number;
  /** Position when scrubbing started (restored on cancel). */
  readonly originSeconds: number;
  readonly direction: 1 | -1;
  /** Size of the last step. */
  readonly stepSeconds: number;
  readonly holdStartedAt: number;
  readonly lastStepAt: number;
}

export const DEFAULT_SCRUB_STEPS: readonly { afterMs: number; stepSeconds: number }[] = [
  { afterMs: 0, stepSeconds: 10 },
  { afterMs: 1500, stepSeconds: 30 },
  { afterMs: 4000, stepSeconds: 60 },
  { afterMs: 8000, stepSeconds: 120 },
];

/**
 * One Left/Right press or key repeat. Starts scrubbing at `currentSeconds`
 * when `state` is `undefined`. The result is clamped to `[0, durationSeconds −
 * endMarginSeconds]` (a position already past that limit does not move forward).
 */
export function scrubStep(
  state: ScrubState | undefined,
  input: {
    direction: 1 | -1;
    now: number;
    currentSeconds: number;
    durationSeconds?: number | undefined;
    policy?: ScrubPolicy | undefined;
  },
): ScrubState {
  const policy = input.policy ?? {};
  const steps = policy.steps ?? DEFAULT_SCRUB_STEPS;
  const window = policy.repeatWindowMs ?? 600;
  const continues = state?.direction === input.direction && input.now - state.lastStepAt <= window;
  const holdStartedAt = continues ? state.holdStartedAt : input.now;
  const held = input.now - holdStartedAt;
  let stepSeconds = steps[0]?.stepSeconds ?? 10;
  for (const step of steps) if (held >= step.afterMs) stepSeconds = step.stepSeconds;
  const from = state?.positionSeconds ?? input.currentSeconds;
  const margin = Math.max(0, policy.endMarginSeconds ?? 5);
  const max =
    input.durationSeconds !== undefined && Number.isFinite(input.durationSeconds)
      ? Math.max(0, input.durationSeconds - margin)
      : Infinity;
  const target = from + input.direction * stepSeconds;
  const positionSeconds =
    input.direction > 0
      ? Math.max(Math.min(from, target), Math.min(max, target))
      : Math.max(0, target);
  return {
    positionSeconds,
    originSeconds: state?.originSeconds ?? input.currentSeconds,
    direction: input.direction,
    stepSeconds,
    holdStartedAt,
    lastStepAt: input.now,
  };
}
