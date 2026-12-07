/** Helpers for tests only (not exported from the package). */
import type { MotionKeyframe } from './motion/animate';

export interface FakeAnimation {
  keyframes: MotionKeyframe[];
  options: KeyframeAnimationOptions;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
  cancelled: boolean;
  cancel(): void;
  finish(): void;
}

/** Replaces `el.animate` with a controllable fake and returns the created animations. */
export function fakeAnimate(el: HTMLElement): FakeAnimation[] {
  const animations: FakeAnimation[] = [];
  const animate = (keyframes: MotionKeyframe[], options: KeyframeAnimationOptions) => {
    const animation: FakeAnimation = {
      keyframes,
      options,
      onfinish: null,
      oncancel: null,
      cancelled: false,
      cancel() {
        this.cancelled = true;
      },
      finish() {
        this.onfinish?.();
      },
    };
    animations.push(animation);
    return animation;
  };
  (el as unknown as { animate: typeof animate }).animate = animate;
  return animations;
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets pending promise callbacks run. */
export async function flushPromises(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}
