import { createSignal, getOwner, onCleanup, type Accessor } from 'solid-js';
import { easing as easings } from '../tokens/tokens';
import { isReducedMotion, motionDuration } from '../motion/reduced-motion';

/**
 * Drives one `translate3d` scroll axis of a track element with CSS
 * transitions (compositor-only, never `scrollLeft`).
 *
 * Retargeting: a new target while a transition runs starts a new transition
 * from the *current* on-screen value (CSS does this natively) – animations are
 * never queued. When moves come faster than the token duration (a held D-pad
 * key), the scroller switches to linear transitions of ~1.6 × the key
 * interval: the track then glides at exactly the key rate with ~0.6 items of
 * lag instead of stop-and-go easing per step.
 *
 * It also keeps an estimate of the on-screen position (`lag()`), so the
 * virtualized window can cover the area the content is still travelling
 * through without measuring anything.
 *
 * "Reduce motion": the track jumps (no sliding at all).
 */
export interface AxisScroller {
  /** Move to `offset` (px). `animate: false` jumps. */
  to(offset: number, animate: boolean): void;
  /** Current target offset. */
  target(): number;
  /** Estimated `visual - target` right now (0 when idle). */
  lag(now?: number): number;
  /** ms until the running scroll animation has arrived (0 when idle). */
  settleIn(now?: number): number;
  /** Attach/replace the track element; applies the current target without animation. */
  attach(el: HTMLElement | undefined): void;
}

export interface AxisScrollerOptions {
  axis: 'x' | 'y';
  initial?: number;
  /** Token for single moves (default `screen`). */
  token?: 'focus' | 'screen' | 'fade';
  now?: () => number;
}

const FAST_FACTOR = 1.6;
const FAST_MIN = 90;

export function createAxisScroller(options: AxisScrollerOptions): AxisScroller {
  const now =
    options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const token = options.token ?? 'screen';
  let el: HTMLElement | undefined;
  let target = options.initial ?? 0;
  // Motion bookkeeping for the visual estimate.
  let from = target;
  let start = -Infinity;
  let length = 0;
  let lastMove = -Infinity;

  const transform = (v: number): string =>
    options.axis === 'x'
      ? `translate3d(${String(-v)}px, 0, 0)`
      : `translate3d(0, ${String(-v)}px, 0)`;

  const visual = (t: number): number => {
    if (length <= 0 || t >= start + length) return target;
    const p = Math.max(0, (t - start) / length);
    // Linear estimate; the token curve front-loads, so this errs on the side
    // of more coverage.
    return from + (target - from) * p;
  };

  const apply = (animate: boolean, ms: number, curve: string): void => {
    if (!el) return;
    el.style.transition = animate && ms > 0 ? `transform ${String(ms)}ms ${curve}` : 'none';
    el.style.transform = transform(target);
  };

  return {
    to(offset, animate) {
      const t = now();
      if (offset === target) return;
      const base = motionDuration(token);
      if (!animate || base <= 0 || isReducedMotion()) {
        target = offset;
        from = offset;
        length = 0;
        lastMove = t;
        apply(false, 0, '');
        return;
      }
      const dt = t - lastMove;
      const fast = dt < base;
      const ms = fast ? Math.min(base, Math.max(FAST_MIN, Math.round(dt * FAST_FACTOR))) : base;
      from = visual(t);
      target = offset;
      start = t;
      length = ms;
      lastMove = t;
      apply(true, ms, fast ? easings.linear : easings.standard);
    },
    target: () => target,
    lag(t = now()) {
      return visual(t) - target;
    },
    settleIn(t = now()) {
      return length <= 0 ? 0 : Math.max(0, start + length - t);
    },
    attach(next) {
      el = next;
      from = target;
      length = 0;
      apply(false, 0, '');
    },
  };
}

/**
 * The scroller's lag as a signal that returns to 0 once the scroll animation
 * has arrived, so the extra items/sections the virtualized window keeps for
 * the travelled area are released afterwards.
 */
export function createLag(
  scroller: AxisScroller,
): [lag: Accessor<number>, update: (limit: number) => void] {
  const [lag, setLag] = createSignal(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (getOwner()) {
    onCleanup(() => {
      clearTimeout(timer);
    });
  }
  const update = (limit: number): void => {
    const value = scroller.lag();
    setLag(Math.max(-limit, Math.min(limit, value)));
    clearTimeout(timer);
    timer = undefined;
    const ms = scroller.settleIn();
    if (ms > 0 && value !== 0) {
      timer = setTimeout(() => {
        timer = undefined;
        setLag(0);
      }, ms + 16);
    }
  };
  return [lag, update];
}
