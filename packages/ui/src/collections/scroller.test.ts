import { createRoot } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setReducedMotion } from '../motion/reduced-motion';
import { createAxisScroller, createLag } from './scroller';

afterEach(() => {
  setReducedMotion(false);
  vi.useRealTimers();
});

describe('axis scroller', () => {
  it('slides with a transition and reports when it arrives', () => {
    let now = 1000;
    const scroller = createAxisScroller({ axis: 'x', now: () => now });
    const el = document.createElement('div');
    scroller.attach(el);
    scroller.to(500, true);
    expect(el.style.transition).toContain('transform');
    expect(el.style.transform).toBe('translate3d(-500px, 0px, 0px)');
    expect(scroller.lag()).toBe(-500); // still at 0 on screen
    expect(scroller.settleIn()).toBeGreaterThan(0);
    now += 10_000;
    expect(scroller.lag()).toBe(0);
    expect(scroller.settleIn()).toBe(0);
  });

  it('jumps without sliding when motion is reduced', () => {
    setReducedMotion(true);
    const scroller = createAxisScroller({ axis: 'y', now: () => 0 });
    const el = document.createElement('div');
    scroller.attach(el);
    scroller.to(300, true);
    expect(el.style.transition).toBe('none');
    expect(el.style.transform).toBe('translate3d(0px, -300px, 0px)');
    expect(scroller.lag()).toBe(0);
  });

  it('lets the lag signal decay to 0 once the scroll has arrived', () => {
    vi.useFakeTimers();
    createRoot((dispose) => {
      let now = 0;
      const scroller = createAxisScroller({ axis: 'x', now: () => now });
      scroller.attach(document.createElement('div'));
      const [lag, update] = createLag(scroller);
      scroller.to(600, true);
      update(1000);
      expect(lag()).toBe(-600);
      now = 5000;
      vi.advanceTimersByTime(1000);
      expect(lag()).toBe(0);
      dispose();
    });
  });
});
