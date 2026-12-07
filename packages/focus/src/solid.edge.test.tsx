// Invalidation cost, modal placement, logical rects, dev warnings.
import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFocusManager, type FocusManager } from './manager';
import {
  createFocusable,
  createFocusGroup,
  createFocusScope,
  FocusGroup,
  FocusProvider,
  FocusScope,
} from './solid';
import type { FocusReason, Rect } from './types';

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

function mount(fm: FocusManager, ui: () => JSX.Element): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(
    () => (
      <FocusProvider manager={fm} pointer={false}>
        {ui()}
      </FocusProvider>
    ),
    host,
  );
  return host;
}

/** Counts DOM order comparisons (the cost of re-sorting a group) while `run` executes. */
async function countComparisons(run: () => Promise<void> | void): Promise<number> {
  const spy = vi.spyOn(Node.prototype, 'compareDocumentPosition');
  try {
    await run();
    return spy.mock.calls.length;
  } finally {
    spy.mockRestore();
  }
}

/** A card that changes its inner DOM on focus (not recommended, but must stay cheap). */
function TitleCard(props: { id: string; index?: number }): JSX.Element {
  const f = createFocusable({
    get id() {
      return props.id;
    },
    index: () => props.index,
  });
  return (
    <div ref={f.ref} class="card">
      <Show when={f.focused()}>
        <span class="title">{props.id}</span>
      </Show>
    </div>
  );
}

const focusedId = (fm: FocusManager) => fm.focused.get()?.id;
const range = (n: number, from = 0) => Array.from({ length: n }, (_, i) => from + i);

describe('order invalidation', () => {
  it('DOM changes inside a card do not re-sort its row', async () => {
    const fm = createFocusManager();
    mount(fm, () => (
      <FocusGroup orientation="vertical">
        <For each={range(5)}>
          {(r) => (
            <FocusGroup orientation="horizontal">
              <For each={range(200)}>{(i) => <TitleCard id={`r${r}c${i}`} />}</For>
            </FocusGroup>
          )}
        </For>
      </FocusGroup>
    ));
    await tick();
    // First visit of row 1 sorts it once (initial registration order).
    const initial = await countComparisons(() => {
      fm.move('down');
      fm.move('up');
    });
    expect(initial).toBeGreaterThan(100);
    await tick();
    const calls = await countComparisons(async () => {
      for (let k = 0; k < 10; k++) {
        fm.move('right');
        await tick(); // let the MutationObserver deliver
      }
      fm.move('down');
      await tick();
      fm.move('right');
      await tick();
    });
    expect(calls).toBe(0);
    expect(focusedId(fm)).toBe('r1c1');
  });

  it('clearing a 1000-item list does not compare DOM positions', async () => {
    const fm = createFocusManager();
    const [items, setItems] = createSignal(range(1000));
    mount(fm, () => (
      <FocusGroup orientation="vertical">
        <For each={items()}>{(i) => <TitleCard id={`i${i}`} />}</For>
      </FocusGroup>
    ));
    await tick();
    const calls = await countComparisons(async () => {
      setItems([]);
      await tick();
    });
    expect(calls).toBe(0);
  });

  it('still follows reordering through wrapper elements', async () => {
    const fm = createFocusManager();
    const [items, setItems] = createSignal(['a', 'b', 'c']);
    function Row(): JSX.Element {
      const group = createFocusGroup({ orientation: 'horizontal' });
      return (
        <div ref={group.ref}>
          <div class="track">
            <group.Provider>
              <For each={items()}>{(id) => <TitleCard id={id} />}</For>
            </group.Provider>
          </div>
        </div>
      );
    }
    mount(fm, () => <Row />);
    await tick();
    setItems(['c', 'a', 'b']);
    await tick();
    fm.focus('c');
    fm.move('right');
    expect(focusedId(fm)).toBe('a');
  });

  it('virtualized groups never compare DOM positions while scrolling', async () => {
    const fm = createFocusManager();
    const [first, setFirst] = createSignal(0);
    function Row(): JSX.Element {
      const group = createFocusGroup({
        orientation: 'horizontal',
        count: 1000,
        onRevealIndex: (i) => setFirst(Math.max(0, i - 4)),
      });
      return (
        <div ref={group.ref}>
          <group.Provider>
            <For each={range(10, first())}>{(i) => <TitleCard id={`v${i}`} index={i} />}</For>
          </group.Provider>
        </div>
      );
    }
    mount(fm, () => <Row />);
    await tick();
    const calls = await countComparisons(async () => {
      for (let k = 0; k < 30; k++) {
        fm.move('right');
        await tick();
      }
    });
    expect(focusedId(fm)).toBe('v30');
    expect(calls).toBe(0);
  });
});

