// `onNavigate`: what a D-pad / OK / Back command did (feedback such as UI sounds).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindElement } from './dom';
import { createInputController, type InputController } from './input';
import {
  BACK_SWALLOWED,
  createFocusManager,
  type FocusContainer,
  type FocusManager,
  type FocusNodeOptions,
} from './manager';
import { createPointerController, type PointerController } from './pointer';
import type { InputAction, NavigateEvent } from './types';

function setup() {
  const events: NavigateEvent[] = [];
  const fm = createFocusManager({
    schedule: () => undefined,
    onNavigate: (event) => events.push(event),
  });
  return { fm, events, types: () => events.map((e) => e.type) };
}

function row(
  fm: FocusManager,
  parent: FocusContainer | null,
  prefix: string,
  n: number,
  leafOptions: FocusNodeOptions = {},
) {
  const c = fm.createContainer(parent, { orientation: 'horizontal', id: prefix });
  for (let i = 0; i < n; i++) fm.createLeaf(c, { id: `${prefix}${i}`, ...leafOptions });
  return c;
}

const focusedId = (fm: FocusManager) => fm.focused.get()?.id;

describe('onNavigate: moves', () => {
  it('reports moves and edges with direction, input mode and repeat', () => {
    const { fm, events } = setup();
    row(fm, null, 'a', 2);
    fm.flush();
    fm.move('right');
    fm.move('right', { repeat: true });
    expect(focusedId(fm)).toBe('a1');
    expect(events).toEqual([
      { type: 'move', inputMode: 'keys', repeat: false, direction: 'right' },
      { type: 'blocked', inputMode: 'keys', repeat: true, direction: 'right' },
    ]);
  });

  it('an explicit null neighbour and a trap are edges too', () => {
    const { fm, types } = setup();
    const trap = fm.createContainer(null, { orientation: 'vertical', trap: true });
    fm.createLeaf(trap, { id: 'x', neighbors: { left: null } });
    fm.createLeaf(trap, { id: 'y' });
    fm.flush();
    fm.move('left'); // null override
    fm.move('up'); // first item of a trapping column
    fm.move('down');
    expect(types()).toEqual(['blocked', 'blocked', 'move']);
  });

  it('a requested reveal in a virtualized list counts as a move', () => {
    const { fm, types } = setup();
    const list = fm.createContainer(null, {
      orientation: 'horizontal',
      count: 100,
      onRevealIndex: () => undefined,
    });
    fm.createLeaf(list, { id: 'v0', index: 0 });
    fm.flush();
    expect(fm.move('right')).toBe(true);
    expect(focusedId(fm)).toBe('v0'); // focus follows once index 1 mounts
    expect(types()).toEqual(['move']);
  });

  it('nothing focused or a modal waiting for content: no event at all', () => {
    const { fm, events } = setup();
    expect(fm.move('down')).toBe(false); // empty tree
    fm.createLeaf(null, { id: 'base' });
    fm.flush();
    fm.createScope(null); // modal without content yet
    fm.flush();
    expect(fm.move('down')).toBe(false);
    expect(events).toEqual([]);
  });

  it('a consuming onDirection is silent unless it moved focus itself', () => {
    const { fm, types } = setup();
    let jump = false;
    const c = fm.createContainer(null, {
      orientation: 'horizontal',
      onDirection: (dir) => {
        if (dir === 'down') return true; // e.g. scrubbing / scrolling in place
        if (dir === 'up' && jump) return fm.focus('b');
        return false;
      },
    });
    fm.createLeaf(c, { id: 'a' });
    fm.createLeaf(null, { id: 'b' });
    fm.flush();
    expect(fm.move('down')).toBe(true);
    expect(types()).toEqual([]);
    jump = true;
    expect(fm.move('up')).toBe(true);
    expect(focusedId(fm)).toBe('b');
    expect(types()).toEqual(['move']);
  });

  it('a throwing listener does not break navigation', () => {
    const fm = createFocusManager({
      schedule: () => undefined,
      onNavigate: () => {
        throw new Error('boom');
      },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    row(fm, null, 'a', 2);
    fm.flush();
    expect(fm.move('right')).toBe(true);
    expect(focusedId(fm)).toBe('a1');
    warn.mockRestore();
  });
});

describe('onNavigate: select and back', () => {
  it('select only when a handler ran', () => {
    const { fm, types } = setup();
    let allowed = false;
    const c = fm.createContainer(null, { orientation: 'horizontal', canSelect: () => allowed });
    fm.createLeaf(c, { id: 'a', onSelect: () => undefined });
    fm.createLeaf(c, { id: 'b' }); // no handler anywhere
    fm.flush();
    expect(fm.select()).toBe(true); // swallowed by the guard
    expect(types()).toEqual([]);
    allowed = true;
    fm.select();
    expect(types()).toEqual(['select']);
    fm.move('right');
    expect(fm.select()).toBe(false);
    expect(fm.longSelect()).toBe(false);
    expect(types()).toEqual(['select', 'move']);
  });

  it('long select reports one select', () => {
    const { fm, types } = setup();
    fm.createLeaf(null, { id: 'a', onLongSelect: () => undefined });
    fm.flush();
    expect(fm.longSelect()).toBe(true);
    expect(types()).toEqual(['select']);
  });

  it('back when a node or the fallback handled it, not when it was swallowed', () => {
    const { fm, types } = setup();
    let nodeHandles = true;
    fm.createLeaf(null, { id: 'a', onBack: () => nodeHandles });
    fm.flush();
    expect(fm.back()).toBe(true);
    expect(types()).toEqual(['back']);
    nodeHandles = false;
    expect(fm.back()).toBe(false);
    expect(fm.back(() => false)).toBe(false);
    expect(fm.back(() => BACK_SWALLOWED)).toBe(true);
    expect(types()).toEqual(['back']);
    expect(fm.back(() => true)).toBe(true);
    expect(types()).toEqual(['back', 'back']);
  });
});

// ---- through the input and pointer controllers ----------------------------

const KEYS: Record<string, InputAction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'select',
  Escape: 'back',
};

function key(type: 'keydown' | 'keyup', k: string): KeyboardEvent {
  const event = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true });
  document.dispatchEvent(event);
  return event;
}

