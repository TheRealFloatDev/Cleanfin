import { describe, expect, it } from 'vitest';
import { scrubStep, type ScrubState } from './scrubber';

describe('scrubStep', () => {
  it('starts at the current position and steps 10 s', () => {
    const s = scrubStep(undefined, { direction: 1, now: 0, currentSeconds: 100 });
    expect(s).toMatchObject({ positionSeconds: 110, originSeconds: 100, stepSeconds: 10 });
  });

  it('accelerates while the key is held (key repeats within the window)', () => {
    let state: ScrubState | undefined;
    const sizes: number[] = [];
    for (let t = 0; t <= 9000; t += 250) {
      state = scrubStep(state, { direction: 1, now: t, currentSeconds: 0, durationSeconds: 1e6 });
      sizes.push(state.stepSeconds);
    }
    expect(sizes[0]).toBe(10);
    expect(sizes[6]).toBe(30); // 1500 ms
    expect(sizes[16]).toBe(60); // 4000 ms
    expect(sizes[32]).toBe(120); // 8000 ms
  });

  it('restarts the hold after a pause or a direction change', () => {
    let state = scrubStep(undefined, { direction: 1, now: 0, currentSeconds: 0 });
    for (let t = 200; t <= 2000; t += 200) {
      state = scrubStep(state, { direction: 1, now: t, currentSeconds: 0 });
    }
    expect(state.stepSeconds).toBe(30);
    const back = scrubStep(state, { direction: -1, now: 2100, currentSeconds: 0 });
    expect(back.stepSeconds).toBe(10);
    const later = scrubStep(state, { direction: 1, now: 5000, currentSeconds: 0 });
    expect(later.stepSeconds).toBe(10);
    expect(later.originSeconds).toBe(0);
  });

  it('clamps to the duration minus the end margin and to 0, honours a custom policy', () => {
    const end = scrubStep(undefined, {
      direction: 1,
      now: 0,
      currentSeconds: 90,
      durationSeconds: 100,
    });
    // Never onto the end (would mark the item played / start the next episode).
    expect(end.positionSeconds).toBe(95);
    // Already past the limit: forward does not move (and never backwards).
    const past = scrubStep(undefined, {
      direction: 1,
      now: 0,
      currentSeconds: 98,
      durationSeconds: 100,
    });
    expect(past.positionSeconds).toBe(98);
    const back = scrubStep(past, {
      direction: -1,
      now: 1000,
      currentSeconds: 98,
      durationSeconds: 100,
    });
    expect(back.positionSeconds).toBe(88);
    const noMargin = scrubStep(undefined, {
      direction: 1,
      now: 0,
      currentSeconds: 95,
      durationSeconds: 100,
      policy: { endMarginSeconds: 0 },
    });
    expect(noMargin.positionSeconds).toBe(100);
    const start = scrubStep(undefined, { direction: -1, now: 0, currentSeconds: 4 });
    expect(start.positionSeconds).toBe(0);
    const custom = scrubStep(undefined, {
      direction: 1,
      now: 0,
      currentSeconds: 0,
      policy: { steps: [{ afterMs: 0, stepSeconds: 5 }] },
    });
    expect(custom.positionSeconds).toBe(5);
  });
});
