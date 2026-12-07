import { createEffect, createSignal, For, Show, type JSX } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFocusManager, type FocusContainer, type FocusManager } from './manager';
import {
  createFocusable,
  createFocusGroup,
  FocusGroup,
  FocusProvider,
  FocusScope,
  useInputMode,
  type MaybeAccessor,
} from './solid';
import type { InputAction } from './types';

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

/** Lets microtasks (deferred focus resolution, MutationObserver) run. */
const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

function mount(
  fm: FocusManager,
  ui: () => JSX.Element,
  extra: { mapKey?: (e: KeyboardEvent) => InputAction | null } = {},
) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(
    () => (
      <FocusProvider
        manager={fm}
        mapKey={extra.mapKey}
        input={{
          requestFrame: (cb) => {
            queueMicrotask(cb);
          },
        }}
      >
        {ui()}
      </FocusProvider>
    ),
    host,
  );
  return host;
}

const runs: Record<string, number> = {};

function Card(props: {
  id: string;
  index?: MaybeAccessor<number>;
  onSelect?: () => void;
}): JSX.Element {
  const focusable = createFocusable({
    get id() {
      return props.id;
    },
    get index() {
      return props.index;
    },
    get onSelect() {
      return props.onSelect;
    },
  });
  createEffect(() => {
    focusable.focused();
    runs[props.id] = (runs[props.id] ?? 0) + 1;
  });
  return <div ref={focusable.ref} data-id={props.id} />;
}

const focusedId = (fm: FocusManager) => fm.focused.get()?.id;
const attr = (host: Element, id: string) =>
  host.querySelector(`[data-id="${id}"]`)?.hasAttribute('data-focused');