let input: InputController | undefined;
let pointer: PointerController | undefined;

afterEach(() => {
  input?.dispose();
  input = undefined;
  pointer?.dispose();
  pointer = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('onNavigate through the input controller', () => {
  function keys(onUnhandledBack?: () => unknown) {
    const s = setup();
    let frames: (() => void)[] = [];
    input = createInputController(s.fm, {
      mapKey: (e) => KEYS[e.key] ?? null,
      requestFrame: (cb) => frames.push(cb),
      onUnhandledBack,
    });
    const run = (ms: number) => {
      for (let t = 0; t < ms; t += 16) {
        vi.advanceTimersByTime(16);
        const due = frames;
        frames = [];
        for (const cb of due) cb();
      }
    };
    return { ...s, run };
  }

  it('marks the moves of a held key as repeats', () => {
    vi.useFakeTimers();
    const { fm, events, run } = keys();
    row(fm, null, 'a', 50);
    fm.flush();
    key('keydown', 'ArrowRight');
    run(1000);
    key('keyup', 'ArrowRight');
    expect(events[0]).toMatchObject({ type: 'move', repeat: false });
    expect(events.length).toBeGreaterThan(3);
    expect(events.slice(1).every((e) => e.type === 'move' && e.repeat)).toBe(true);
  });

  it('long OK reports one select, not a second one on keyup', () => {
    vi.useFakeTimers();
    const { fm, types } = keys();
    fm.createLeaf(null, { onSelect: () => undefined, onLongSelect: () => undefined });
    fm.flush();
    key('keydown', 'Enter');
    vi.advanceTimersByTime(600);
    key('keyup', 'Enter');
    expect(types()).toEqual(['select']);
    key('keydown', 'Enter');
    key('keyup', 'Enter');
    expect(types()).toEqual(['select', 'select']);
  });

  it("Back handled by the app's fallback counts; a swallowed Back does not", () => {
    let result: unknown = true;
    const { fm, types } = keys(() => result);
    fm.createLeaf(null, { id: 'a' });
    fm.flush();
    expect(key('keydown', 'Escape').defaultPrevented).toBe(true);
    key('keyup', 'Escape');
    expect(types()).toEqual(['back']);
    result = BACK_SWALLOWED;
    expect(key('keydown', 'Escape').defaultPrevented).toBe(true); // still consumed
    key('keyup', 'Escape');
    result = false;
    expect(key('keydown', 'Escape').defaultPrevented).toBe(false);
    key('keyup', 'Escape');
    expect(types()).toEqual(['back']);
  });
});

describe('onNavigate and the pointer', () => {
  it('hover reports nothing; a click reports its select in pointer mode', () => {
    const { fm, events } = setup();
    const rowEl = document.createElement('div');
    document.body.appendChild(rowEl);
    const c = row(fm, null, 'p', 0);
    bindElement(c, rowEl);
    const items = [0, 1].map((i) => {
      const e = document.createElement('div');
      rowEl.appendChild(e);
      bindElement(fm.createLeaf(c, { id: `p${String(i)}`, onSelect: () => undefined }), e);
      return e;
    });
    fm.flush();
    pointer = createPointerController(fm);
    const mouse = (target: Element, type: string, x: number) =>
      target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: 5, bubbles: true }));
    mouse(items[1] as Element, 'mousemove', 150);
    expect(focusedId(fm)).toBe('p1');
    expect(events).toEqual([]);
    mouse(items[0] as Element, 'click', 50);
    expect(events).toEqual([{ type: 'select', inputMode: 'pointer', repeat: false }]);
  });
});
