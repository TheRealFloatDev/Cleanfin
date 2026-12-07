import { createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from 'solid-js';

export interface OsdTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface OsdVisibility {
  readonly visible: Accessor<boolean>;
  /**
   * Paused and idle for `pauseIdleAfterMs`: the OSD is hidden and the still
   * frame is dimmed (OLED care). Any input (`show()`) ends it.
   */
  readonly dimmed: Accessor<boolean>;
  /** Any input: show, undim and restart the hide / pause-idle countdown. */
  show(): void;
  /**
   * Hide now (Back while playing). Ignored while pinned or paused; returns
   * whether the OSD is hidden.
   */
  hide(): boolean;
}

export interface OsdVisibilityOptions {
  /** While `true` the OSD stays visible (scrubbing, panel open, loading …). Wins over `paused`. */
  readonly pinned: Accessor<boolean>;
  /**
   * Plain pause (no other pin reason): the OSD stays visible, but after
   * `pauseIdleAfterMs` without input it hides and `dimmed` turns on.
   */
  readonly paused?: Accessor<boolean>;
  /** Default 3000 ms. */
  readonly hideAfterMs?: number;
  /** Default `PAUSE_IDLE_MS`. */
  readonly pauseIdleAfterMs?: number;
  readonly timers?: OsdTimers;
}

/** Paused without input this long: hide the OSD and dim the still frame. */
export const PAUSE_IDLE_MS = 30_000;

const defaultTimers: OsdTimers = {
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => {
    window.clearTimeout(handle as number);
  },
  now: () => Date.now(),
};

type Mode = 'pinned' | 'paused' | 'free';

/**
 * OSD auto-hide: visible after input, hidden after `hideAfterMs` without
 * input unless pinned. While paused it stays for `pauseIdleAfterMs`, then
 * hides and dims the picture. One timer at most, and none while hidden or
 * pinned; frequent input (pointer moves) only stores a timestamp.
 */
export function createOsdVisibility(options: OsdVisibilityOptions): OsdVisibility {
  const timers = options.timers ?? defaultTimers;
  const hideAfter = options.hideAfterMs ?? 3000;
  const pauseIdleAfter = options.pauseIdleAfterMs ?? PAUSE_IDLE_MS;
  const [visible, setVisible] = createSignal(false);
  const [dimmed, setDimmed] = createSignal(false);
  let lastActivity = 0;
  let timer: unknown;

  const mode = createMemo<Mode>(() =>
    options.pinned() ? 'pinned' : options.paused?.() === true ? 'paused' : 'free',
  );
  const idleAfter = (m: Mode): number => (m === 'paused' ? pauseIdleAfter : hideAfter);

  const clear = (): void => {
    if (timer !== undefined) timers.clearTimeout(timer);
    timer = undefined;
  };

  const arm = (ms: number): void => {
    timer = timers.setTimeout(() => {
      timer = undefined;
      const m = mode();
      if (m === 'pinned') return;
      const remaining = lastActivity + idleAfter(m) - timers.now();
      if (remaining > 0) {
        arm(remaining);
        return;
      }
      setVisible(false);
      if (m === 'paused') setDimmed(true);
    }, ms);
  };

  const show = (): void => {
    lastActivity = timers.now();
    setVisible(true);
    setDimmed(false);
    const m = mode();
    if (timer === undefined && m !== 'pinned') arm(idleAfter(m));
  };

  createEffect(
    on(mode, (m) => {
      const wasDimmed = dimmed();
      setDimmed(false);
      clear();
      if (m === 'pinned') {
        setVisible(true);
        return;
      }
      // Entering the pause shows the controls; leaving the dim shows them too.
      if (m === 'paused' || wasDimmed) setVisible(true);
      if (visible()) {
        lastActivity = timers.now();
        arm(idleAfter(m));
      }
    }),
  );
  onCleanup(clear);

  return {
    visible,
    dimmed,
    show,
    hide: () => {
      if (mode() !== 'free') return false;
      clear();
      setVisible(false);
      return true;
    },
  };
}
