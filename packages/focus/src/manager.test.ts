import { describe, expect, it, vi } from 'vitest';
import { directionalScore } from './geometry';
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
  // Deferred work is flushed explicitly (or implicitly by move/select/back).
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

/** A horizontal row of `n` 100×100 cards at height `top`, ids `${prefix}${i}`. */
function row(
  fm: FocusManager,
  parent: FocusContainer | null,
  prefix: string,
  n: number,
  top: number,
  options: FocusContainerOptions = {},
  width = 100,
) {
  const c = fm.createContainer(parent, { orientation: 'horizontal', id: prefix, ...options });
  for (let i = 0; i < n; i++) leaf(fm, c, `${prefix}${i}`, rect(i * (width + 10), top, width));
  return c;
}

const focusedId = (fm: FocusManager) => fm.focused.get()?.id;

describe('linear navigation', () => {
  it('moves along a row and stops at the edges', () => {
    const fm = setup();
    row(fm, null, 'a', 4, 0);
    fm.flush();
    expect(focusedId(fm)).toBe('a0');
    expect(fm.move('left')).toBe(false);
    expect(focusedId(fm)).toBe('a0');
    expect(fm.move('right')).toBe(true);
    expect(fm.move('right')).toBe(true);
    expect(focusedId(fm)).toBe('a2');
    fm.move('right');
    expect(fm.move('right')).toBe(false);
    expect(focusedId(fm)).toBe('a3');
    // Up/down are not handled by a row and bubble to the (vertical) root.
    expect(fm.move('down')).toBe(false);
  });

  it('moves along a column and skips disabled children', () => {
    const fm = setup();
    const col = fm.createContainer(null, { orientation: 'vertical' });
    leaf(fm, col, 'c0');
    leaf(fm, col, 'c1', undefined, { disabled: true });
    leaf(fm, col, 'c2');
    fm.flush();
    fm.move('down');
    expect(focusedId(fm)).toBe('c2');
    fm.move('up');
    expect(focusedId(fm)).toBe('c0');
    expect(fm.move('right')).toBe(false);
  });

  it('orders children by explicit index, not by registration', () => {
    const fm = setup();
    const r = fm.createContainer(null, { orientation: 'horizontal' });
    leaf(fm, r, 'second', undefined, { index: 1 });
    leaf(fm, r, 'first', undefined, { index: 0 });
    leaf(fm, r, 'third', undefined, { index: 2 });
    fm.flush();
    expect(focusedId(fm)).toBe('first');
    fm.move('right');
    expect(focusedId(fm)).toBe('second');
    fm.getById('third')?.update({ index: -1 });
    fm.move('left');
    expect(focusedId(fm)).toBe('first');
    fm.move('left');
    expect(focusedId(fm)).toBe('third');
  });

  it('uses the injected order comparator', () => {
    const order = ['z', 'y', 'x'];
    const fm = createFocusManager({
      schedule: () => undefined,
      compareOrder: (a, b) => order.indexOf(a.id ?? '') - order.indexOf(b.id ?? ''),
    });
    const r = fm.createContainer(null, { orientation: 'horizontal' });
    leaf(fm, r, 'x');
    leaf(fm, r, 'y');
    leaf(fm, r, 'z');
    fm.flush();
    expect(focusedId(fm)).toBe('z');
    order.reverse();
    r.invalidateOrder();
    fm.focus('x');
    fm.move('right');
    expect(focusedId(fm)).toBe('y');
  });
});

