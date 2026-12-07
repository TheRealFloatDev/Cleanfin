// Edge cases: focus repair, modal boundaries, recycling, reasons, bookkeeping.
import { describe, expect, it, vi } from 'vitest';
import {
  createFocusManager,
  type FocusContainer,
  type FocusContainerOptions,
  type FocusManager,
  type FocusNodeOptions,
} from './manager';
import type { Rect } from './types';

function rect(left: number, top: number, width = 100, height = 100): Rect {
  return { left, top, right: left + width, bottom: top + height };
}

function setup(): FocusManager {
  return createFocusManager({ schedule: () => undefined });
}

function leaf(
  fm: FocusManager,
  parent: FocusContainer | null,
  id: string,
  r?: Rect,
  extra: FocusNodeOptions = {},
) {
  return fm.createLeaf(parent, { id, ...(r ? { getRect: () => r } : {}), ...extra });
}

function row(
  fm: FocusManager,
  parent: FocusContainer | null,
  prefix: string,
  n: number,
  top: number,
) {
  const c = fm.createContainer(parent, { orientation: 'horizontal', id: prefix });
  for (let i = 0; i < n; i++) leaf(fm, c, `${prefix}${i}`, rect(i * 110, top));
  return c;
}

const focusedId = (fm: FocusManager) => fm.focused.get()?.id;

describe('focus repair', () => {
  it('never keeps focus on a removed node when a virtual row loses all mounted children', () => {
    const fm = setup();
    row(fm, null, 't', 2, -200);
    const onSelect = vi.fn();
    const reveal = vi.fn<(index: number) => void>();
    const v = fm.createContainer(null, {
      orientation: 'horizontal',
      count: 10,
      onRevealIndex: reveal,
    });
    const nodes = [0, 1, 2, 3, 4].map((i) =>
      leaf(fm, v, `v${i}`, undefined, { index: i, onSelect }),
    );
    fm.flush();
    fm.focusIndex(v, 2);
    // items() → [] while refetching; count unchanged.
    for (const n of nodes) n.remove();
    fm.flush();
    expect(fm.focused.get()?.alive).toBe(true);
    expect(focusedId(fm)).toBe('t0');
    expect(reveal).toHaveBeenLastCalledWith(2);
    fm.select();
    expect(onSelect).not.toHaveBeenCalled();
    // The items arrive: focus returns to the index it was lost at.
    for (let i = 0; i < 5; i++) leaf(fm, v, `w${i}`, undefined, { index: i });
    expect(focusedId(fm)).toBe('w2');
  });

  it('does not pull focus back to a re-mounted index after the user navigated', () => {
    const fm = setup();
    row(fm, null, 't', 2, -200);
    const v = fm.createContainer(null, { orientation: 'horizontal', count: 10 });
    const nodes = [0, 1, 2].map((i) => leaf(fm, v, `v${i}`, undefined, { index: i }));
    fm.flush();
    fm.focusIndex(v, 1);
    for (const n of nodes) n.remove();
    fm.flush();
    expect(focusedId(fm)).toBe('t0');
    fm.move('right');
    expect(focusedId(fm)).toBe('t1');
    leaf(fm, v, 'w1', undefined, { index: 1 });
    fm.flush();
    expect(focusedId(fm)).toBe('t1');
  });

  it('keeps a pending scope entry across a repair (screen swap with async content)', () => {
    const fm = setup();
    row(fm, null, 'nav', 3, -200); // app-level top bar outside the screens
    const s1 = fm.createScope(null, { trap: false });
    row(fm, s1, 'a', 3, 0);
    fm.flush();
    fm.focus('a1');
    const s2 = fm.createScope(null, { trap: false });
    s1.remove();
    fm.flush();
    expect(focusedId(fm)?.startsWith('nav')).toBe(true); // meanwhile: never lost
    row(fm, s2, 'b', 3, 0); // content arrives
    fm.flush();
    expect(focusedId(fm)).toBe('b0');
  });

  it('user navigation cancels a pending scope entry', () => {
    const fm = setup();
    row(fm, null, 'nav', 3, -200);
    const s1 = fm.createScope(null, { trap: false });
    row(fm, s1, 'a', 3, 0);
    fm.flush();
    fm.focus('a1');
    const s2 = fm.createScope(null, { trap: false });
    s1.remove();
    fm.flush();
    fm.move('right');
    expect(focusedId(fm)).toBe('nav1');
    row(fm, s2, 'b', 3, 0);
    fm.flush();
    expect(focusedId(fm)).toBe('nav1');
  });

  it('closing sibling modals out of order still restores the original focus', () => {
    const fm = setup();
    const screen = fm.createScope(null, { trap: false });
    row(fm, screen, 'r', 3, 0);
    fm.flush();
    fm.focus('r2');
    const a = fm.createScope(screen);
    leaf(fm, a, 'a0');
    fm.flush();
    const b = fm.createScope(screen);
    leaf(fm, b, 'b0');
    fm.flush();
    expect(focusedId(fm)).toBe('b0');
    a.remove();
    fm.flush();
    expect(focusedId(fm)).toBe('b0');
    b.remove();
    fm.flush();
    expect(focusedId(fm)).toBe('r2');
  });

  it('deactivate + reactivate in the same tick, then close, returns to the original leaf', () => {
    const fm = setup();
    row(fm, null, 'r', 3, 0);
    fm.flush();
    fm.focus('r2');
    const a = fm.createScope(null);
    leaf(fm, a, 'a0');
    fm.flush();
    a.setActive(false);
    a.setActive(true);
    fm.flush();
    expect(focusedId(fm)).toBe('a0');
    a.setActive(false);
    fm.flush();
    expect(focusedId(fm)).toBe('r2');
  });

  it('a modal inside a deactivated screen stops trapping', () => {
    const fm = setup();
    const s1 = fm.createScope(null, { trap: false });
    leaf(fm, s1, 'card');
    fm.flush();
    const sheet = fm.createScope(s1);
    leaf(fm, sheet, 'menu');
    fm.flush();
    expect(focusedId(fm)).toBe('menu');
    s1.setActive(false);
    const s2 = fm.createScope(null, { trap: false });
    leaf(fm, s2, 'detail');
    fm.flush();
    expect(focusedId(fm)).toBe('detail');
    s2.remove();
    s1.setActive(true);
    fm.flush();
    expect(focusedId(fm)).toBe('menu');
  });

  it('does not retain removed leaves in scope memories', () => {
    const fm = setup();
    const screen = fm.createScope(null, { trap: false });
    const r = fm.createContainer(screen, { orientation: 'horizontal' });
    leaf(fm, r, 'a');
    leaf(fm, r, 'b');
    fm.flush();
    fm.focus('b');
    screen.setActive(false);
    fm.flush();
    fm.getById('b')?.remove();
    screen.setActive(true);
    fm.flush();
    expect(focusedId(fm)).toBe('a');
  });
});

