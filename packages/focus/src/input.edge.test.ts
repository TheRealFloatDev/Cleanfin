// Lost keyups, Magic Remote double events, preventDefault policy, modal wheel.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindElement } from './dom';
import { createInputController, type InputController, type InputControllerOptions } from './input';
import { createFocusManager } from './manager';
import { createPointerController, type PointerController } from './pointer';
import type { InputAction } from './types';

const KEYS: Record<string, InputAction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'select',
  Escape: 'back',
  MediaPlayPause: 'playPause',
};
const mapKey = (e: KeyboardEvent): InputAction | null => KEYS[e.key] ?? null;

function key(type: 'keydown' | 'keyup', k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });
  document.dispatchEvent(event);
  return event;
}

function click(target: Element): MouseEvent {
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    clientX: 5,
    clientY: 5,
  });
  target.dispatchEvent(event);
  return event;
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

let input: InputController | undefined;
let pointer: PointerController | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  input?.dispose();
  pointer?.dispose();
  input = undefined;
  pointer = undefined;
  setHidden(false);
  vi.useRealTimers();
  document.body.innerHTML = '';
});

function setup(
  options: Partial<InputControllerOptions> & { longHandler?: boolean; withPointer?: boolean } = {},
) {
  const fm = createFocusManager({ schedule: () => undefined });
  const row = fm.createContainer(null, { orientation: 'horizontal' });
  const onSelect = vi.fn();
  const onLongSelect = vi.fn();
  const back = vi.fn(() => true);
  const media = vi.fn(() => true);
  const elements: HTMLElement[] = [];
  for (let i = 0; i < 300; i++) {
    const node = fm.createLeaf(row, {
      id: String(i),
      onSelect,
      onBack: back,
      ...(options.longHandler ? { onLongSelect } : {}),
    });
    const el = document.createElement('div');
    document.body.appendChild(el);
    bindElement(node, el);
    elements.push(el);
  }
  fm.pushMediaHandler(media);
  fm.flush();
  const frames: (() => void)[] = [];
  input = createInputController(fm, {
    mapKey,
    requestFrame: (cb) => frames.push(cb),
    ...options,
  });
  if (options.withPointer !== false) pointer = createPointerController(fm);
  /** Advance fake time in 16 ms frames. */
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 16) {
      vi.advanceTimersByTime(16);
      for (const cb of frames.splice(0)) cb();
    }
  };
  const pos = () => Number(fm.focused.get()?.id);
  return { fm, onSelect, onLongSelect, back, media, elements, run, pos };
}