describe('grid navigation', () => {
  // 0 1 2
  // 3 4 5
  // 6
  function grid() {
    const fm = setup();
    const g = fm.createContainer(null, { orientation: 'grid', columns: 3 });
    for (let i = 0; i < 7; i++) leaf(fm, g, `g${i}`);
    fm.flush();
    return { fm, g };
  }

  it('moves within rows and columns', () => {
    const { fm } = grid();
    fm.move('right');
    fm.move('down');
    expect(focusedId(fm)).toBe('g4');
    fm.move('left');
    expect(focusedId(fm)).toBe('g3');
    fm.move('up');
    expect(focusedId(fm)).toBe('g0');
  });

  it('does not wrap at row edges', () => {
    const { fm } = grid();
    fm.focus('g2');
    expect(fm.move('right')).toBe(false);
    expect(focusedId(fm)).toBe('g2');
    fm.focus('g3');
    expect(fm.move('left')).toBe(false);
    expect(fm.move('up')).toBe(true);
    expect(fm.move('up')).toBe(false);
  });

  it('goes to the last item when the row below is partial', () => {
    const { fm } = grid();
    fm.focus('g5');
    fm.move('down');
    expect(focusedId(fm)).toBe('g6');
    expect(fm.move('down')).toBe(false);
    fm.move('up');
    expect(focusedId(fm)).toBe('g3');
  });
});

describe('row to row', () => {
  it('restores the remembered child, otherwise picks the geometrically nearest', () => {
    const fm = setup();
    const list = fm.createContainer(null, { orientation: 'vertical' });
    row(fm, list, 'a', 6, 0);
    row(fm, list, 'b', 6, 200);
    fm.flush();
    fm.focus('a3');
    fm.move('down');
    expect(focusedId(fm)).toBe('b3');
    fm.move('right');
    fm.move('up');
    expect(focusedId(fm)).toBe('a3');
    fm.move('down');
    expect(focusedId(fm)).toBe('b4');
  });

  it('geometric fallback copes with different card widths', () => {
    const fm = setup();
    const list = fm.createContainer(null, { orientation: 'vertical' });
    row(fm, list, 'poster', 8, 0); // 100 wide, pitch 110
    row(fm, list, 'wide', 4, 200, {}, 200); // 200 wide, pitch 210
    fm.flush();
    fm.focus('poster2'); // 220..320, centre 270 → wide1 (210..410)
    fm.move('down');
    expect(focusedId(fm)).toBe('wide1');
    fm.focus('poster5'); // 550..650, centre 600 → wide2 (420..620)
    // wide remembers wide1 now; disable memory to test geometry again
    (fm.getById('wide') as FocusContainer).update({ rememberLast: false });
    fm.move('down');
    expect(focusedId(fm)).toBe('wide2');
  });

  it('prefers the preferred child over geometry when nothing is remembered', () => {
    const fm = setup();
    const list = fm.createContainer(null, { orientation: 'vertical' });
    row(fm, list, 'a', 3, 0);
    row(fm, list, 'b', 3, 200, { preferredChild: 2 });
    fm.flush();
    fm.move('down');
    expect(focusedId(fm)).toBe('b2');
  });

  it('enters a row from its end when moving left into it', () => {
    const fm = setup();
    const outer = fm.createContainer(null, { orientation: 'horizontal', preferredChild: 'x' });
    row(fm, outer, 'a', 3, 0);
    leaf(fm, outer, 'x');
    fm.flush();
    expect(focusedId(fm)).toBe('x');
    fm.move('left');
    expect(focusedId(fm)).toBe('a2');
  });

  it('keeps the position by index when the remembered child was replaced', () => {
    const fm = setup();
    const list = fm.createContainer(null, { orientation: 'vertical' });
    const a = row(fm, list, 'a', 5, 0);
    row(fm, list, 'b', 5, 200);
    fm.flush();
    fm.focus('a3');
    fm.move('down');
    // Row a reloads its data: all children replaced.
    for (let i = 0; i < 5; i++) fm.getById(`a${i}`)?.remove();
    for (let i = 0; i < 5; i++) leaf(fm, a, `a${i}'`, rect(i * 110, 0));
    fm.move('up');
    expect(focusedId(fm)).toBe("a3'");
  });
});

