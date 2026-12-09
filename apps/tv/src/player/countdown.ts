/**
 * Display smoothing for the "Next episode" countdown.
 *
 * The controller derives the remaining time from the reported playback
 * position, which TVs deliver in coarse, irregular steps (and sometimes
 * slightly backwards). Drawn as is, the countdown bar hops. This helper turns
 * those reports into a displayed value that runs down linearly in real time
 * and only uses the reports to reconcile:
 *
 * - a report within {@link COUNTDOWN_SNAP_SECONDS} of the running value keeps
 *   it undisturbed;
 * - a report further below snaps down (playback ran ahead, seek forward);
 * - a report back at the full countdown snaps up (the countdown restarted:
 *   seek, held and released, another episode);
 * - any other report above the shown value (jitter, recovery after a stall)
 *   never moves the display back: it holds until real time catches up;
 * - while not running (paused, buffering, seeking, held) the value holds;
 * - without reports for {@link COUNTDOWN_STALL_SECONDS} it stops extrapolating,
 *   so a stuck countdown never runs the bar to zero;
 * - while the reported value is above 0 the display never shows 0
 *   ({@link COUNTDOWN_FLOOR_SECONDS}): the controller decides when the next
 *   episode starts, the display waits for it.
 *
 * Pure logic with an injectable clock; nothing here touches the DOM.
 */

/** Reports closer than this (seconds) to the running value keep it undisturbed. */
export const COUNTDOWN_SNAP_SECONDS = 0.75;
/**
 * The display runs on at most this long (seconds of real time) after the last
 * report. Reports arrive about every second while playback advances.
 */
export const COUNTDOWN_STALL_SECONDS = 2;
/** A report this close to the full length (seconds) is a restarted countdown. */
const RESTART_EPSILON_SECONDS = 0.01;
/** Smallest value shown while the controller still reports time left. */
export const COUNTDOWN_FLOOR_SECONDS = 0.1;

export interface CountdownSmoother {
  /**
   * A reported remaining time (seconds); `undefined` clears the countdown
   * (the next defined report starts fresh, without reconciling).
   */
  report(remainingSeconds: number | undefined): void;
  /** Whether the countdown advances (playing, not held). */
  setRunning(running: boolean): void;
  /** Displayed remaining time in seconds at the clock's current time. */
  value(): number | undefined;
}

/** `now` is a monotonic clock in milliseconds (e.g. `performance.now`). */
export function createCountdownSmoother(now: () => number): CountdownSmoother {
  let running = false;
  /** The running line: `base` at `baseAt`, down by real time while running. */
  let base: number | undefined;
  let baseAt = 0;
  /** Upper bound for the display while the line waits above it (no step back). */
  let ceiling = Infinity;
  /** Largest report of this countdown: its full length. */
  let full = 0;
  let reported = 0;
  let reportedAt = 0;

  const floor = (): number => (reported > 0 ? Math.min(reported, COUNTDOWN_FLOOR_SECONDS) : 0);
  const line = (t: number): number | undefined => {
    if (base === undefined) return undefined;
    if (!running) return base;
    const until = Math.min(t, reportedAt + COUNTDOWN_STALL_SECONDS * 1000);
    return base - Math.max(0, until - baseAt) / 1000;
  };
  const valueAt = (t: number): number | undefined => {
    const l = line(t);
    return l === undefined ? undefined : Math.max(floor(), Math.min(l, ceiling));
  };

  return {
    report(remaining) {
      const t = now();
      if (remaining === undefined || !Number.isFinite(remaining)) {
        base = undefined;
        return;
      }
      const target = Math.max(0, remaining);
      const l = line(t);
      const shown = valueAt(t);
      if (l === undefined || shown === undefined || target === 0) {
        // New countdown, or due: show it as reported.
        base = target;
        ceiling = Infinity;
        full = target;
      } else {
        const current = Math.max(floor(), l);
        const diff = target - current;
        if (Math.abs(diff) < COUNTDOWN_SNAP_SECONDS) {
          base = current;
        } else if (diff < 0) {
          base = target;
        } else if (target >= full - RESTART_EPSILON_SECONDS) {
          // Back at the full length: the countdown restarted.
          base = target;
          ceiling = Infinity;
        } else {
          // Above what is shown, but no restart: follow the report, keep
          // the display where it is until real time catches up.
          base = target;
          ceiling = Math.min(ceiling, shown);
        }
        full = Math.max(full, target);
      }
      baseAt = t;
      reported = target;
      reportedAt = t;
    },
    setRunning(next) {
      if (next === running) return;
      const t = now();
      // Freeze (or resume) the line where it is right now.
      base = line(t);
      baseAt = t;
      running = next;
      // A resumed countdown has its full lead again until the next report.
      if (next) reportedAt = t;
    },
    value() {
      return valueAt(now());
    },
  };
}
