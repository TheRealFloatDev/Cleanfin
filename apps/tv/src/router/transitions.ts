import {
  animate,
  imagesOf,
  isImageReady,
  sharedElementTransition,
  whenImagesReady,
  type MotionHandle,
  type MotionKeyframe,
  type SharedElementHandle,
} from '@cleanfin/ui';
import type { TransitionContext, TransitionDriver, TransitionHandle } from './router';

/** Scale of a screen at the far end of the default transition ("settling in"). */
export const SCREEN_ENTER_SCALE = 1.02;

/**
 * How long a forward shared-element flight may wait for the picture it flies
 * (the detail backdrop) to be decoded. Past that the screen opens with the
 * plain transition instead of flying an empty frame.
 */
export const SHARED_IMAGE_WAIT_MS = 150;

/**
 * Default screen transitions, built on the ui motion tokens (`screen` 350 ms,
 * `fade`, `shared` 450 ms). Only transform/opacity animate; with "reduce
 * motion" `animate()` turns all of it into short fades.
 *
 * - push/replace/reset: the new screen fades in from a slight scale-up; the
 *   screen below stays put (and is hidden/removed afterwards).
 * - pop: the top screen fades out towards the slight scale-up, revealing the
 *   screen below, which does not move.
 * - Shared element: the clone flies between source and target (both hidden
 *   meanwhile); the screen itself only fades (a scale would move the target).
 *   The clone always shows real artwork from its first frame: a flight whose
 *   picture is not decoded yet waits for it (at most `SHARED_IMAGE_WAIT_MS`)
 *   and otherwise falls back to the plain transition.
 * - Back during a forward transition reverses it from where it is (`reverse`):
 *   the screen fades out again, the clone flies back to its source.
 */
export const defaultTransitionDriver: TransitionDriver = (ctx) => {
  const shared = ctx.shared;
  if (!shared || !ctx.layer) return run(ctx, false);
  const clonesTarget = ctx.direction === 'back' || shared.sourceIsProxy;
  const pictured = clonesTarget ? shared.target : shared.source;
  // The source element is on screen: its picture is what the user sees.
  if (!clonesTarget) return run(ctx, true);
  const images = imagesOf(pictured).filter((img) => img.getAttribute('src'));
  if (images.length === 0) return run(ctx, !shared.sourceIsProxy);
  if (images.every(isImageReady)) return run(ctx, true);
  // Back: the backdrop had all the time it needed; no picture → no flight.
  if (ctx.direction === 'back') return run(ctx, false);
  return deferred(ctx, whenImagesReady(pictured, SHARED_IMAGE_WAIT_MS));
};

interface Running extends TransitionHandle {
  readonly flight: SharedElementHandle | null;
}

function run(ctx: TransitionContext, withShared: boolean): Running {
  const handles: MotionHandle[] = [];
  const shared = withShared ? ctx.shared : null;

  if (ctx.direction === 'forward') {
    const el = ctx.entering;
    if (el) {
      const from: MotionKeyframe = shared
        ? { opacity: 0 }
        : { opacity: 0, transform: `scale(${SCREEN_ENTER_SCALE})` };
      const to: MotionKeyframe = shared ? { opacity: 1 } : { opacity: 1, transform: 'none' };
      handles.push(animate(el, [from, to], shared ? 'fade' : 'screen', { commit: true }));
    }
  } else {
    for (const el of ctx.leaving) {
      const from: MotionKeyframe = ctx.fromCurrent
        ? currentState(el)
        : { opacity: 1, transform: 'none' };
      const to: MotionKeyframe = shared
        ? { opacity: 0, transform: from.transform }
        : { opacity: 0, transform: `scale(${SCREEN_ENTER_SCALE})` };
      if (from.transform === undefined) delete to.transform;
      handles.push(animate(el, [from, to], shared ? 'fade' : 'screen', { commit: true }));
    }
  }

  let flight: SharedElementHandle | null = null;
  if (shared && ctx.layer) {
    flight = sharedElementTransition({
      source: shared.source,
      target: shared.target,
      layer: ctx.layer,
      direction: ctx.direction === 'forward' ? 'forward' : 'back',
      sourceRadius: shared.sourceRadius,
      targetRadius: shared.targetRadius,
      // A rect stand-in has nothing to show: fly the target's picture instead.
      cloneOf: shared.sourceIsProxy && ctx.direction === 'forward' ? 'to' : 'from',
      mode: shared.mode,
      token: 'shared',
    });
    handles.push(flight);
  }

  const screens = handles.filter((h) => h !== flight);
  return {
    flight,
    done: Promise.all(handles),
    cancel: (holdCurrent) => {
      for (const handle of handles) handle.cancel(holdCurrent);
    },
    reverse: () => {
      if (ctx.direction !== 'forward') return null;
      for (const handle of screens) handle.cancel(true);
      return reverseFrom(ctx, flight);
    },
  };
}

/** Plays an interrupted forward transition backwards from the current state. */
function reverseFrom(ctx: TransitionContext, flight: SharedElementHandle | null): TransitionHandle {
  const handles: MotionHandle[] = [];
  const el = ctx.entering;
  if (el) {
    const from = currentState(el);
    const to: MotionKeyframe = { opacity: 0, transform: from.transform };
    handles.push(animate(el, [from, to], flight ? 'fade' : 'screen', { commit: true }));
  }
  if (flight) handles.push(flight.reverse());
  return combine(handles);
}

/** Starts `run` once `ready` settles; the entering screen stays invisible until then. */
function deferred(ctx: TransitionContext, ready: Promise<boolean>): TransitionHandle {
  let started: Running | null = null;
  let stopped = false;
  let release: () => void = () => undefined;
  const halted = new Promise<void>((resolve) => {
    release = resolve;
  });
  const done = Promise.race([
    halted,
    ready.then((ok) => {
      if (stopped) return undefined;
      started = run(ctx, ok);
      return started.done;
    }),
  ]);
  return {
    done,
    cancel: (holdCurrent) => {
      if (started) {
        started.cancel(holdCurrent);
        return;
      }
      stopped = true;
      release();
    },
    reverse: () => {
      if (started) return started.reverse?.() ?? null;
      // Nothing is on screen yet (the new screen is still at opacity 0).
      stopped = true;
      release();
      return { done: Promise.resolve(), cancel: () => undefined };
    },
  };
}

function currentState(el: HTMLElement): MotionKeyframe {
  const opacity = el.style.opacity === '' ? 1 : Number(el.style.opacity);
  const transform = el.style.transform;
  return {
    opacity: Number.isFinite(opacity) ? opacity : 1,
    transform: transform === '' ? 'none' : transform,
  };
}

function combine(handles: readonly MotionHandle[]): TransitionHandle {
  return {
    done: Promise.all(handles),
    cancel: (holdCurrent) => {
      for (const handle of handles) handle.cancel(holdCurrent);
    },
  };
}