describe('nested containers', () => {
  function screen() {
    const fm = setup();
    const top = fm.createContainer(null, {
      orientation: 'horizontal',
      id: 'top',
      rememberLast: false,
    });
    leaf(fm, top, 'home', rect(0, -200, 100, 50));
    leaf(fm, top, 'movies', rect(400, -200, 100, 50));
    leaf(fm, top, 'search', rect(800, -200, 100, 50));
    const rows = fm.createContainer(null, { orientation: 'vertical', id: 'rows' });
    row(fm, rows, 'a', 10, 0);
    row(fm, rows, 'b', 10, 200);
    fm.flush();
    return fm;
  }

  it('leaves a row upwards into the top bar and comes back to the same card', () => {
    const fm = screen();
    expect(focusedId(fm)).toBe('home');
    fm.move('down');
    expect(focusedId(fm)).toBe('a0');
    for (let i = 0; i < 4; i++) fm.move('right');
    fm.move('down');
    expect(focusedId(fm)).toBe('b4');
    fm.move('up');
    expect(focusedId(fm)).toBe('a4');
    fm.move('up');
    // a4 sits at 440..540 → nearest top-bar item is "movies" (400..500)
    expect(focusedId(fm)).toBe('movies');
    fm.move('down');
    expect(focusedId(fm)).toBe('a4');
  });

  it('fires onFocus/onBlur on containers and onChildFocus with the index', () => {
    const fm = setup();
    const events: string[] = [];
    const list = fm.createContainer(null, {
      orientation: 'vertical',
      onChildFocus: (i) => events.push(`list:${i}`),
    });
    const mk = (name: string, top: number) => {
      const c = fm.createContainer(list, {
        orientation: 'horizontal',
        onFocus: () => events.push(`${name}:focus`),
        onBlur: () => events.push(`${name}:blur`),
        onChildFocus: (i) => events.push(`${name}:${i}`),
      });
      for (let i = 0; i < 3; i++) {
        leaf(fm, c, `${name}${i}`, rect(i * 110, top), {
          onFocus: () => events.push(`${name}${i}+`),
          onBlur: () => events.push(`${name}${i}-`),
        });
      }
    };
    mk('a', 0);
    mk('b', 200);
    fm.flush();
    expect(events).toEqual(['a0+', 'a:focus', 'a:0', 'list:0']);
    events.length = 0;
    fm.move('right');
    // Only the row is told; the list's active child did not change.
    expect(events).toEqual(['a0-', 'a1+', 'a:1']);
    events.length = 0;
    fm.move('down');
    expect(events).toEqual(['a1-', 'a:blur', 'b1+', 'b:focus', 'b:1', 'list:1']);
  });
});

describe('free (geometric) containers', () => {
  //  [A]        [B]
  //        [C]
  //  [D-------------]
  function layout() {
    const fm = setup();
    const free = fm.createContainer(null, { orientation: 'free' });
    leaf(fm, free, 'A', rect(0, 0));
    leaf(fm, free, 'B', rect(400, 0));
    leaf(fm, free, 'C', rect(200, 150));
    leaf(fm, free, 'D', rect(0, 300, 500, 100));
    fm.flush();
    return fm;
  }

  it('moves to the nearest candidate in the direction', () => {
    const fm = layout();
    expect(focusedId(fm)).toBe('A');
    fm.move('right');
    expect(focusedId(fm)).toBe('B'); // aligned beats the closer but offset C
    fm.move('down');
    expect(focusedId(fm)).toBe('D'); // B overlaps D horizontally
    fm.move('up');
    expect(focusedId(fm)).toBe('C'); // C is the closest above D
    fm.move('left');
    expect(focusedId(fm)).toBe('A');
    expect(fm.move('up')).toBe(false);
  });

  it('scores aligned candidates before offset ones', () => {
    const from = rect(0, 0);
    const aligned = rect(300, 0);
    const offsetButCloser = rect(150, 150);
    expect(directionalScore(from, aligned, 'right')).toBeLessThan(
      directionalScore(from, offsetButCloser, 'right'),
    );
    expect(directionalScore(from, rect(-200, 0), 'right')).toBe(Infinity);
  });
});