describe('Magic Remote: OK with a visible pointer (keydown → click → keyup)', () => {
  it('selects once', () => {
    const { onSelect, elements } = setup();
    key('keydown', 'Enter');
    const event = click(elements[0] as Element);
    key('keyup', 'Enter');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('a click while OK is held does not add a select to the long press', () => {
    const { onSelect, onLongSelect, elements, run } = setup({ longHandler: true });
    key('keydown', 'Enter');
    click(elements[0] as Element);
    run(600);
    key('keyup', 'Enter');
    expect(onLongSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('a click right after the keyup belongs to the key press; a later click selects', () => {
    const { onSelect, elements } = setup();
    key('keydown', 'Enter');
    key('keyup', 'Enter');
    click(elements[0] as Element);
    expect(onSelect).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    click(elements[0] as Element);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });
});

describe('lost keyup', () => {
  it('direction: stops once the OS repeats stop arriving', () => {
    const { pos, run } = setup();
    key('keydown', 'ArrowRight');
    for (let t = 0; t < 1000; t += 48) {
      run(48);
      key('keydown', 'ArrowRight', { repeat: true });
    }
    const atLoss = pos(); // keyup lost here
    expect(atLoss).toBeGreaterThan(5);
    run(3000);
    expect(pos() - atLoss).toBeLessThanOrEqual(6);
  });

  it('direction: keeps repeating without OS repeats, up to maxHold', () => {
    const { pos, run } = setup({ watchdog: { maxHold: 2000 } });
    key('keydown', 'ArrowRight');
    run(1900);
    const before = pos();
    expect(before).toBeGreaterThan(15); // holding works on remotes without OS repeat
    run(3000);
    expect(pos() - before).toBeLessThanOrEqual(3);
  });

  it('direction: the app going to the background cancels the repeat', () => {
    const { pos, run } = setup();
    key('keydown', 'ArrowRight');
    setHidden(true);
    run(2000);
    expect(pos()).toBe(1);
  });

  it('OK: no long select fires while the app is in the background', () => {
    const { onSelect, onLongSelect, run } = setup({ longHandler: true });
    key('keydown', 'Enter');
    setHidden(true);
    run(1000);
    setHidden(false);
    expect(onLongSelect).not.toHaveBeenCalled();
    key('keydown', 'Enter');
    key('keyup', 'Enter');
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('OK: a press after a lost keyup is a new press', () => {
    const { onSelect, run } = setup();
    key('keydown', 'Enter'); // keyup lost
    run(1500);
    key('keydown', 'Enter');
    key('keyup', 'Enter');
    key('keydown', 'Enter');
    key('keyup', 'Enter');
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('back: dead only until the stale timeout (platform without repeat flag)', () => {
    const { back, run } = setup();
    key('keydown', 'Escape'); // keyup lost
    run(32);
    key('keydown', 'Escape'); // looks like an OS repeat
    expect(back).toHaveBeenCalledTimes(1);
    run(1500);
    key('keydown', 'Escape');
    key('keyup', 'Escape');
    key('keydown', 'Escape');
    expect(back).toHaveBeenCalledTimes(3);
  });

  it('back/media: once the platform reports `repeat`, a non-repeat keydown is a new press', () => {
    const { back, media } = setup();
    key('keydown', 'Escape');
    key('keydown', 'Escape', { repeat: true });
    expect(back).toHaveBeenCalledTimes(1);
    key('keydown', 'Escape'); // keyup was lost
    expect(back).toHaveBeenCalledTimes(2);
    key('keydown', 'MediaPlayPause');
    key('keydown', 'MediaPlayPause');
    expect(media).toHaveBeenCalledTimes(2);
  });

  it('window blur resets everything', () => {
    const { back, onSelect } = setup();
    key('keydown', 'Escape');
    key('keydown', 'Enter');
    window.dispatchEvent(new Event('blur'));
    key('keyup', 'Enter');
    expect(onSelect).not.toHaveBeenCalled();
    key('keydown', 'Escape');
    expect(back).toHaveBeenCalledTimes(2);
  });
});

describe('preventDefault policy', () => {
  it('always prevents D-pad and OK, even when nothing happens', () => {
    const fm = createFocusManager({ schedule: () => undefined });
    fm.createLeaf(null, { id: 'only' });
    fm.flush();
    input = createInputController(fm, { mapKey, requestFrame: () => undefined });
    expect(key('keydown', 'ArrowLeft').defaultPrevented).toBe(true); // cannot move
    expect(key('keyup', 'ArrowLeft').defaultPrevented).toBe(true);
    expect(key('keydown', 'Enter').defaultPrevented).toBe(true); // no onSelect anywhere
    expect(key('keyup', 'Enter').defaultPrevented).toBe(true);
  });

  it('prevents back and media (incl. repeats and keyup) only when handled', () => {
    const fm = createFocusManager({ schedule: () => undefined });
    fm.createLeaf(null, { id: 'only' });
    fm.flush();
    input = createInputController(fm, { mapKey, requestFrame: () => undefined });
    expect(key('keydown', 'Escape').defaultPrevented).toBe(false);
    expect(key('keydown', 'Escape', { repeat: true }).defaultPrevented).toBe(false);
    expect(key('keyup', 'Escape').defaultPrevented).toBe(false);
    const off = fm.pushMediaHandler(() => true);
    expect(key('keydown', 'MediaPlayPause').defaultPrevented).toBe(true);
    expect(key('keydown', 'MediaPlayPause', { repeat: true }).defaultPrevented).toBe(true);
    expect(key('keyup', 'MediaPlayPause').defaultPrevented).toBe(true);
    off();
  });

  it('a click is only prevented when a select handler ran', () => {
    const fm = createFocusManager({ schedule: () => undefined });
    const node = fm.createLeaf(null, { id: 'plain' });
    const el = document.createElement('a');
    document.body.appendChild(el);
    bindElement(node, el);
    fm.flush();
    pointer = createPointerController(fm);
    expect(click(el).defaultPrevented).toBe(false);
    expect(fm.focused.get()?.id).toBe('plain');
  });
});

describe('wheel and modals', () => {
  function bound(node: Parameters<typeof bindElement>[0]): HTMLElement {
    const el = document.createElement('div');
    document.body.appendChild(el);
    bindElement(node, el);
    return el;
  }

  it('wheel inside a modal does not bubble past it', () => {
    const fm = createFocusManager({ schedule: () => undefined });
    const listWheel = vi.fn(() => true);
    const screen = fm.createScope(null, { trap: false });
    const list = fm.createContainer(screen, { orientation: 'vertical', onWheel: listWheel });
    fm.createLeaf(list, { id: 'card' });
    fm.flush();
    const modal = fm.createScope(list); // explicitly registered inside the list
    const el = bound(fm.createLeaf(modal, { id: 'm0' }));
    fm.flush();
    pointer = createPointerController(fm);
    const event = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    expect(listWheel).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('wheel over content behind an open modal is dropped', () => {
    const fm = createFocusManager({ schedule: () => undefined });
    const rowWheel = vi.fn(() => true);
    const row = fm.createContainer(null, { orientation: 'horizontal', onWheel: rowWheel });
    const el = bound(fm.createLeaf(row, { id: 'card' }));
    fm.flush();
    const modal = fm.createScope(null);
    fm.createLeaf(modal, { id: 'm0' });
    fm.flush();
    pointer = createPointerController(fm);
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
    expect(rowWheel).not.toHaveBeenCalled();
  });
});
