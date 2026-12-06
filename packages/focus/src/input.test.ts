import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInputController, type InputController } from './input';
import { createFocusManager, type FocusManager } from './manager';
import type { InputAction } from './types';

const KEYS: Record<string, InputAction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'select',
  Escape: 'back',
  MediaPlayPause: 'playPause',
  MediaStop: 'stop',
};
const mapKey = (e: KeyboardEvent): InputAction | null => KEYS[e.key] ?? null;

function key(type: 'keydown' | 'keyup', k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });
  document.dispatchEvent(event);
  return event;
}

interface Harness {
  fm: FocusManager;
  input: InputController;
  /** Index of the focused leaf in the long row. */
  pos: () => number;
  /** Timestamps (fake clock) of every focus change. */
  moves: number[];
  /** Runs pending animation frames once. */
  frame: () => void;
  frames: () => number;
  /** Advances fake time, rendering a frame every 16 ms. */
  run: (ms: number, frameEvery?: number) => void;
  onSelect: ReturnType<typeof vi.fn>;
  onLongSelect: ReturnType<typeof vi.fn>;
}

let harness: Harness | undefined;

function setup(options: { longHandler?: boolean; onUnhandledBack?: () => boolean } = {}): Harness {
  const fm = createFocusManager({ schedule: () => undefined });
  const row = fm.createContainer(null, { orientation: 'horizontal' });
  const onSelect = vi.fn();
  const onLongSelect = vi.fn();
  for (let i = 0; i < 500; i++) {
    fm.createLeaf(row, {
      id: String(i),
      onSelect,
      ...(options.longHandler === false ? {} : { onLongSelect }),
    });
  }
  fm.flush();
  const moves: number[] = [];
  fm.focused.subscribe(() => moves.push(Date.now()));
  let pending: (() => void)[] = [];
  let frameCount = 0;
  const frame = () => {
    const run = pending;
    pending = [];
    if (run.length) frameCount++;
    for (const cb of run) cb();
  };
  const input = createInputController(fm, {
    mapKey,
    requestFrame: (cb) => pending.push(cb),
    onUnhandledBack: options.onUnhandledBack,
  });
  const run = (ms: number, frameEvery = 16) => {
    for (let t = 0; t < ms; t += frameEvery) {
      vi.advanceTimersByTime(frameEvery);
      frame();
    }
  };
  harness = {
    fm,
    input,
    pos: () => Number(fm.focused.get()?.id),
    moves,
    frame,
    frames: () => frameCount,
    run,
    onSelect,
    onLongSelect,
  };
  return harness;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  harness?.input.dispose();
  harness = undefined;
  vi.useRealTimers();
});

describe('D-pad and key repeat', () => {
  it('moves immediately on keydown and switches to keys mode', () => {
    const h = setup();
    h.fm.setInputMode('pointer');
    const e = key('keydown', 'ArrowRight');
    expect(h.pos()).toBe(1);
    expect(e.defaultPrevented).toBe(true);
    expect(h.fm.inputMode.get()).toBe('keys');
    key('keyup', 'ArrowRight');
    h.run(1000);
    expect(h.pos()).toBe(1);
  });

  it('ignores the OS auto-repeat', () => {
    const h = setup();
    key('keydown', 'ArrowRight');
    for (let i = 0; i < 10; i++) {
      const e = key('keydown', 'ArrowRight', { repeat: true });
      expect(e.defaultPrevented).toBe(true);
      h.frame();
    }
    expect(h.pos()).toBe(1);
  });

  it('repeats after the initial delay, accelerates and respects the minimum interval', () => {
    const h = setup();
    key('keydown', 'ArrowRight');
    h.run(384); // < 400 ms
    expect(h.pos()).toBe(1);
    h.run(3000);
    key('keyup', 'ArrowRight');
    const gaps = h.moves.slice(1).map((t, i) => t - (h.moves[i] ?? 0));
    expect(gaps[0]).toBeGreaterThanOrEqual(400);
    // Accelerating: each gap is at most the previous one (plus frame jitter).
    for (let i = 2; i < gaps.length; i++) {
      expect(gaps[i]).toBeLessThanOrEqual((gaps[i - 1] ?? 0) + 16);
    }
    expect(gaps[1]).toBeGreaterThan(gaps[gaps.length - 1] ?? 0);
    // Never faster than the minimum interval.
    for (const gap of gaps.slice(1)) expect(gap).toBeGreaterThanOrEqual(50);
    const count = h.pos();
    expect(count).toBeGreaterThan(30);
    h.run(1000);
    expect(h.pos()).toBe(count); // stopped on keyup
  });

  it('accepts custom repeat parameters', () => {
    vi.useFakeTimers();
    const fm = createFocusManager({ schedule: () => undefined });
    const row = fm.createContainer(null, { orientation: 'horizontal' });
    for (let i = 0; i < 100; i++) fm.createLeaf(row, { id: String(i) });
    fm.flush();
    const frames: (() => void)[] = [];
    const input = createInputController(fm, {
      mapKey,
      requestFrame: (cb) => frames.push(cb),
      repeat: { initialDelay: 100, interval: 100, acceleration: 1, minInterval: 100 },
    });
    key('keydown', 'ArrowRight');
    for (let t = 0; t < 1000; t += 10) {
      vi.advanceTimersByTime(10);
      frames.splice(0).forEach((cb) => {
        cb();
      });
    }
    key('keyup', 'ArrowRight');
    input.dispose();
    // 1 initial + repeats at ~100, 200, …, 1000 (each delayed by ≤ 1 frame)
    expect(Number(fm.focused.get()?.id)).toBeGreaterThanOrEqual(9);
    expect(Number(fm.focused.get()?.id)).toBeLessThanOrEqual(11);
  });

  it('never moves more often than frames are rendered', () => {
    const h = setup();
    key('keydown', 'ArrowRight');
    // A struggling TV: one frame every 200 ms.
    h.run(3000, 200);
    key('keyup', 'ArrowRight');
    // initial move + at most one per rendered frame
    expect(h.pos()).toBeLessThanOrEqual(1 + h.frames());
    expect(h.pos()).toBeGreaterThan(5);
  });

  it('queues at most two discrete presses while a frame is pending', () => {
    const h = setup();
    for (let i = 0; i < 6; i++) {
      key('keydown', 'ArrowRight');
      key('keyup', 'ArrowRight');
    }
    expect(h.pos()).toBe(1);
    h.frame();
    h.frame();
    h.frame();
    h.frame();
    expect(h.pos()).toBe(3);
  });

  it('the last pressed direction wins; releasing the other key does not stop it', () => {
    const h = setup();
    h.fm.focus('100');
    key('keydown', 'ArrowRight');
    h.frame();
    key('keydown', 'ArrowLeft');
    expect(h.pos()).toBe(100);
    key('keyup', 'ArrowRight');
    h.run(1000);
    expect(h.pos()).toBeLessThan(95);
  });

  it('window blur cancels a held key', () => {
    const h = setup();
    key('keydown', 'ArrowRight');
    window.dispatchEvent(new Event('blur'));
    h.run(2000);
    expect(h.pos()).toBe(1);
  });
});

