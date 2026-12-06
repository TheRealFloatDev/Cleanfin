import {
  easing as easings,
  tokenEasing,
  type EasingName,
  type MotionToken,
} from '../tokens/tokens';
import { isReducedMotion, motionDuration } from './reduced-motion';

/**
 * A keyframe that may only touch compositor-friendly properties. Anything else
 * (width, top, colours…) would trigger layout or paint on every frame.
 */
export interface MotionKeyframe {
  transform?: string;
  opacity?: number;
  /**
   * Only for FLIP radius correction on a single overlay clone (see flip.ts).
   * Never use it on regular UI.
   */
  borderRadius?: string;
  offset?: number;
  easing?: string;
}

export type MotionResult = 'finished' | 'cancelled';

/** Promise of an animation's outcome, plus a way to stop it. */
export type MotionHandle = Promise<MotionResult> & {
  /**
   * Stops the animation. By default the element keeps its current on-screen
   * state (so a follow-up animation can start from there); pass `false` to
   * let it snap back to its un-animated styles.
   */
  cancel(holdCurrent?: boolean): void;
};

export interface AnimateOptions {
  /** Easing token or raw CSS easing. Defaults to the token's easing. */
  easing?: EasingName | (string & {});
  /** Overrides the token duration (ms). Still shortened by "reduce motion". */
  duration?: number;
  delay?: number;
  /**
   * Write the final keyframe to the inline style when finished (default true).
   * Chromium 79 has no `Animation.commitStyles()`, so this is done by hand.
   */
  commit?: boolean;
  /** Aborting cancels the animation (holding the current state). */
  signal?: AbortSignal;
}

const ANIMATED_PROPS = ['transform', 'opacity'] as const;

/**
 * Runs a Web Animation on `el` with a motion token's duration and easing.
 *
 * - Chromium 79: `Animation.finished` is unreliable, so `onfinish`/`oncancel` are used.
 * - "Reduce motion": transforms are dropped, only opacity fades remain (short);
 *   without an opacity change the final state is applied immediately.
 * - `will-change` is set only for the duration of the animation.
 * - Without `element.animate` (tests, very old engines) the final state is applied at once.
 */
export function animate(
  el: HTMLElement,
  keyframes: readonly MotionKeyframe[],
  token: MotionToken,
  options: AnimateOptions = {},
): MotionHandle {
  const reduced = isReducedMotion();
  const frames = reduced ? reduceKeyframes(keyframes) : keyframes;
  const last = keyframes[keyframes.length - 1];
  const commit = options.commit !== false;
  const duration = reduced ? motionDuration(token) : (options.duration ?? motionDuration(token));

  if (options.signal?.aborted) return settled('cancelled');

  if (frames.length < 2 || duration <= 0 || typeof el.animate !== 'function') {
    if (commit && last) applyKeyframe(el, last);
    return settled('finished');
  }

  const easingName = options.easing ?? tokenEasing[token];
  const easing = easingName in easings ? easings[easingName as EasingName] : easingName;
  const previousWillChange = el.style.willChange;
  el.style.willChange = animatedProps(frames).join(', ');

  const animation = el.animate(frames as Keyframe[], {
    duration,
    easing,
    delay: options.delay ?? 0,
    fill: 'both',
  });

  let settle: (result: MotionResult) => void = () => undefined;
  let done = false;
  const finish = (result: MotionResult, holdCurrent: boolean): void => {
    if (done) return;
    done = true;
    options.signal?.removeEventListener('abort', onAbort);
    animation.onfinish = null;
    animation.oncancel = null;
    if (result === 'finished') {
      if (commit && last) applyKeyframe(el, last);
    } else if (holdCurrent) {
      holdComputedState(el);
    }
    // Drop the fill-forwards effect; the inline style now carries the state.
    animation.cancel();
    el.style.willChange = previousWillChange;
    settle(result);
  };
  const onAbort = (): void => {
    finish('cancelled', true);
  };

  const promise = new Promise<MotionResult>((resolve) => {
    settle = resolve;
  });
  animation.onfinish = () => {
    finish('finished', false);
  };
  animation.oncancel = () => {
    finish('cancelled', false);
  };
  options.signal?.addEventListener('abort', onAbort);

  return Object.assign(promise, {
    cancel(holdCurrent = true): void {
      finish('cancelled', holdCurrent);
    },
  });
}

/** Keeps only opacity; returns [] if opacity does not change. */
export function reduceKeyframes(keyframes: readonly MotionKeyframe[]): MotionKeyframe[] {
  const out: MotionKeyframe[] = [];
  for (const frame of keyframes) {
    if (frame.opacity === undefined) continue;
    const reduced: MotionKeyframe = { opacity: frame.opacity };
    if (frame.offset !== undefined) reduced.offset = frame.offset;
    out.push(reduced);
  }
  const first = out[0];
  if (!first || out.every((f) => f.opacity === first.opacity)) return [];
  return out;
}

/** Writes a keyframe's animatable values to the inline style. */
export function applyKeyframe(el: HTMLElement, frame: MotionKeyframe): void {
  if (frame.transform !== undefined) el.style.transform = frame.transform;
  if (frame.opacity !== undefined) el.style.opacity = String(frame.opacity);
  if (frame.borderRadius !== undefined) el.style.borderRadius = frame.borderRadius;
}

function holdComputedState(el: HTMLElement): void {
  const computed = getComputedStyle(el);
  el.style.transform = computed.transform === 'none' ? '' : computed.transform;
  el.style.opacity = computed.opacity;
}

function animatedProps(frames: readonly MotionKeyframe[]): string[] {
  return ANIMATED_PROPS.filter((prop) => frames.some((f) => f[prop] !== undefined));
}

function settled(result: MotionResult): MotionHandle {
  return Object.assign(Promise.resolve(result), {
    cancel(): void {
      /* already settled */
    },
  });
}
