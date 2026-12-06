/** Helpers shared by the browser and webOS adapters. */
import type { AppVisibility, Subscribable } from './types';
import { createValue, readOnly, type Disposer } from './value';

/** The current global window, or `undefined` outside a browser (tests, SSR). */
export function defaultWindow(): Window | undefined {
  return typeof window === 'undefined' ? undefined : window;
}

/** Foreground state from the Page Visibility API (Chromium 79 has it unprefixed). */
export function createVisibilitySignal(
  doc: Document | undefined,
  disposer: Disposer,
  extraVisibleEvents: readonly string[] = [],
): Subscribable<AppVisibility> {
  const read = (): AppVisibility => (doc?.visibilityState === 'hidden' ? 'hidden' : 'visible');
  const value = createValue<AppVisibility>(read());
  if (doc) {
    disposer.listen(doc, 'visibilitychange', () => {
      value.set(read());
    });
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