describe('select and long select', () => {
  it('selects on release of a short press', () => {
    const h = setup();
    key('keydown', 'Enter');
    h.run(100);
    expect(h.onSelect).not.toHaveBeenCalled();
    const up = key('keyup', 'Enter');
    expect(up.defaultPrevented).toBe(true);
    expect(h.onSelect).toHaveBeenCalledTimes(1);
    expect(h.onLongSelect).not.toHaveBeenCalled();
  });

  it('long press fires onLongSelect at the threshold and suppresses onSelect', () => {
    const h = setup();
    key('keydown', 'Enter');
    h.run(480);
    expect(h.onLongSelect).not.toHaveBeenCalled();
    h.run(32);
    expect(h.onLongSelect).toHaveBeenCalledTimes(1);
    key('keydown', 'Enter', { repeat: true });
    h.run(1000);
    key('keyup', 'Enter');
    expect(h.onLongSelect).toHaveBeenCalledTimes(1);
    expect(h.onSelect).not.toHaveBeenCalled();
  });

  it('long press without a long handler selects on release', () => {
    const h = setup({ longHandler: false });
    key('keydown', 'Enter');
    h.run(1000);
    key('keyup', 'Enter');
    expect(h.onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('back, media and unmapped keys', () => {
  it('prevents default only for handled keys', () => {
    const h = setup();
    expect(key('keydown', 'a').defaultPrevented).toBe(false);
    // Back with no handler anywhere: left alone.
    expect(key('keydown', 'Escape').defaultPrevented).toBe(false);
    key('keyup', 'Escape');
    // Media with no handler: left alone; with handler: prevented.
    expect(key('keydown', 'MediaPlayPause').defaultPrevented).toBe(false);
    key('keyup', 'MediaPlayPause');
    const handler = vi.fn(() => true);
    const off = h.fm.pushMediaHandler(handler);
    expect(key('keydown', 'MediaPlayPause').defaultPrevented).toBe(true);
    expect(handler).toHaveBeenCalledWith('playPause');
    // OS repeat of a media key is swallowed, not dispatched again.
    key('keydown', 'MediaPlayPause', { repeat: true });
    expect(handler).toHaveBeenCalledTimes(1);
    off();
  });

  it('dispatches back once per press and falls back to onUnhandledBack', () => {
    const unhandled = vi.fn(() => true);
    const h = setup({ onUnhandledBack: unhandled });
    const e = key('keydown', 'Escape');
    key('keydown', 'Escape'); // OS repeat without the flag
    key('keyup', 'Escape');
    expect(unhandled).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    expect(h.fm.back()).toBe(false);
  });

  it('stops listening after dispose', () => {
    const h = setup();
    h.input.dispose();
    key('keydown', 'ArrowRight');
    expect(h.pos()).toBe(0);
  });
});
