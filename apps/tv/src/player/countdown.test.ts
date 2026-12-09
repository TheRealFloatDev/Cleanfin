import { describe, expect, it } from 'vitest';
import {
  COUNTDOWN_FLOOR_SECONDS,
  COUNTDOWN_STALL_SECONDS,
  createCountdownSmoother,
  type CountdownSmoother,
} from './countdown';

interface Harness {
  s: CountdownSmoother;
  advance: (ms: number) => void;
  /** Advances in 250 ms steps, reporting `remaining(elapsedSeconds)` each step. */
  play: (ms: number, remaining: (elapsed: number) => number) => void;
}

function setup(): Harness {
  let t = 1000;
  const s = createCountdownSmoother(() => t);
  let elapsed = 0;
  return {
    s,
    advance: (ms) => {
      t += ms;
    },
    play: (ms, remaining) => {
      for (let done = 0; done < ms; done += 250) {
        t += 250;
        elapsed += 0.25;
        s.report(remaining(elapsed));
      }
    },
  };
}

/** Largest increase and largest single drop between consecutive samples. */
function steps(samples: readonly number[]): { maxBack: number; maxDrop: number } {
  let maxBack = 0;
  let maxDrop = 0;
  for (let i = 1; i < samples.length; i++) {
    const d = (samples[i] ?? 0) - (samples[i - 1] ?? 0);
    maxBack = Math.max(maxBack, d);
    maxDrop = Math.max(maxDrop, -d);
  }
  return { maxBack, maxDrop };
}

describe('countdown smoother', () => {
  it('has no value before the first report and after a clear', () => {
    const { s } = setup();
    expect(s.value()).toBeUndefined();
    s.report(10);
    expect(s.value()).toBe(10);
    s.report(undefined);
    expect(s.value()).toBeUndefined();
  });

  it('runs down linearly between coarse, irregular, backward-jittering reports', () => {
    const { s, advance } = setup();
    s.setRunning(true);
    // Playback position quantised to 0.5–1 s steps, reported at irregular
    // intervals, sometimes 0.2 s backwards.
    let real = 0; // seconds of playback since the countdown started
    let lastReported: number | undefined;
    const samples: number[] = [];
    const gaps = [0, 700, 300, 1000, 450, 950, 600, 250, 1000, 800, 500, 900, 700, 650];
    let step = 0;
    let gapLeft = 0;
    for (let ms = 0; ms <= 9500; ms += 50) {
      if (gapLeft <= 0) {
        const quantum = step % 2 === 0 ? 1 : 0.5;
        const jitter = step % 5 === 3 ? -0.2 : 0;
        const position = Math.max(0, Math.floor(real / quantum) * quantum + jitter);
        const remaining = Math.max(0, 10 - position);
        // The controller only emits changed values.
        if (remaining !== lastReported) s.report(remaining);
        lastReported = remaining;
        gapLeft = gaps[step % gaps.length] ?? 500;
        step += 1;
      }
      samples.push(s.value() ?? NaN);
      advance(50);
      real += 0.05;
      gapLeft -= 50;
    }
    const { maxBack, maxDrop } = steps(samples);
    expect(maxBack).toBe(0); // never moves backwards
    expect(maxDrop).toBeLessThan(0.3); // no hops (a frame is 0.05 s)
    // Roughly linear: within a second of real time throughout.
    samples.forEach((v, i) => {
      expect(Math.abs(v - Math.max(0.1, 10 - i * 0.05))).toBeLessThan(1);
    });
  });

  it('keeps a small backward report from moving the display back', () => {
    const { s, advance } = setup();
    s.setRunning(true);
    s.report(10);
    advance(1000);
    expect(s.value()).toBeCloseTo(9);
    s.report(9.4); // 0.4 s "later" than shown: jitter
    expect(s.value()).toBeCloseTo(9);
    advance(500);
    expect(s.value()).toBeCloseTo(8.5);
  });

  it('holds instead of stepping back on a larger backward report', () => {
    const { s, advance } = setup();
    s.setRunning(true);
    s.report(10);
    advance(1000);
    s.report(9);
    advance(1000);
    s.report(9.5); // 1.5 s above the display: no restart, wait for it
    expect(s.value()).toBeCloseTo(8);
    advance(1000);
    expect(s.value()).toBeCloseTo(8);
    advance(1000);
    expect(s.value()).toBeCloseTo(7.5);
  });

  it('snaps on a big difference (restart, jump ahead)', () => {
    const { s, play } = setup();
    s.setRunning(true);
    s.report(10);
    play(4000, (e) => 10 - e);
    expect(s.value()).toBeCloseTo(6);
    s.report(10); // countdown restarted after a seek: full again
    expect(s.value()).toBe(10);
    play(1000, (e) => 14 - e); // restarted at elapsed 4 s
    expect(s.value()).toBeCloseTo(9);
    s.report(5); // jumped ahead
    expect(s.value()).toBe(5);
  });

  it('holds while not running and resumes from the same value', () => {
    const { s, advance, play } = setup();
    s.setRunning(true);
    s.report(10);
    play(2500, (e) => 10 - e);
    s.setRunning(false);
    const held = s.value();
    expect(held).toBeCloseTo(7.5);
    advance(10_000);
    expect(s.value()).toBe(held);
    s.report(7.6); // reported again while paused: within tolerance, no change
    expect(s.value()).toBe(held);
    s.setRunning(true);
    expect(s.value()).toBe(held);
    advance(1000);
    expect(s.value()).toBeCloseTo(6.5);
  });

  it('stops extrapolating when reports stall, without stepping back afterwards', () => {
    const { s, advance } = setup();
    s.setRunning(true);
    s.report(10);
    advance(1000);
    s.report(9);
    advance(8000); // no reports: the real countdown is stuck
    const held = 9 - COUNTDOWN_STALL_SECONDS;
    expect(s.value()).toBeCloseTo(held);
    s.report(8.8); // advancing again, 1.8 s above the display
    expect(s.value()).toBeCloseTo(held);
    advance(1000);
    s.report(7.8);
    expect(s.value()).toBeCloseTo(held);
    advance(1000);
    s.report(6.8);
    expect(s.value()).toBeCloseTo(6.8); // caught up, running again
    advance(500);
    expect(s.value()).toBeCloseTo(6.3);
  });

  it('never shows 0 before the controller reports 0; never below 0', () => {
    const { s, advance } = setup();
    s.setRunning(true);
    s.report(1);
    advance(1500);
    expect(s.value()).toBe(COUNTDOWN_FLOOR_SECONDS);
    s.report(0.5); // still time left: hold at the floor
    advance(1000);
    expect(s.value()).toBe(COUNTDOWN_FLOOR_SECONDS);
    s.report(0);
    expect(s.value()).toBe(0);
    advance(1000);
    expect(s.value()).toBe(0);
  });

  it('starts fresh after a clear', () => {
    const { s, advance } = setup();
    s.setRunning(true);
    s.report(3);
    advance(500);
    s.report(undefined);
    s.report(2.8); // would be within tolerance, but this is a new countdown
    expect(s.value()).toBe(2.8);
  });
});