describe('robustness', () => {
  it('moves focus to the next sibling when the focused node is removed', () => {
    const fm = setup();
    row(fm, null, 'a', 4, 0);
    fm.flush();
    fm.focus('a1');
    fm.getById('a1')?.remove();
    fm.flush();
    expect(focusedId(fm)).toBe('a2');
    fm.focus('a3');
    fm.getById('a3')?.remove();
    fm.flush();
    expect(focusedId(fm)).toBe('a2');
  });

  it('falls back to the parent level when a whole row disappears', () => {
    const fm = setup();
    const list = fm.createContainer(null, { orientation: 'vertical' });
    row(fm, list, 'a', 3, 0);
    row(fm, list, 'b', 3, 200);
    row(fm, list, 'c', 3, 400);
    fm.flush();
    fm.focus('b1');
    fm.getById('b')?.remove();
    fm.flush();
    expect(focusedId(fm)).toBe('c0');
  });

  it('moves focus away from a node that gets disabled', () => {
    const fm = setup();
    row(fm, null, 'a', 3, 0);
    fm.flush();
    fm.focus('a2');
    fm.getById('a2')?.update({ disabled: true });
    fm.flush();
    expect(focusedId(fm)).toBe('a1');
    expect(fm.focus('a2')).toBe(false);
  });

  it('resolves deferred work before navigating', () => {
    const fm = setup();
    row(fm, null, 'a', 3, 0);
    fm.flush();
    fm.getById('a0')?.remove();
    fm.move('right'); // implicit flush: a1 focused first, then → a2
    expect(focusedId(fm)).toBe('a2');
  });

  it('notifies subscribers of focus changes', () => {
    const fm = setup();
    row(fm, null, 'a', 3, 0);
    const seen: (string | undefined)[] = [];
    fm.focused.subscribe((n) => seen.push(n?.id));
    fm.flush();
    fm.move('right');
    expect(seen).toEqual(['a0', 'a1']);
  });
});

