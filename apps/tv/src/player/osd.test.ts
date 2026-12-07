import { createRoot, createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOsdVisibility, type OsdVisibility } from './osd';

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
