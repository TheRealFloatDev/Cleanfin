import { createRoot, createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOsdVisibility, PAUSE_IDLE_MS, type OsdVisibility } from './osd';

afterEach(() => {
  vi.useRealTimers();
});

function setup(pinnedInitially = false): {
  osd: OsdVisibility;
  setPinned: (v: boolean) => void;
  dispose: () => void;
} {
  vi.useFakeTimers();
  return createRoot((dispose) => {
    const [pinned, setPinned] = createSignal(pinnedInitially);
    const osd = createOsdVisibility({
      pinned,
      timers: {
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (h) => {
          clearTimeout(h as ReturnType<typeof setTimeout>);
        },
        now: () => Date.now(),
      },
    });
    return { osd, setPinned, dispose };
  });
}

describe('OSD auto-hide', () => {
  it('hides 3 s after the last input', () => {
    const { osd, dispose } = setup();
    osd.show();
    expect(osd.visible()).toBe(true);
    vi.advanceTimersByTime(2000);
    osd.show(); // more input restarts the countdown
    vi.advanceTimersByTime(2500);
    expect(osd.visible()).toBe(true);
    vi.advanceTimersByTime(600);
    expect(osd.visible()).toBe(false);
    dispose();
  });

  it('stays while pinned (pause, scrub, panel) and counts down after', () => {
    const { osd, setPinned, dispose } = setup();
    osd.show();
    setPinned(true);
    vi.advanceTimersByTime(10_000);
    expect(osd.visible()).toBe(true);
    expect(osd.hide()).toBe(false); // Back cannot hide it while pinned (→ the player leaves)
    expect(osd.visible()).toBe(true);
    setPinned(false);
    vi.advanceTimersByTime(2900);
    expect(osd.visible()).toBe(true);
    vi.advanceTimersByTime(200);
    expect(osd.visible()).toBe(false);
    dispose();
  });

  it('pinning shows the OSD (e.g. on pause)', () => {
    const { osd, setPinned, dispose } = setup();
    expect(osd.visible()).toBe(false);
    setPinned(true);
    expect(osd.visible()).toBe(true);
    dispose();
  });

  it('hide() hides at once and leaves no timer behind', () => {
    const { osd, dispose } = setup();
    osd.show();
    expect(osd.hide()).toBe(true);
    expect(osd.visible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it('runs no timer while hidden', () => {
    const { osd, dispose } = setup();
    osd.show();
    vi.advanceTimersByTime(3100);
    expect(osd.visible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });
});

function setupPaused(): {
  osd: OsdVisibility;
  setPinned: (v: boolean) => void;
  setPaused: (v: boolean) => void;
  dispose: () => void;
} {
  vi.useFakeTimers();
  return createRoot((dispose) => {
    const [pinned, setPinned] = createSignal(false);
    const [paused, setPaused] = createSignal(false);
    const osd = createOsdVisibility({ pinned, paused });
    return { osd, setPinned, setPaused, dispose };
  });
}

describe('OSD pause idle (OLED care)', () => {
  it(`hides and dims after ${String(PAUSE_IDLE_MS / 1000)} s of pause without input`, () => {
    const { osd, setPaused, dispose } = setupPaused();
    osd.show();
    setPaused(true);
    expect(osd.visible()).toBe(true);
    vi.advanceTimersByTime(PAUSE_IDLE_MS - 100);
    expect(osd.visible()).toBe(true);
    expect(osd.dimmed()).toBe(false);
    expect(osd.hide()).toBe(false); // Back cannot hide it while paused
    vi.advanceTimersByTime(200);
    expect(osd.visible()).toBe(false);
    expect(osd.dimmed()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it('show() undims and restarts the full idle time', () => {
    const { osd, setPaused, dispose } = setupPaused();
    setPaused(true);
    vi.advanceTimersByTime(PAUSE_IDLE_MS);
    expect(osd.dimmed()).toBe(true);
    osd.show();
    expect(osd.dimmed()).toBe(false);
    expect(osd.visible()).toBe(true);
    vi.advanceTimersByTime(20_000);
    osd.show(); // more input restarts the countdown
    vi.advanceTimersByTime(PAUSE_IDLE_MS - 100);
    expect(osd.dimmed()).toBe(false);
    vi.advanceTimersByTime(200);
    expect(osd.dimmed()).toBe(true);
    dispose();
  });

  it('never dims while pinned (panel, scrubbing, loading, error, prompt)', () => {
    const { osd, setPinned, setPaused, dispose } = setupPaused();
    setPaused(true);
    setPinned(true);
    vi.advanceTimersByTime(PAUSE_IDLE_MS * 3);
    expect(osd.visible()).toBe(true);
    expect(osd.dimmed()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    // Unpinned: the countdown starts over.
    setPinned(false);
    vi.advanceTimersByTime(PAUSE_IDLE_MS - 100);
    expect(osd.dimmed()).toBe(false);
    vi.advanceTimersByTime(200);
    expect(osd.dimmed()).toBe(true);
    dispose();
  });

  it('a pin while dimmed (e.g. buffering, a prompt) undims and shows the OSD', () => {
    const { osd, setPinned, setPaused, dispose } = setupPaused();
    setPaused(true);
    vi.advanceTimersByTime(PAUSE_IDLE_MS);
    expect(osd.dimmed()).toBe(true);
    setPinned(true);
    expect(osd.dimmed()).toBe(false);
    expect(osd.visible()).toBe(true);
    dispose();
  });

  it('resuming clears the dim and the pause timer; the OSD then hides after 3 s', () => {
    const { osd, setPaused, dispose } = setupPaused();
    setPaused(true);
    vi.advanceTimersByTime(PAUSE_IDLE_MS);
    expect(osd.dimmed()).toBe(true);
    setPaused(false);
    expect(osd.dimmed()).toBe(false);
    expect(osd.visible()).toBe(true);
    vi.advanceTimersByTime(3100);
    expect(osd.visible()).toBe(false);
    expect(osd.dimmed()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it('resuming before the idle time never dims', () => {
    const { osd, setPaused, dispose } = setupPaused();
    setPaused(true);
    vi.advanceTimersByTime(PAUSE_IDLE_MS - 1000);
    setPaused(false);
    vi.advanceTimersByTime(PAUSE_IDLE_MS * 2);
    expect(osd.dimmed()).toBe(false);
    dispose();
  });

  it('the idle time can be overridden', () => {
    vi.useFakeTimers();
    const { osd, dispose } = createRoot((dispose) => ({
      osd: createOsdVisibility({ pinned: () => false, paused: () => true, pauseIdleAfterMs: 500 }),
      dispose,
    }));
    vi.advanceTimersByTime(400);
    expect(osd.dimmed()).toBe(false);
    vi.advanceTimersByTime(200);
    expect(osd.dimmed()).toBe(true);
    dispose();
  });
});
