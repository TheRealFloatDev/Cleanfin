import { createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PosterCard } from '../focusable/cards';
import {
  focusedElement,
  mountWithFocus,
  must,
  press,
  pressN,
  tick,
  type Harness,
} from '../test/focus-harness';
import { Grid } from './Grid';
import { Rail } from './Rail';
import { RailList, railSectionHeight, type RailListFocus } from './RailList';

interface Item {
  id: number;
  name: string;
}

const items = (n: number, from = 0): Item[] =>
  Array.from({ length: n }, (_, k) => ({ id: from + k, name: `Item ${String(from + k)}` }));

let h: Harness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
  vi.useRealTimers();
});

const trackOf = (root: ParentNode, selector = '.cf-rail__track'): HTMLElement =>
  must(root.querySelector<HTMLElement>(selector), selector);
const translateX = (el: HTMLElement): number =>
  Number(/translate3d\((-?[\d.]+)px/.exec(el.style.transform)?.[1] ?? 0);
const translateY = (el: HTMLElement): number =>
  Number(/translate3d\([^,]+,\s*(-?[\d.]+)px/.exec(el.style.transform)?.[1] ?? 0);

function TestRail(props: { n: number; onSelect?: (item: Item) => void }) {
  return (
    <Rail
      id="rail"
      items={items(props.n)}
      onSelect={(item) => props.onSelect?.(item)}
      renderItem={(item, index) => <PosterCard index={index()} title={item().name} />}
    />
  );
}

describe('Rail', () => {
  it('renders a fixed pool of recycled slots and keeps the DOM size constant', async () => {
    h = mountWithFocus(() => <TestRail n={60} />);
    await tick();
    const slots = () => h?.host.querySelectorAll('.cf-rail__slot').length;
    const pool = slots();
    expect(pool).toBeGreaterThan(6);
    expect(pool).toBeLessThan(20);
    const nodes = h.host.getElementsByTagName('*').length;
    await pressN('ArrowRight', 30);
    expect(focusedElement()?.getAttribute('aria-label')).toContain('Item 30');
    expect(slots()).toBe(pool);
    expect(h.host.getElementsByTagName('*').length).toBe(nodes);
  });

  it('scrolls to the anchor on navigation and stops at the end', async () => {
    h = mountWithFocus(() => <TestRail n={20} />);
    await tick();
    const track = trackOf(h.host);
    press('ArrowRight');
    expect(translateX(track)).toBe(-288);
    await pressN('ArrowRight', 30);
    // 20 tiles: last tile ends one inset before the viewport end.
    const max = 90 + 19 * 288 + 248 + 90 - 1920;
    expect(translateX(track)).toBe(-max);
    expect(focusedElement()?.getAttribute('aria-label')).toContain('Item 19');
  });

  it('does not scroll when the pointer focuses a partly visible tile', async () => {
    h = mountWithFocus(() => <TestRail n={60} />);
    await tick();
    const track = trackOf(h.host);
    const cards = h.host.querySelectorAll('.cf-card');
    const partly = cards[6] as HTMLElement; // starts at 1818 px: cut by the viewport edge
    partly.dispatchEvent(
      new MouseEvent('mousemove', { clientX: 1850, clientY: 300, bubbles: true }),
    );
    await tick();
    expect(partly.hasAttribute('data-focused')).toBe(true);
    expect(translateX(track)).toBe(0);
    // A key press afterwards scrolls again.
    press('ArrowRight');
    expect(translateX(track)).toBeLessThan(0);
  });

  it('bubbles OK on a card to the rail onSelect with the item', async () => {
    const onSelect = vi.fn();
    h = mountWithFocus(() => <TestRail n={10} onSelect={onSelect} />);
    await tick();
    press('ArrowRight');
    press('Enter');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
  });

  it('shows skeletons while loading without items', async () => {
    h = mountWithFocus(() => (
      <Rail<Item>
        items={undefined}
        loading
        renderItem={(item) => <PosterCard title={item().name} />}
      />
    ));
    await tick();
    expect(h.host.querySelectorAll('.cf-skeleton').length).toBeGreaterThan(0);
    expect(h.host.querySelectorAll('.cf-card').length).toBe(0);
  });
});

describe('Grid', () => {
  it('loads more near the end and keeps focus on the same index', async () => {
    const [loaded, setLoaded] = createSignal<Item[]>(items(120));
    const onEndReached = vi.fn();
    h = mountWithFocus(() => (
      <Grid
        id="grid"
        items={loaded()}
        count={2000}
        columns={6}
        onEndReached={onEndReached}
        renderItem={(item, index) => (
          <PosterCard index={index()} title={item()?.name ?? 'Lädt'} loading={!item()} />
        )}
      />
    ));
    await tick();
    const nodes = h.host.getElementsByTagName('*').length;
    expect(onEndReached).not.toHaveBeenCalled();
    const index = (): number => h?.fm.focused.get()?.index ?? -1;
    while (onEndReached.mock.calls.length === 0 && index() < 120) await pressN('ArrowDown', 1);
    expect(onEndReached).toHaveBeenCalledTimes(1);
    expect(index()).toBeLessThan(120);
    // Beyond the loaded data (the page is still in flight): skeletons stay focusable.
    while (index() < 120) await pressN('ArrowDown', 1);
    const focused = index();
    expect(focusedElement()?.getAttribute('aria-busy')).toBe('true');
    expect(onEndReached).toHaveBeenCalledTimes(1);
    // The page arrives: the same index stays focused, now with data.
    setLoaded(items(240));
    await tick();
    expect(index()).toBe(focused);
    expect(focusedElement()?.getAttribute('aria-label')).toContain(`Item ${String(focused)}`);
    expect(focusedElement()?.hasAttribute('aria-busy')).toBe(false);
    expect(h.host.getElementsByTagName('*').length).toBe(nodes);
    // Fires again only for the new loaded length.
    while (onEndReached.mock.calls.length === 1 && index() < 240) await pressN('ArrowDown', 1);
    expect(onEndReached).toHaveBeenCalledTimes(2);
  });
});

describe('RailList', () => {
  it('debounces the focused item report (hero) and reports atTop', async () => {
    vi.useFakeTimers();
    const settled: RailListFocus[] = [];
    const atTop: boolean[] = [];
    // Stable item objects (the settled report compares items by identity).
    const data = items(30);
    const rail = (key: string) => ({
      key,
      height: railSectionHeight('poster'),
      render: () => (
        <Rail
          items={data}
          renderItem={(item, index) => (
            <PosterCard index={index()} title={`${key} ${item().name}`} />
          )}
        />
      ),
    });
    h = mountWithFocus(() => (
      <RailList
        id="list"
        sections={[rail('a'), rail('b'), rail('c'), rail('d')]}
        onFocusSettled={(f) => settled.push(f)}
        onAtTopChange={(top) => atTop.push(top)}
      />
    ));
    await vi.advanceTimersByTimeAsync(0);
    expect(atTop).toEqual([true]);
    await vi.advanceTimersByTimeAsync(400);
    const initial = settled.length;

    // Quick moves: nothing is reported until focus rests for 300 ms.
    press('ArrowRight');
    await vi.advanceTimersByTimeAsync(100);
    press('ArrowRight');
    await vi.advanceTimersByTimeAsync(100);
    press('ArrowRight');
    await vi.advanceTimersByTimeAsync(299);
    expect(settled.length).toBe(initial);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled.length).toBe(initial + 1);
    expect((settled[settled.length - 1]?.item as Item).id).toBe(3);

    // Moving away and back within the window reports nothing new.
    press('ArrowRight');
    await vi.advanceTimersByTimeAsync(100);
    press('ArrowLeft');
    await vi.advanceTimersByTimeAsync(400);
    expect(settled.length).toBe(initial + 1);

    press('ArrowDown');
    await vi.advanceTimersByTimeAsync(400);
    expect(settled[settled.length - 1]?.sectionKey).toBe('b');
    expect(atTop).toEqual([true, false]);
    press('ArrowUp');
    await vi.advanceTimersByTimeAsync(400);
    expect(atTop).toEqual([true, false, true]);
    // The first rail remembered its position.
    expect((settled[settled.length - 1]?.item as Item).id).toBe(3);
  });

  it('holds the focused section at the anchor', async () => {
    const rail = (key: string) => ({
      key,
      height: 500,
      render: () => (
        <Rail
          items={items(10)}
          renderItem={(item, index) => <PosterCard index={index()} title={item().name} />}
        />
      ),
    });
    h = mountWithFocus(() => (
      <RailList anchor={300} sections={[rail('a'), rail('b'), rail('c'), rail('d'), rail('e')]} />
    ));
    await tick();
    const track = trackOf(h.host, '.cf-list__track');
    expect(translateY(track)).toBe(0);
    await pressN('ArrowDown', 1);
    expect(translateY(track)).toBe(-(500 - 300));
    await pressN('ArrowDown', 1);
    expect(translateY(track)).toBe(-(1000 - 300));
  });
});