describe('Solid bindings', () => {
  it('registers focusables, mirrors data-focused and updates only the two affected nodes', async () => {
    const fm = createFocusManager();
    const host = mount(fm, () => (
      <FocusGroup orientation="horizontal" class="row">
        <For each={['a', 'b', 'c', 'd']}>{(id) => <Card id={id} />}</For>
      </FocusGroup>
    ));
    await tick();
    expect(focusedId(fm)).toBe('a');
    expect(attr(host, 'a')).toBe(true);
    expect(host.querySelector('.row')?.hasAttribute('data-focus-within')).toBe(true);

    for (const key of Object.keys(runs)) runs[key] = 0;
    fm.move('right');
    expect(runs).toEqual({ a: 1, b: 1, c: 0, d: 0 });
    expect(attr(host, 'a')).toBe(false);
    expect(attr(host, 'b')).toBe(true);
  });

  it('follows <For> reordering and insertion (DOM order)', async () => {
    const fm = createFocusManager();
    const [items, setItems] = createSignal(['a', 'b', 'c', 'd']);
    mount(fm, () => (
      <FocusGroup orientation="horizontal">
        <For each={items()}>{(id) => <Card id={id} />}</For>
      </FocusGroup>
    ));
    await tick();
    setItems(['c', 'a', 'd', 'b']);
    await tick();
    fm.focus('c');
    fm.move('right');
    expect(focusedId(fm)).toBe('a');
    fm.move('right');
    expect(focusedId(fm)).toBe('d');

    setItems(['c', 'x', 'a', 'd', 'b']);
    await tick();
    fm.focus('c');
    fm.move('right');
    expect(focusedId(fm)).toBe('x');
  });

  it('follows explicit indices from <For>', async () => {
    const fm = createFocusManager();
    const [items, setItems] = createSignal(['a', 'b', 'c']);
    mount(fm, () => (
      <FocusGroup orientation="vertical">
        <For each={items()}>{(id, i) => <Card id={id} index={i} />}</For>
      </FocusGroup>
    ));
    await tick();
    setItems(['b', 'c', 'a']);
    fm.focus('b');
    fm.move('down');
    expect(focusedId(fm)).toBe('c');
    fm.move('down');
    expect(focusedId(fm)).toBe('a');
  });

  it('places conditionally rendered children by DOM position', async () => {
    const fm = createFocusManager();
    const [show, setShow] = createSignal(false);
    mount(fm, () => (
      <FocusGroup orientation="horizontal">
        <Card id="one" />
        <Show when={show()}>
          <Card id="two" />
        </Show>
        <Card id="three" />
      </FocusGroup>
    ));
    await tick();
    setShow(true);
    await tick();
    fm.focus('one');
    fm.move('right');
    expect(focusedId(fm)).toBe('two');
  });

  it('moves focus away when the focused component unmounts', async () => {
    const fm = createFocusManager();
    const [items, setItems] = createSignal(['a', 'b', 'c']);
    mount(fm, () => (
      <FocusGroup orientation="horizontal">
        <For each={items()}>{(id) => <Card id={id} />}</For>
      </FocusGroup>
    ));
    await tick();
    fm.focus('b');
    setItems(['a', 'c']);
    await tick();
    expect(focusedId(fm)).toBe('c');
  });

  it('modal FocusScope traps focus, handles back and restores focus on close', async () => {
    const fm = createFocusManager();
    const [open, setOpen] = createSignal(false);
    const host = mount(fm, () => (
      <>
        <FocusGroup orientation="horizontal">
          <Card id="a" />
          <Card id="b" />
        </FocusGroup>
        <Show when={open()}>
          <FocusScope
            class="sheet"
            preferredChild="s2"
            onBack={() => {
              setOpen(false);
              return true;
            }}
          >
            <Card id="s1" />
            <Card id="s2" />
          </FocusScope>
        </Show>
      </>
    ));
    await tick();
    fm.focus('b');
    setOpen(true);
    await tick();
    expect(focusedId(fm)).toBe('s2');
    expect(host.querySelector('.sheet')?.hasAttribute('data-focus-within')).toBe(true);
    fm.move('down');
    expect(fm.move('down')).toBe(false);
    expect(fm.move('left')).toBe(false);
    expect(fm.back()).toBe(true);
    await tick();
    expect(focusedId(fm)).toBe('b');
    expect(attr(host, 'b')).toBe(true);
  });

  it('inactive screens keep their focus and get it back on reactivation', async () => {
    const fm = createFocusManager();
    const [screen, setScreen] = createSignal<1 | 2>(1);
    mount(fm, () => (
      <>
        <FocusScope trap={false} active={screen() === 1}>
          <FocusGroup orientation="horizontal">
            <For each={['a', 'b', 'c']}>{(id) => <Card id={id} />}</For>
          </FocusGroup>
        </FocusScope>
        <Show when={screen() === 2}>
          <FocusScope trap={false}>
            <Card id="detail" />
          </FocusScope>
        </Show>
      </>
    ));
    await tick();
    fm.move('right');
    fm.move('right');
    expect(focusedId(fm)).toBe('c');
    setScreen(2);
    await tick();
    expect(focusedId(fm)).toBe('detail');
    setScreen(1);
    await tick();
    expect(focusedId(fm)).toBe('c');
  });

  it('virtualized group: focuses an index that is not mounted yet', async () => {
    const fm = createFocusManager();
    const [start, setStart] = createSignal(0);
    const childFocus: number[] = [];
    const visible = () => Array.from({ length: 8 }, (_, k) => start() + k);
    let list: FocusContainer | undefined;
    function List(): JSX.Element {
      const group = createFocusGroup({
        orientation: 'horizontal',
        count: 1000,
        onRevealIndex: (i) => setStart(Math.max(0, i - 4)),
        onChildFocus: (i) => childFocus.push(i),
      });
      list = group.node;
      return (
        <div ref={group.ref}>
          <group.Provider>
            <For each={visible()}>{(i) => <Card id={`v${i}`} index={i} />}</For>
          </group.Provider>
        </div>
      );
    }
    const host = mount(fm, () => <List />);
    await tick();
    expect(focusedId(fm)).toBe('v0');
    expect(list?.focusIndex(500)).toBe(true);
    expect(focusedId(fm)).toBe('v500');
    expect(attr(host, 'v500')).toBe(true);
    expect(host.querySelectorAll('[data-id]')).toHaveLength(8);
    for (let k = 0; k < 10; k++) fm.move('right');
    expect(focusedId(fm)).toBe('v510');
    expect(childFocus.slice(-2)).toEqual([509, 510]);
  });

  it('routes keyboard input from the provider and cleans up on dispose', async () => {
    const fm = createFocusManager();
    const onSelect = vi.fn();
    const keys: Record<string, InputAction> = { ArrowRight: 'right', Enter: 'select' };
    mount(
      fm,
      () => (
        <FocusGroup orientation="horizontal">
          <Card id="a" />
          <Card id="b" onSelect={onSelect} />
        </FocusGroup>
      ),
      { mapKey: (e) => keys[e.key] ?? null },
    );
    await tick();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight' }));
    expect(focusedId(fm)).toBe('b');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    expect(onSelect).toHaveBeenCalledTimes(1);

    dispose?.();
    dispose = undefined;
    expect(fm.root.size).toBe(0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('exposes the input mode reactively', async () => {
    const fm = createFocusManager();
    const modes: string[] = [];
    function Probe(): JSX.Element {
      const mode = useInputMode();
      createEffect(() => modes.push(mode()));
      return <Card id="a" />;
    }
    const host = mount(fm, () => <Probe />);
    await tick();
    const card = host.querySelector('[data-id="a"]');
    card?.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10, bubbles: true }));
    expect(modes).toEqual(['keys', 'pointer']);
    expect(document.documentElement.getAttribute('data-input-mode')).toBe('pointer');
  });
});