describe('virtualized row as documented in the README', () => {
  it('reveals, holds right, jumps far, scrolls only for keys and with logical rects', async () => {
    const fm = createFocusManager();
    const N = 5000;
    const PITCH = 100;
    const scrolls: [number, FocusReason][] = [];
    function Row(): JSX.Element {
      const [offset, setOffset] = createSignal(0); // target offset; the CSS transition animates
      const scrollTo = (i: number) => setOffset(Math.max(0, i - 2) * PITCH);
      const visible = createMemo(() => {
        const start = Math.max(0, Math.floor(offset() / PITCH) - 3);
        return range(Math.min(N - start, 12), start);
      });
      const cardRect = (i: number): Rect => {
        const left = i * PITCH - offset(); // logical: index × pitch − target offset
        return { left, top: 0, right: left + PITCH - 10, bottom: 150 };
      };
      const group = createFocusGroup({
        orientation: 'horizontal',
        count: N,
        onRevealIndex: scrollTo,
        visibleRange: () => ({
          first: Math.floor(offset() / PITCH),
          last: Math.floor(offset() / PITCH) + 9,
        }),
        onChildFocus: (i, _child, reason) => {
          scrolls.push([i, reason]);
          if (reason !== 'pointer') scrollTo(i);
        },
      });
      return (
        <div ref={group.ref}>
          <div style={{ transform: `translate3d(${-offset()}px,0,0)` }}>
            <group.Provider>
              <For each={visible()}>
                {(i) => {
                  const f = createFocusable({ index: i, id: `c${i}`, getRect: () => cardRect(i) });
                  return <div ref={f.ref} class="card" />;
                }}
              </For>
            </group.Provider>
          </div>
        </div>
      );
    }
    mount(fm, () => <Row />);
    await tick();
    expect(focusedId(fm)).toBe('c0');
    for (let k = 0; k < 20; k++) fm.move('right');
    await tick();
    expect(focusedId(fm)).toBe('c20');
    const leaf = fm.focused.get();
    expect(leaf?.options.getRect?.()).toEqual({ left: 200, top: 0, right: 290, bottom: 150 });
    const parent = leaf?.parent;
    expect(parent && fm.focusIndex(parent, 4000)).toBe(true);
    await tick();
    expect(focusedId(fm)).toBe('c4000');
    scrolls.length = 0;
    fm.focus('c4001', 'pointer');
    expect(scrolls).toEqual([[4001, 'pointer']]);
  });
});