describe('scopes', () => {
  it('traps focus in a modal scope and restores it exactly on close', () => {
    const fm = setup();
    const list = fm.createContainer(null, { orientation: 'vertical' });
    row(fm, list, 'a', 5, 0);
    row(fm, list, 'b', 5, 200);
    fm.flush();
    fm.focus('b3');

    const sheet = fm.createScope(fm.getById('b3')?.parent ?? null, { id: 'sheet' });
    leaf(fm, sheet, 'play');
    leaf(fm, sheet, 'details');
    fm.flush();
    expect(focusedId(fm)).toBe('play');
    fm.move('down');
    expect(focusedId(fm)).toBe('details');
    expect(fm.move('down')).toBe(false);
    expect(fm.move('up')).toBe(true);
    expect(fm.move('up')).toBe(false);
    expect(fm.move('left')).toBe(false);
    // Nodes behind the modal are unreachable (e.g. for pointer hover).
    expect(fm.focus('a0')).toBe(false);

    sheet.setActive(false);
    fm.flush();
    expect(focusedId(fm)).toBe('b3');
  });

  it('restores focus when an open scope is removed', () => {
    const fm = setup();
    row(fm, null, 'a', 3, 0);
    fm.flush();
    fm.focus('a2');
    const sheet = fm.createScope(null);
    leaf(fm, sheet, 's0');
    fm.flush();
    expect(focusedId(fm)).toBe('s0');
    sheet.remove();
    fm.flush();
    expect(focusedId(fm)).toBe('a2');
  });

  it('nested modal scopes restore in stack order', () => {
    const fm = setup();
    leaf(fm, null, 'base');
    const s1 = fm.createScope(null);
    leaf(fm, s1, 's1a');
    leaf(fm, s1, 's1b');
    fm.flush();
    fm.move('down');
    const s2 = fm.createScope(null);
    leaf(fm, s2, 's2a');
    fm.flush();
    expect(focusedId(fm)).toBe('s2a');
    s2.setActive(false);
    fm.flush();
    expect(focusedId(fm)).toBe('s1b');
    s1.setActive(false);
    fm.flush();
    expect(focusedId(fm)).toBe('base');
  });

  it('screen swap (non-trapping scopes) restores the old screen in either order', () => {
    for (const order of ['activateFirst', 'deactivateFirst'] as const) {
      const fm = setup();
      const top = fm.createContainer(null, { orientation: 'horizontal' });
      leaf(fm, top, 'nav', rect(0, -200));
      const screen1 = fm.createScope(null, { trap: false });
      row(fm, screen1, 'one', 5, 0);
      fm.flush();
      fm.focus('one3');

      // Push screen 2.
      screen1.setActive(false);
      const screen2 = fm.createScope(null, { trap: false });
      row(fm, screen2, 'two', 3, 0);
      fm.flush();
      expect(focusedId(fm)).toBe('two0');
      // Non-trapping: the top bar stays reachable; the hidden screen does not.
      fm.move('up');
      expect(focusedId(fm)).toBe('nav');
      fm.move('down');
      expect(focusedId(fm)).toBe('two0');

      // Pop back.
      if (order === 'activateFirst') {
        screen1.setActive(true);
        screen2.remove();
      } else {
        screen2.remove();
        screen1.setActive(true);
      }
      fm.flush();
      expect(focusedId(fm)).toBe('one3');
    }
  });

  it('waits for content when a scope is activated before its children exist', () => {
    const fm = setup();
    leaf(fm, null, 'base');
    fm.flush();
    const sheet = fm.createScope(null, { preferredChild: 'b' });
    fm.flush();
    expect(focusedId(fm)).toBe('base');
    leaf(fm, sheet, 'a');
    leaf(fm, sheet, 'b');
    fm.flush();
    expect(focusedId(fm)).toBe('b');
  });

  it('trap containers keep navigation inside', () => {
    const fm = setup();
    leaf(fm, null, 'above');
    const t = fm.createContainer(null, { orientation: 'horizontal', trap: true });
    leaf(fm, t, 't0');
    leaf(fm, t, 't1');
    fm.flush();
    fm.focus('t0');
    expect(fm.move('up')).toBe(false);
    expect(focusedId(fm)).toBe('t0');
  });
});

