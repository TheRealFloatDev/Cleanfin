import {
  animate,
  sharedElementTransition,
  type MotionHandle,
  type MotionKeyframe,
} from '@cleanfin/ui';
import type { TransitionDriver, TransitionHandle } from './router';

/** Scale of a screen at the far end of the default transition ("settling in"). */
export const SCREEN_ENTER_SCALE = 1.02;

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
 */
export const defaultTransitionDriver: TransitionDriver = (ctx) => {
  const handles: MotionHandle[] = [];
  const shared = ctx.shared;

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

  if (shared && ctx.layer) {
    handles.push(
      sharedElementTransition({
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
      }),
    );
  }

  return combine(handles);
};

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