describe('modal boundary', () => {
  function screenWithModal(screenOptions: FocusContainerOptions) {
    const fm = setup();
    const screen = fm.createScope(null, { trap: false, ...screenOptions });
    row(fm, screen, 'p', 3, 0);
    fm.flush();
    const modal = fm.createScope(screen); // trapping by default
    row(fm, modal, 'm', 3, 200);
    fm.flush();
    return { fm, modal };
  }

  it('onDirection does not bubble past the modal', () => {
    const outer = vi.fn(() => true); // e.g. the player screen: left/right = seek
    const { fm } = screenWithModal({ onDirection: outer });
    expect(focusedId(fm)).toBe('m0');
    fm.move('right');
    expect(outer).not.toHaveBeenCalled();
    expect(focusedId(fm)).toBe('m1');
  });

  it('back does not bubble past the modal', () => {
    const screenBack = vi.fn(() => true);
    const { fm } = screenWithModal({ onBack: screenBack });
    expect(fm.back()).toBe(false);
    expect(screenBack).not.toHaveBeenCalled();
  });

  it('back reaches the modal while it waits for its content; nothing else does', () => {
    const fm = setup();
    const onSelect = vi.fn();
    leaf(fm, null, 'base', undefined, { onBack: () => true, onSelect });
    leaf(fm, null, 'other');
    fm.flush();
    const modalBack = vi.fn(() => true);
    fm.createScope(null, { onBack: modalBack });
    fm.flush();
    expect(focusedId(fm)).toBe('base');
    expect(fm.back()).toBe(true);
    expect(modalBack).toHaveBeenCalledTimes(1);
    expect(fm.move('down')).toBe(false);
    expect(fm.select()).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('wheel bubbles up to the modal only and ignores targets behind it', () => {
    const listWheel = vi.fn(() => true);
    const { fm, modal } = screenWithModal({ onWheel: listWheel });
    const modalWheel = vi.fn(() => false);
    modal.options.onWheel = modalWheel;
    const input = { deltaX: 0, deltaY: 100, deltaMode: 0 };
    expect(fm.wheel(fm.getById('m1') ?? null, input)).toBe(false);
    expect(modalWheel).toHaveBeenCalledTimes(1);
    expect(fm.wheel(fm.getById('p1') ?? null, input)).toBe(false);
    expect(modalWheel).toHaveBeenCalledTimes(1);
    expect(fm.wheel(null, input)).toBe(false); // focused leaf inside the modal
    expect(modalWheel).toHaveBeenCalledTimes(2);
    expect(listWheel).not.toHaveBeenCalled();
  });
});

describe('select bubbling', () => {
  it('a group handles onSelect/onLongSelect for children without their own', () => {
    const fm = setup();
    const onSelect = vi.fn();
    const onLongSelect = vi.fn();
    const own = vi.fn();
    const r = fm.createContainer(null, { orientation: 'horizontal', onSelect, onLongSelect });
    leaf(fm, r, 'a', undefined, { index: 0 });
    leaf(fm, r, 'b', undefined, { index: 1, onSelect: own });
    fm.flush();
    expect(fm.select()).toBe(true);
    expect(onSelect).toHaveBeenCalledWith(fm.getById('a'));
    expect(fm.longSelect()).toBe(true);
    expect(onLongSelect).toHaveBeenCalledWith(fm.getById('a'));
    fm.move('right');
    fm.select();
    expect(own).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('does not bubble past the modal', () => {
    const fm = setup();
    const outer = vi.fn();
    const screen = fm.createScope(null, { trap: false, onSelect: outer });
    leaf(fm, screen, 'x');
    fm.flush();
    const modal = fm.createScope(screen);
    leaf(fm, modal, 'm');
    fm.flush();
    expect(fm.select()).toBe(false);
    expect(fm.longSelect()).toBe(false);
    expect(outer).not.toHaveBeenCalled();
  });
});

describe('focus reasons', () => {
  it('passes the reason to onFocus and onChildFocus', () => {
    const fm = setup();
    const calls: string[] = [];
    const r = fm.createContainer(null, {
      orientation: 'horizontal',
      onFocus: (reason) => calls.push(`row:${reason}`),
      onChildFocus: (i, _child, reason) => calls.push(`child${i}:${reason}`),
    });
    for (let i = 0; i < 4; i++) {
      leaf(fm, r, `c${i}`, undefined, { onFocus: (reason) => calls.push(`c${i}:${reason}`) });
    }
    fm.flush();
    expect(calls).toEqual(['c0:restore', 'row:restore', 'child0:restore']);
    calls.length = 0;
    fm.move('right');
    fm.focus('c3', 'pointer');
    fm.focus('c0');
    fm.getById('c0')?.remove();
    fm.flush();
    expect(calls).toEqual([
      'c1:navigation',
      'child1:navigation',
      'c3:pointer',
      'child3:pointer',
      'c0:programmatic',
      'child0:programmatic',
      'c1:restore',
      'child0:restore', // c1 slid into position 0
    ]);
  });

  it('reports navigation for reveals that complete later', () => {
    const fm = setup();
    const reasons: string[] = [];
    const r = fm.createContainer(null, {
      orientation: 'horizontal',
      count: 100,
      onChildFocus: (_i, _c, reason) => reasons.push(reason),
    });
    leaf(fm, r, 'v0', undefined, { index: 0 });
    fm.flush();
    reasons.length = 0;
    fm.move('right');
    leaf(fm, r, 'v1', undefined, { index: 1 });
    r.focusIndex(50);
    leaf(fm, r, 'v50', undefined, { index: 50 });
    expect(reasons).toEqual(['navigation', 'programmatic']);
  });

  it('never calls onChildFocus with a negative index', () => {
    const fm = setup();
    const onChildFocus = vi.fn();
    const v = fm.createContainer(null, { orientation: 'horizontal', count: 100, onChildFocus });
    for (let i = 0; i < 5; i++) leaf(fm, v, `v${i}`, undefined, { index: i });
    fm.flush();
    fm.focusIndex(v, 3);
    onChildFocus.mockClear();
    const sheet = fm.createScope(v); // explicitly declared in the row
    leaf(fm, sheet, 's0');
    fm.flush();
    expect(focusedId(fm)).toBe('s0');
    expect(onChildFocus).not.toHaveBeenCalled();
  });
});

describe('virtualized containers: recycling and entering', () => {
  it('focus belongs to the index, not to the recycled node', () => {
    const fm = setup();
    const childFocus = vi.fn();
    const r = fm.createContainer(null, {
      orientation: 'horizontal',
      count: 100,
      onChildFocus: childFocus,
    });
    const nodes = [0, 1, 2, 3].map((i) => leaf(fm, r, `n${i}`, undefined, { index: i }));
    fm.flush();
    fm.focusIndex(r, 2);
    childFocus.mockClear();
    // Wheel scroll: pool node n2 now renders index 52.
    nodes[2]?.update({ index: 52 });
    fm.flush();
    expect(fm.focused.get()?.index).not.toBe(52);
    expect(focusedId(fm)).toBe('n3'); // nearest mounted replacement
    // Index 2 mounts again (scrolled back): focus returns there.
    leaf(fm, r, 'again2', undefined, { index: 2 });
    expect(focusedId(fm)).toBe('again2');
    expect(childFocus).toHaveBeenLastCalledWith(2, fm.getById('again2'), 'restore');
  });

  it('a recycled node does not carry the row memory along', () => {
    const fm = setup();
    const reveal = vi.fn<(index: number) => void>();
    const r = fm.createContainer(null, {
      orientation: 'horizontal',
      count: 100,
      onRevealIndex: reveal,
    });
    const nodes = [0, 1, 2, 3].map((i) => leaf(fm, r, `n${i}`, undefined, { index: i }));
    leaf(fm, null, 'below');
    fm.flush();
    fm.focusIndex(r, 2);
    fm.move('down');
    expect(focusedId(fm)).toBe('below');
    nodes[2]?.update({ index: 52 });
    fm.move('up');
    expect(reveal).toHaveBeenLastCalledWith(2);
  });

  it('enters a virtual list from below at the last mounted item, not at count - 1', () => {
    const fm = setup();
    const reveal = vi.fn<(index: number) => void>();
    const list = fm.createContainer(null, {
      orientation: 'vertical',
      count: 5000,
      onRevealIndex: reveal,
      rememberLast: false,
    });
    for (let i = 0; i < 5; i++) leaf(fm, list, `l${i}`, undefined, { index: i });
    leaf(fm, null, 'bottom');
    fm.flush();
    fm.focus('bottom');
    fm.move('up');
    expect(reveal).not.toHaveBeenCalled();
    expect(focusedId(fm)).toBe('l4');
  });

  it('uses visibleRange when entering without memory', () => {
    const fm = setup();
    const reveal = vi.fn<(index: number) => void>();
    const list = fm.createContainer(null, {
      orientation: 'vertical',
      count: 5000,
      rememberLast: false,
      onRevealIndex: reveal,
      visibleRange: () => ({ first: 100, last: 108 }),
    });
    for (let i = 96; i < 112; i++) leaf(fm, list, `l${i}`, undefined, { index: i });
    leaf(fm, null, 'bottom');
    fm.flush();
    expect(focusedId(fm)).toBe('l100');
    fm.focus('bottom');
    fm.move('up');
    expect(focusedId(fm)).toBe('l108');
    expect(reveal).not.toHaveBeenCalled();
  });

  it('without anything mounted, enters at index 0', () => {
    const fm = setup();
    const reveal = vi.fn<(index: number) => void>();
    fm.createContainer(null, { orientation: 'vertical', count: 5000, onRevealIndex: reveal });
    leaf(fm, null, 'bottom');
    fm.flush();
    fm.focus('bottom');
    fm.move('up');
    expect(reveal).toHaveBeenCalledWith(0);
  });

  it('handlers of the visibly focused leaf apply during a pending reveal', () => {
    const fm = setup();
    const back = vi.fn(() => true);
    const onDirection = vi.fn((dir: string) => dir === 'up');
    const r = fm.createContainer(null, { orientation: 'horizontal', count: 100 });
    for (let i = 0; i < 10; i++) {
      leaf(fm, r, `v${i}`, undefined, {
        index: i,
        onBack: back,
        onDirection,
        neighbors: { down: 'target' },
      });
    }
    leaf(fm, null, 'target');
    fm.flush();
    fm.focus('v9');
    fm.move('right'); // pending 10
    expect(focusedId(fm)).toBe('v9');
    expect(fm.back()).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);
    expect(fm.move('up')).toBe(true);
    expect(onDirection).toHaveBeenLastCalledWith('up');
    fm.move('down');
    expect(focusedId(fm)).toBe('target');
  });
});

describe('geometry and bookkeeping', () => {
  it('ignores hidden (zero-size) rects in free containers', () => {
    const fm = setup();
    const free = fm.createContainer(null, { orientation: 'free' });
    leaf(fm, free, 'hidden', rect(0, 500, 0, 0));
    leaf(fm, free, 'x', rect(500, 500));
    leaf(fm, free, 'above', rect(500, 100));
    fm.flush();
    fm.focus('x');
    expect(fm.move('left')).toBe(false);
    expect(focusedId(fm)).toBe('x');
    fm.move('up');
    expect(focusedId(fm)).toBe('above');
  });

  it('clearing a sorted list does not re-sort it', () => {
    let calls = 0;
    const fm = createFocusManager({
      schedule: () => undefined,
      compareOrder: () => {
        calls++;
        return 0;
      },
    });
    const c = fm.createContainer(null, { orientation: 'horizontal' });
    const nodes = Array.from({ length: 1000 }, () => fm.createLeaf(c, {}));
    fm.flush();
    calls = 0;
    for (const n of nodes) n.remove();
    fm.flush();
    expect(calls).toBe(0);
  });

  it('removing children keeps order and positions of the others', () => {
    const fm = setup();
    const r = row(fm, null, 'a', 5, 0);
    fm.flush();
    fm.getById('a1')?.remove();
    fm.getById('a3')?.remove();
    expect(r.childAt(1)?.id).toBe('a2');
    expect(r.childAt(2)?.id).toBe('a4');
    fm.focus('a4');
    fm.move('left');
    expect(focusedId(fm)).toBe('a2');
  });

  it('duplicate ids: the latest wins, the previous one takes over on removal; dev warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fm = setup();
    const a = fm.createLeaf(null, { id: 'movie-1' });
    const b = fm.createLeaf(null, { id: 'movie-1' });
    await Promise.resolve();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('duplicate id "movie-1"'));
    expect(fm.getById('movie-1')).toBe(b);
    b.remove();
    expect(fm.getById('movie-1')).toBe(a);
    a.remove();
    expect(fm.getById('movie-1')).toBeUndefined();
    warn.mockRestore();
  });

  it('duplicate ids across screens resolve to the active screen, without a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fm = setup();
    // The leaving screen (old root) still holds "top-nav" while the new one mounts.
    const leaving = fm.createScope(null, { trap: false });
    const oldNav = fm.createLeaf(leaving, { id: 'top-nav' });
    fm.flush();
    leaving.setActive(false);
    const entering = fm.createScope(null, { trap: false });
    const newNav = fm.createLeaf(entering, { id: 'top-nav' });
    await Promise.resolve();
    expect(warn).not.toHaveBeenCalled();
    expect(fm.getById('top-nav')).toBe(newNav);
    expect(fm.focus('top-nav')).toBe(true);
    expect(fm.focused.get()).toBe(newNav);
    // Even if the stale holder registers last, lookups prefer the active one.
    const stale = fm.createLeaf(leaving, { id: 'top-nav' });
    expect(fm.getById('top-nav')).toBe(newNav);
    stale.remove();
    oldNav.remove();
    expect(fm.getById('top-nav')).toBe(newNav);
    warn.mockRestore();
  });

  it('offers the wheel to the focused chain when nothing under the pointer scrolls', () => {
    const fm = setup();
    const onWheel = vi.fn(() => true);
    const list = fm.createContainer(null, { onWheel });
    leaf(fm, list, 'tile');
    const hero = fm.createContainer(null, {});
    const heroButton = fm.createLeaf(hero, { id: 'hero-play' });
    fm.flush();
    fm.focus('tile');
    const input = { deltaX: 0, deltaY: 100, deltaMode: 0 };
    expect(fm.wheel(heroButton, input)).toBe(true);
    expect(onWheel).toHaveBeenCalledTimes(1);
  });

  it('warns about children without index in virtualized containers', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fm = setup();
    const v = fm.createContainer(null, { count: 10 });
    fm.createLeaf(v, { id: 'no-index' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('has no `index`'));
    warn.mockRestore();
  });

  it('activeScope is the topmost active scope', () => {
    const fm = setup();
    expect(fm.activeScope()).toBe(fm.root);
    const screen = fm.createScope(null, { trap: false });
    expect(fm.activeScope()).toBe(screen);
    const sheet = fm.createScope(screen);
    expect(fm.activeScope()).toBe(sheet);
    sheet.remove();
    expect(fm.activeScope()).toBe(screen);
  });
});
