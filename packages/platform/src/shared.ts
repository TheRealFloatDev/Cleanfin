/** Helpers shared by the browser and webOS adapters. */
import type { AppVisibility, Subscribable } from './types';
import { createValue, readOnly, type Disposer } from './value';

/** The current global window, or `undefined` outside a browser (tests, SSR). */
export function defaultWindow(): Window | undefined {
  return typeof window === 'undefined' ? undefined : window;
}

/**
 * Input that only reaches an app in the foreground: if the visibility state
 * still says hidden (a missed `visibilitychange` on a TV), it is wrong.
 */
const FOREGROUND_INPUT = ['keydown', 'mousedown', 'pointerdown'] as const;

/**
 * Foreground state from the Page Visibility API (Chromium 68+ has it
 * unprefixed; `webkitHidden` / `webkitvisibilitychange` are read as a
 * fallback). Key or pointer input proves the app is in the foreground and
 * corrects a stuck `hidden` until the next `visibilitychange`.
 */
export function createVisibilitySignal(
  doc: Document | undefined,
  disposer: Disposer,
  extraVisibleEvents: readonly string[] = [],
): Subscribable<AppVisibility> {
  const read = (): AppVisibility => {
    if (!doc) return 'visible';
    if (typeof doc.visibilityState === 'string') {
      return doc.visibilityState === 'hidden' ? 'hidden' : 'visible';
    }
    return (doc as Document & { webkitHidden?: boolean }).webkitHidden === true
      ? 'hidden'
      : 'visible';
  };
  const value = createValue<AppVisibility>(read());
  if (doc) {
    const update = (): void => {
      value.set(read());
    };
    disposer.listen(doc, 'visibilitychange', update);
    if (typeof doc.visibilityState !== 'string') {
      disposer.listen(doc, 'webkitvisibilitychange', update);
    }
    for (const type of FOREGROUND_INPUT) {
      disposer.listen(
        doc,
        type,
        () => {
          if (value.get() === 'hidden') value.set('visible');
        },
        true,
      );
    }
    for (const type of extraVisibleEvents) {
      disposer.listen(doc, type, () => {
        value.set('visible');
      });
    }
  }
  return readOnly(value);
}

export interface PointerSignalOptions {
  /**
   * Mouse moves within this many ms after a key press are ignored, so the
   * synthetic `mousemove` Chromium fires when content scrolls under a resting
   * cursor does not flip the pointer back on. Default 300.
   */
  readonly keyGuardMs?: number;
  readonly now?: () => number;
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);

/**
 * Pointer visibility for mouse/keyboard: real mouse movement → `true`,
 * any non-modifier key press → `false` (debounced as described above).
 */
export function createMousePointerSignal(
  win: Window | undefined,
  disposer: Disposer,
  options: PointerSignalOptions = {},
): Subscribable<boolean> {
  const value = createValue(false);
  const guard = options.keyGuardMs ?? 300;
  const now = options.now ?? (() => Date.now());
  let lastKeyAt = Number.NEGATIVE_INFINITY;
  if (win) {
    disposer.listen(
      win,
      'keydown',
      (event) => {
        if (MODIFIER_KEYS.has((event as KeyboardEvent).key)) return;
        lastKeyAt = now();
        value.set(false);
      },
      true,
    );
    disposer.listen(
      win,
      'mousemove',
      (event) => {
        const { movementX, movementY } = event as MouseEvent;
        // Synthetic moves (layout/scroll under a still cursor) report no movement.
        // `movementX` may be undefined in old engines/jsdom: treat as real movement.
        if (movementX === 0 && movementY === 0) return;
        if (now() - lastKeyAt < guard) return;
        value.set(true);
      },
      true,
    );
  }
  return readOnly(value);
}