describe('modal scopes', () => {
  it('a sheet declared inside a card registers in the active scope, not in the row', async () => {
    const fm = createFocusManager();
    const childFocus: number[] = [];
    const [menuFor, setMenuFor] = createSignal<string | null>(null);
    let rowSize = () => 0;
    function Card(props: { id: string; index: number }): JSX.Element {
      const f = createFocusable({
        get id() {
          return props.id;
        },
        index: () => props.index,
        onLongSelect: () => setMenuFor(props.id),
      });
      return (
        <div ref={f.ref}>
          <Show when={menuFor() === props.id}>
            <FocusScope onBack={() => (setMenuFor(null), true)}>
              <TitleCard id="play" />
              <TitleCard id="info" />
            </FocusScope>
          </Show>
        </div>
      );
    }
    function Row(): JSX.Element {
      const group = createFocusGroup({
        orientation: 'horizontal',
        count: 10,
        onChildFocus: (i) => childFocus.push(i),
      });
      rowSize = () => group.node.size;
      return (
        <div ref={group.ref}>
          <group.Provider>
            <For each={range(10)}>{(i) => <Card id={`c${i}`} index={i} />}</For>
          </group.Provider>
        </div>
      );
    }
    mount(fm, () => (
      <FocusScope trap={false}>
        <Row />
      </FocusScope>
    ));
    await tick();
    fm.focus('c3');
    childFocus.length = 0;
    fm.longSelect();
    await tick();
    expect(focusedId(fm)).toBe('play');
    expect(fm.getById('play')?.parent?.parent).toBe(fm.activeScope().parent);
    expect(childFocus).toEqual([]);
    expect(rowSize()).toBe(10);
    expect(fm.move('right')).toBe(false);
    fm.back();
    await tick();
    expect(focusedId(fm)).toBe('c3');
  });

  it('`parent` places a scope explicitly', async () => {
    const fm = createFocusManager();
    let groupNode: ReturnType<typeof createFocusGroup>['node'] | undefined;
    function Inner(): JSX.Element {
      const group = createFocusGroup({ orientation: 'vertical' });
      groupNode = group.node;
      return (
        <div ref={group.ref}>
          <group.Provider>
            <TitleCard id="x" />
          </group.Provider>
        </div>
      );
    }
    function Sheet(): JSX.Element {
      const scope = createFocusScope({ parent: groupNode });
      return (
        <div ref={scope.ref}>
          <scope.Provider>
            <TitleCard id="s" />
          </scope.Provider>
        </div>
      );
    }
    mount(fm, () => (
      <>
        <Inner />
        <Sheet />
      </>
    ));
    await tick();
    expect(fm.getById('s')?.parent?.parent).toBe(groupNode);
    expect(focusedId(fm)).toBe('s');
  });
});

describe('Solid API details', () => {
  it('group onSelect handles all cards and receives the target; reasons reach onFocus', async () => {
    const fm = createFocusManager();
    const selected: (number | undefined)[] = [];
    const reasons: FocusReason[] = [];
    function Card(props: { index: number }): JSX.Element {
      const f = createFocusable({ index: () => props.index, onFocus: (r) => reasons.push(r) });
      return <div ref={f.ref} />;
    }
    mount(fm, () => (
      <FocusGroup orientation="horizontal" onSelect={(target) => selected.push(target.index)}>
        <For each={range(3)}>{(i) => <Card index={i} />}</For>
      </FocusGroup>
    ));
    await tick();
    fm.move('right');
    fm.select();
    expect(selected).toEqual([1]);
    expect(reasons).toEqual(['restore', 'navigation']);
  });

  it('createFocusable releases its element on cleanup', async () => {
    const fm = createFocusManager();
    const [show, setShow] = createSignal(true);
    mount(fm, () => (
      <Show when={show()}>
        <TitleCard id="a" />
      </Show>
    ));
    await tick();
    const node = fm.getById('a');
    expect(node?.options.getRect?.()).not.toBeNull();
    setShow(false);
    expect(node?.options.getRect?.()).toBeNull();
  });

  it('warns about a group without ref and a forgotten Provider (development only)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fm = createFocusManager();
    function NoRef(): JSX.Element {
      const group = createFocusGroup();
      return (
        <group.Provider>
          <TitleCard id="n" />
        </group.Provider>
      );
    }
    function NoProvider(): JSX.Element {
      const group = createFocusGroup({ orientation: 'horizontal' });
      return (
        <div ref={group.ref}>
          <TitleCard id="p" />
        </div>
      );
    }
    mount(fm, () => (
      <>
        <NoRef />
        <NoProvider />
      </>
    ));
    await tick();
    const messages = warn.mock.calls.map((c) => String(c[0]));
    expect(messages.some((m) => m.includes('has no `ref`'))).toBe(true);
    expect(messages.some((m) => m.includes('group.Provider'))).toBe(true);
  });
});
