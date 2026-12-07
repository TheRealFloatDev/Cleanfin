import { createEffect, createSignal, on, onCleanup, type Accessor } from 'solid-js';

export interface OsdTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface OsdVisibility {
  readonly visible: Accessor<boolean>;
  /** Any input: show and restart the hide countdown. */
  show(): void;
  /** Hide now (Back while playing). Ignored while pinned; returns whether the OSD is hidden. */
  hide(): boolean;
}

export interface OsdVisibilityOptions {
  /** While `true` the OSD stays visible (paused, scrubbing, panel open, hover …). */
  readonly pinned: Accessor<boolean>;
  /** Default 3000 ms. */
  readonly hideAfterMs?: number;
  readonly timers?: OsdTimers;
}

const defaultTimers: OsdTimers = {
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => {
    window.clearTimeout(handle as number);
  },
  now: () => Date.now(),
};

/**
 * OSD auto-hide: visible after input, hidden after `hideAfterMs` without
 * input unless pinned. One timer at most, and none while hidden or pinned;
 * frequent input (pointer moves) only stores a timestamp.
 */
export function createOsdVisibility(options: OsdVisibilityOptions): OsdVisibility {
  const timers = options.timers ?? defaultTimers;
  const hideAfter = options.hideAfterMs ?? 3000;
  const [visible, setVisible] = createSignal(false);
  let lastActivity = 0;
  let timer: unknown;

  const clear = (): void => {
    if (timer !== undefined) timers.clearTimeout(timer);
    timer = undefined;
  };

  const arm = (ms: number): void => {
    timer = timers.setTimeout(() => {
      timer = undefined;
      if (options.pinned()) return;
      const remaining = lastActivity + hideAfter - timers.now();
      if (remaining > 0) arm(remaining);
      else setVisible(false);
    }, ms);
  };

  const show = (): void => {
    lastActivity = timers.now();
    setVisible(true);
    if (timer === undefined && !options.pinned()) arm(hideAfter);
  };

  createEffect(
    on(options.pinned, (pinned) => {
      if (pinned) {
        clear();
        setVisible(true);
      } else if (visible()) {
        lastActivity = timers.now();
        clear();
        arm(hideAfter);
      }
    }),
  );
  onCleanup(clear);

  return {
    visible,
    show,
    hide: () => {
      if (options.pinned()) return false;
      clear();
      setVisible(false);
      return true;
    },
  };
}