describe('handlers', () => {
  it('bubbles back from the focused leaf outwards until handled', () => {
    const fm = setup();
    const calls: string[] = [];
    const outer = fm.createContainer(null, {
      onBack: () => {
        calls.push('outer');
        return true;
      },
    });
    const inner = fm.createContainer(outer, {
      onBack: () => {
        calls.push('inner');
        return false;
      },
    });
    leaf(fm, inner, 'x', undefined, {
      onBack: () => {
        calls.push('leaf');
      },
    });
    fm.flush();
    expect(fm.back()).toBe(true);
    expect(calls).toEqual(['leaf', 'inner', 'outer']);
  });

  it('returns false when nobody handles back', () => {
    const fm = setup();
    leaf(fm, null, 'x');
    fm.flush();
    expect(fm.back()).toBe(false);
  });

  it('lets a node consume directions', () => {
    const fm = setup();
    const scrubbed: string[] = [];
    const r = fm.createContainer(null, { orientation: 'horizontal' });
    leaf(fm, r, 'scrub', undefined, {
      onDirection: (dir) => {
        if (dir === 'left' || dir === 'right') {
          scrubbed.push(dir);
          return true;
        }
        return false;
      },
    });
    leaf(fm, r, 'next');
    fm.flush();
    expect(fm.move('right')).toBe(true);
    expect(focusedId(fm)).toBe('scrub');
    expect(scrubbed).toEqual(['right']);
  });

  it('honours neighbour overrides and blocks', () => {
    const fm = setup();
    const r = fm.createContainer(null, { orientation: 'horizontal' });
    leaf(fm, r, 'a', undefined, { neighbors: { up: 'target', right: null } });
    leaf(fm, r, 'b');
    leaf(fm, null, 'target');
    fm.flush();
    expect(fm.move('right')).toBe(false);
    expect(focusedId(fm)).toBe('a');
    fm.move('up');
    expect(focusedId(fm)).toBe('target');
  });

  it('select and long select call the focused leaf', () => {
    const fm = setup();
    const onSelect = vi.fn();
    const onLongSelect = vi.fn();
    leaf(fm, null, 'a', undefined, { onSelect, onLongSelect });
    leaf(fm, null, 'b', undefined, { onSelect });
    fm.flush();
    expect(fm.select()).toBe(true);
    expect(fm.longSelect()).toBe(true);
    fm.move('down');
    expect(fm.longSelect()).toBe(false);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onLongSelect).toHaveBeenCalledTimes(1);
  });

  it('swallows select and long select while an ancestor guard refuses them', () => {
    const fm = setup();
    let ready = false;
    const onSelect = vi.fn();
    const onLongSelect = vi.fn();
    const box = fm.createContainer(null, { orientation: 'vertical', canSelect: () => ready });
    leaf(fm, box, 'a', undefined, { onSelect, onLongSelect });
    leaf(fm, box, 'b');
    fm.flush();
    expect(fm.select()).toBe(true); // consumed, but no handler ran
    expect(fm.longSelect()).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onLongSelect).not.toHaveBeenCalled();
    expect(fm.move('down')).toBe(true); // movement is never guarded
    fm.move('up');
    ready = true;
    expect(fm.select()).toBe(true);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('dispatches media actions to the handler stack, top first', () => {
    const fm = setup();
    const calls: string[] = [];
    const offA = fm.pushMediaHandler((a) => {
      calls.push(`A:${a}`);
      return true;
    });
    const offB = fm.pushMediaHandler((a) => {
      calls.push(`B:${a}`);
      return a === 'play';
    });
    expect(fm.dispatch('play')).toBe(true);
    expect(fm.dispatch('stop')).toBe(true);
    expect(calls).toEqual(['B:play', 'B:stop', 'A:stop']);
    offB();
    offA();
    expect(fm.media('play')).toBe(false);
  });

  it('reads callbacks live from the options object', () => {
    const fm = setup();
    let handler = vi.fn();
    const options = {
      get onSelect() {
        return handler;
      },
    };
    fm.createLeaf(null, options);
    fm.flush();
    handler = vi.fn();
    fm.select();
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('virtualized containers', () => {
  function virtualRow(mounted: number, count = 1000) {
    const fm = setup();
    const reveal = vi.fn<(index: number) => void>();
    const r = fm.createContainer(null, {
      orientation: 'horizontal',
      count,
      onRevealIndex: (i) => {
        reveal(i);
      },
    });
    for (let i = 0; i < mounted; i++) leaf(fm, r, `v${i}`, rect(i * 110, 0), { index: i });
    fm.flush();
    return { fm, r, reveal };
  }

  it('requests unmounted indices and focuses them once they register', () => {
    const { fm, r, reveal } = virtualRow(10);
    fm.focus('v9');
    expect(fm.move('right')).toBe(true);
    expect(reveal).toHaveBeenLastCalledWith(10);
    expect(focusedId(fm)).toBe('v9'); // focus stays visible meanwhile
    leaf(fm, r, 'v10', rect(1100, 0), { index: 10 });
    expect(focusedId(fm)).toBe('v10');
  });

  it('keeps navigating from the pending index while mounting lags behind', () => {
    const { fm, r, reveal } = virtualRow(10);
    fm.focus('v9');
    fm.move('right');
    fm.move('right');
    fm.move('right');
    expect(reveal.mock.calls.map((c) => c[0])).toEqual([10, 11, 12]);
    leaf(fm, r, 'v10', undefined, { index: 10 });
    expect(focusedId(fm)).toBe('v9');
    leaf(fm, r, 'v12', undefined, { index: 12 });
    expect(focusedId(fm)).toBe('v12');
  });

  it('focusIndex reveals far-away items; synchronous mounting is picked up at once', () => {
    const fm = setup();
    const r: FocusContainer = fm.createContainer(null, {
      orientation: 'horizontal',
      count: 5000,
      onRevealIndex: (i) => {
        leaf(fm, r, `v${i}`, undefined, { index: i });
      },
    });
    leaf(fm, r, 'v0', undefined, { index: 0 });
    fm.flush();
    expect(r.focusIndex(4321)).toBe(true);
    expect(focusedId(fm)).toBe('v4321');
    fm.move('right');
    expect(focusedId(fm)).toBe('v4322');
    expect(fm.move('left')).toBe(true);
    expect(focusedId(fm)).toBe('v4321');
  });

  it('stops at the virtual end, not at the last mounted child', () => {
    const { fm } = virtualRow(3, 3);
    fm.focus('v2');
    expect(fm.move('right')).toBe(false);
  });

  it('remembers the index and re-reveals it when the remembered child was unmounted', () => {
    const fm = setup();
    const reveal = vi.fn<(index: number) => void>();
    const r = fm.createContainer(null, {
      orientation: 'horizontal',
      count: 100,
      onRevealIndex: reveal,
    });
    for (let i = 0; i < 10; i++) leaf(fm, r, `v${i}`, undefined, { index: i });
    leaf(fm, null, 'below');
    fm.flush();
    fm.focus('v7');
    fm.move('down');
    expect(focusedId(fm)).toBe('below');
    fm.getById('v7')?.remove(); // virtualizer recycled it
    fm.move('up');
    expect(reveal).toHaveBeenLastCalledWith(7);
    leaf(fm, r, 'v7b', undefined, { index: 7 });
    expect(focusedId(fm)).toBe('v7b');
  });

  it('virtual grids navigate by index', () => {
    const fm = setup();
    const reveal = vi.fn<(index: number) => void>();
    const g = fm.createContainer(null, {
      orientation: 'grid',
      columns: 5,
      count: 23,
      onRevealIndex: reveal,
    });
    for (let i = 0; i < 10; i++) leaf(fm, g, `g${i}`, undefined, { index: i });
    fm.flush();
    fm.focus('g7');
    fm.move('down');
    expect(reveal).toHaveBeenLastCalledWith(12);
    leaf(fm, g, 'g12', undefined, { index: 12 });
    expect(focusedId(fm)).toBe('g12');
  });

  it('enters a virtual row container once it and its children are mounted', () => {
    const fm = setup();
    const list: FocusContainer = fm.createContainer(null, {
      orientation: 'vertical',
      count: 50,
      onRevealIndex: vi.fn(),
    });
    const mkRow = (i: number) => {
      const c = fm.createContainer(list, { orientation: 'horizontal', index: i });
      for (let j = 0; j < 3; j++) leaf(fm, c, `r${i}c${j}`, rect(j * 110, i * 200), { index: j });
      return c;
    };
    mkRow(0);
    mkRow(1);
    fm.flush();
    fm.move('down');
    expect(focusedId(fm)).toBe('r1c0');
    fm.move('down'); // row 2 not mounted → reveal
    expect(focusedId(fm)).toBe('r1c0');
    const r2 = fm.createContainer(list, { orientation: 'horizontal', index: 2 });
    leaf(fm, r2, 'r2c0', undefined, { index: 0 });
    fm.flush();
    expect(focusedId(fm)).toBe('r2c0');
  });

  it('keeps focus valid if the focused item is unmounted during a pending reveal', () => {
    const { fm, r } = virtualRow(10);
    fm.focus('v9');
    fm.move('right'); // pending 10
    fm.getById('v9')?.remove();
    fm.flush();
    expect(focusedId(fm)).toBe('v8');
    leaf(fm, r, 'v10', undefined, { index: 10 });
    expect(focusedId(fm)).toBe('v10');
  });
});
