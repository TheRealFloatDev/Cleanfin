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
import { Grid, FAST_SCROLL_SETTLE_MS, type GridApi } from './Grid';
import { Artwork } from '../image/Artwork';
import { ImagePreloader, imagePreloader, type LoadableImage } from '../image/preloader';
import { deferred, flushPromises, type Deferred } from '../test-utils';
import { Rail } from './Rail';
import { RailList, railSectionHeight, type RailListApi, type RailListFocus } from './RailList';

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
  Number(/translate(?:3d)?\((-?[\d.]+)px/.exec(el.style.transform)?.[1] ?? 0);
const translateY = (el: HTMLElement): number =>
  Number(/translate(?:3d)?\([^,]+,\s*(-?[\d.]+)px/.exec(el.style.transform)?.[1] ?? 0);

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

describe('Rail resetKey', () => {
  it('returns a reused rail to its start when the content identity changes', async () => {
    const [state, setState] = createSignal({ key: 'q1', list: items(30) });
    h = mountWithFocus(() => (
      <Rail
        id="rail"
        items={state().list}
        resetKey={state().key}
        renderItem={(item, index) => <PosterCard index={index()} title={item().name} />}
      />
    ));
    await tick();
    const track = trackOf(h.host);
    const slot = h.host.querySelector('.cf-rail__slot');
    await pressN('ArrowRight', 8);
    expect(translateX(track)).toBeLessThan(0);
    // Same identity, new array: nothing moves.
    setState({ key: 'q1', list: items(30) });
    await tick();
    expect(translateX(track)).toBeLessThan(0);
    // New identity: back to the first tile, without re-mounting the slots.
    setState({ key: 'q2', list: items(30, 100) });
    await tick();
    expect(translateX(track)).toBe(0);
    expect(h.host.querySelector('.cf-rail__slot')).toBe(slot);
  });

  it('ignores a remembered position of an older identity when re-mounted in a RailList', async () => {
    const [key, setKey] = createSignal('q1');
    const [sections, setSections] = createSignal(['r']);
    h = mountWithFocus(() => (
      <RailList
        anchor={0}
        sections={sections().map((k) => ({
          key: k,
          height: 500,
          render: () => (
            <Rail
              items={items(30)}
              resetKey={key()}
              renderItem={(item, index) => <PosterCard index={index()} title={item().name} />}
            />
          ),
        }))}
      />
    ));
    await tick();
    await pressN('ArrowRight', 6);
    expect(focusedElement()?.getAttribute('aria-label')).toContain('Item 6');
    // Unmount (section gone), change identity, mount again.
    setSections([]);
    await tick();
    setKey('q2');
    setSections(['r']);
    await tick();
    expect(translateX(trackOf(h.host))).toBe(0);
  });
});

describe('Grid', () => {
  it('lets images appear without their fade while a held key scrolls fast', async () => {
    const decodes = new Map<string, Deferred<void>>();
    const preloader = new ImagePreloader({
      createImage: () => {
        const img: LoadableImage = {
          src: '',
          onload: null,
          onerror: null,
          decode() {
            const d = deferred();
            decodes.set(this.src, d);
            return d.promise;
          },
          removeAttribute() {
            /* aborted */
          },
        };
        return img;
      },
    });
    const resolveAll = async (): Promise<string[]> => {
      const keys = [...decodes.keys()];
      for (const key of keys) decodes.get(key)?.resolve();
      decodes.clear();
      await flushPromises();
      return keys;
    };
    const img = (src: string): HTMLImageElement | null =>
      h?.host.querySelector<HTMLImageElement>(`img[src="${src}"]`) ?? null;
    h = mountWithFocus(() => (
      <Grid
        id="grid"
        items={items(600)}
        columns={6}
        renderItem={(item, index) => (
          <>
            <PosterCard index={index()} title={item()?.name ?? ''} />
            <Artwork
              src={item() ? `i${String(item()?.id)}.jpg` : null}
              width={10}
              height={15}
              preloader={preloader}
            />
          </>
        )}
      />
    ));
    await tick();
    // Settled grid: images fade in.
    const first = await resolveAll();
    expect(img(must(first[0], 'first image'))?.className).toContain('cf-artwork__img--fade');
    // Rows in quick succession (key repeat): images that arrive now appear at once.
    await pressN('ArrowDown', 4);
    const during = await resolveAll();
    expect(during.length).toBeGreaterThan(0);
    for (const src of during) {
      const el = img(src);
      if (el) expect(el.className).not.toContain('--fade');
    }
    // Still again: a single step fades as before.
    await new Promise((resolve) => setTimeout(resolve, FAST_SCROLL_SETTLE_MS + 50));
    await pressN('ArrowDown', 1);
    const after = await resolveAll();
    expect(after.length).toBeGreaterThan(0);
    const shown = after.map(img).filter((el): el is HTMLImageElement => el !== null);
    expect(shown.length).toBeGreaterThan(0);
    for (const el of shown) expect(el.className).toContain('cf-artwork__img--fade');
  });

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

describe('Grid (positioning, window, api)', () => {
  const cell = (root: ParentNode, label: string): HTMLElement => {
    const card = must(root.querySelector<HTMLElement>(`[aria-label^="${label}"]`), label);
    return must(card.closest<HTMLElement>('.cf-grid__cell'), 'cell');
  };
  const translateX = (el: HTMLElement): number =>
    Number(/translate\(([-\d.]+)px/.exec(el.style.transform)?.[1] ?? NaN);

  it('starts the first column at `inset` and reports the rendered window', async () => {
    const windows: { first: number; last: number }[] = [];
    h = mountWithFocus(() => (
      <Grid
        id="grid"
        items={items(600)}
        columns={6}
        gapX={50}
        inset={90}
        onWindowChange={(w) => windows.push(w)}
        renderItem={(item, index) => (
          <PosterCard index={index()} title={item()?.name ?? ''} loading={!item()} />
        )}
      />
    ));
    await tick();
    expect(translateX(cell(h.host, 'Item 0'))).toBe(90);
    expect(translateX(cell(h.host, 'Item 1'))).toBe(90 + 248 + 50);
    expect(windows[0]?.first).toBe(0);
    expect((windows[0]?.last ?? 0) % 6).toBe(5);
    const before = windows.length;
    await pressN('ArrowDown', 6);
    expect(windows.length).toBeGreaterThan(before);
    const last = must(windows[windows.length - 1], 'window');
    expect(last.first).toBeGreaterThan(0);
    expect(last.first % 6).toBe(0);
  });

  it('scrollToTop focuses the same column in the first row', async () => {
    let api: GridApi | undefined;
    h = mountWithFocus(() => (
      <Grid
        id="grid"
        items={items(300)}
        columns={6}
        apiRef={(a) => {
          api = a;
        }}
        renderItem={(item, index) => (
          <PosterCard index={index()} title={item()?.name ?? ''} loading={!item()} />
        )}
      />
    ));
    await tick();
    const grid = must(api, 'api');
    expect(grid.scrollToTop()).toBe(false);
    await pressN('ArrowRight', 2);
    await pressN('ArrowDown', 5);
    expect(grid.focusedIndex()).toBe(32);
    const track = trackOf(h.host, '.cf-grid__track');
    expect(translateY(track)).toBeLessThan(0);
    expect(grid.scrollToTop()).toBe(true);
    await tick();
    expect(grid.focusedIndex()).toBe(2);
    expect(translateY(track)).toBe(0);
    expect(grid.scrollToTop()).toBe(false);
    // From the second row, the first row is still visible but the grid is scrolled.
    await pressN('ArrowDown', 1);
    expect(translateY(track)).toBeLessThan(0);
    expect(grid.scrollToTop()).toBe(true);
    await tick();
    expect(grid.focusedIndex()).toBe(2);
    expect(translateY(track)).toBe(0);
    expect(grid.scrollToTop()).toBe(false);
  });

  it('scrolls back to the very top when the wheel returns to the first row', async () => {
    let api: GridApi | undefined;
    h = mountWithFocus(() => (
      <Grid
        id="grid"
        items={items(300)}
        columns={6}
        paddingTop={400}
        anchor={600}
        apiRef={(a) => {
          api = a;
        }}
        renderItem={(item, index) => (
          <PosterCard index={index()} title={item()?.name ?? ''} loading={!item()} />
        )}
      />
    ));
    await tick();
    const grid = must(api, 'api');
    const node = must(h.fm.getById('grid'), 'grid node');
    const track = trackOf(h.host, '.cf-grid__track');
    const wheel = async (deltaY: number): Promise<void> => {
      expect(h?.fm.wheel(node, { deltaX: 0, deltaY, deltaMode: 0 })).toBe(true);
      await tick();
      // Past the wheel throttle.
      await new Promise((resolve) => setTimeout(resolve, 200));
    };
    await wheel(120);
    expect(grid.focusedIndex()).toBe(6);
    expect(translateY(track)).toBeLessThan(0);
    // The first row is still fully in view, below the scrolled-away header.
    await wheel(-120);
    expect(grid.focusedIndex()).toBe(0);
    // The header above the first row (top bar, filters) is back in view.
    expect(translateY(track)).toBe(0);
  });

  it('preloads the row ahead while moving down', async () => {
    const preload = vi.spyOn(imagePreloader, 'preload').mockImplementation(() => undefined);
    h = mountWithFocus(() => (
      <Grid
        id="grid"
        items={items(300)}
        columns={6}
        buffer={1}
        imageUrl={(item) => `img/${String(item.id)}`}
        renderItem={(item, index) => (
          <PosterCard index={index()} title={item()?.name ?? ''} loading={!item()} />
        )}
      />
    ));
    await tick();
    expect(preload).not.toHaveBeenCalled();
    await pressN('ArrowDown', 1);
    const urls = preload.mock.calls.map((c) => c[0]);
    expect(urls).toHaveLength(6);
    // All beyond what is rendered.
    for (const url of urls) {
      const id = Number(url.slice(4));
      expect(h.host.querySelector(`[aria-label^="Item ${String(id)}"]`)).toBeNull();
    }
    preload.mockRestore();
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

describe('Rail pointer scrolling', () => {
  const focusedLabel = (): string => focusedElement()?.getAttribute('aria-label') ?? '';

  it('moves focus onto a fully visible tile after paging with the arrows', async () => {
    h = mountWithFocus(() => <TestRail n={60} />);
    await tick();
    expect(focusedLabel()).toContain('Item 0');
    const next = must(h.host.querySelector<HTMLElement>('.cf-rail__arrow--next'), 'next');
    next.click();
    await tick();
    // 1920 px viewport, pitch 288: tiles 0–5 are fully visible, a page is 6 tiles.
    expect(focusedLabel()).toContain('Item 6');
    next.click();
    await tick();
    expect(focusedLabel()).toContain('Item 12');
    // The next D-pad press continues from what is on screen.
    press('ArrowRight');
    await tick();
    expect(focusedLabel()).toContain('Item 13');
    must(h.host.querySelector<HTMLElement>('.cf-rail__arrow--prev'), 'prev').click();
    await tick();
    // Back by a page: the focused tile (13) left the view on the right.
    expect(focusedLabel()).toContain('Item 12');
  });

  it('keeps focus on a tile that stays visible after a horizontal wheel step', async () => {
    h = mountWithFocus(() => <TestRail n={60} />);
    await tick();
    await pressN('ArrowRight', 3);
    const rail = must(h.fm.getById('rail'), 'rail');
    expect(h.fm.wheel(rail, { deltaX: -120, deltaY: 0, deltaMode: 0 })).toBe(true);
    await tick();
    expect(focusedLabel()).toContain('Item 3');
  });

  it('moves focus along when the wheel scrolls the focused tile out of view', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(10_000);
    h = mountWithFocus(() => <TestRail n={60} />);
    await tick();
    const rail = must(h.fm.getById('rail'), 'rail');
    h.fm.wheel(rail, { deltaX: 120, deltaY: 0, deltaMode: 0 });
    await tick();
    expect(focusedLabel()).toContain('Item 1');
  });

  it('labels the page arrows', async () => {
    h = mountWithFocus(() => (
      <Rail
        items={items(30)}
        labels={{ previous: 'Zurück', next: 'Weiter' }}
        renderItem={(item, index) => <PosterCard index={index()} title={item().name} />}
      />
    ));
    await tick();
    expect(h.host.querySelector('.cf-rail__arrow--prev')?.getAttribute('aria-label')).toBe(
      'Zurück',
    );
    expect(h.host.querySelector('.cf-rail__arrow--next')?.getAttribute('aria-label')).toBe(
      'Weiter',
    );
  });
});

describe('RailList sections', () => {
  const simpleRail = (key: string, height = 500) => ({
    key,
    height,
    render: () => (
      <Rail
        items={items(10)}
        renderItem={(item, index) => <PosterCard index={index()} title={`${key} ${item().name}`} />}
      />
    ),
  });
  const keysInDom = (): string[] =>
    Array.from(h?.host.querySelectorAll<HTMLElement>('.cf-list__section') ?? []).map(
      (el) => el.dataset.key ?? '',
    );

  it('keys sections: insertions and removals keep the other sections and focus', async () => {
    const [sections, setSections] = createSignal([simpleRail('a'), simpleRail('b')]);
    h = mountWithFocus(() => <RailList anchor={300} sections={sections()} />);
    await tick();
    await pressN('ArrowDown', 1);
    await pressN('ArrowRight', 2);
    const sectionB = must(h.host.querySelector('[data-key="b"]'), 'b');
    expect(focusedElement()?.getAttribute('aria-label')).toContain('b Item 2');

    // A new row appears at the top (e.g. "Continue Watching" loaded late).
    setSections([simpleRail('new'), simpleRail('a'), simpleRail('b')]);
    await tick();
    expect(h.host.querySelector('[data-key="b"]')).toBe(sectionB); // not re-mounted
    expect(focusedElement()?.getAttribute('aria-label')).toContain('b Item 2');
    expect(translateY(sectionB as HTMLElement)).toBe(1000);
    // The focused section stays at the anchor.
    expect(translateY(trackOf(h.host, '.cf-list__track'))).toBe(-(1000 - 300));

    // And goes away again.
    setSections([simpleRail('a'), simpleRail('b')]);
    await tick();
    expect(h.host.querySelector('[data-key="b"]')).toBe(sectionB);
    expect(keysInDom()).not.toContain('new');
    expect(focusedElement()?.getAttribute('aria-label')).toContain('b Item 2');
    await pressN('ArrowUp', 1);
    expect(focusedElement()?.getAttribute('aria-label')).toContain('a Item');
  });

  it('scrolls to the top or to a section through its api', async () => {
    let api: RailListApi | undefined;
    h = mountWithFocus(() => (
      <RailList
        anchor={300}
        apiRef={(a) => (api = a)}
        sections={['a', 'b', 'c', 'd', 'e'].map((k) => simpleRail(k))}
      />
    ));
    await tick();
    const track = trackOf(h.host, '.cf-list__track');
    expect(must(api, 'api').scrollToSection('d')).toBe(true);
    await tick();
    expect(translateY(track)).toBe(-(1500 - 300));
    expect(focusedElement()?.getAttribute('aria-label')).toContain('d Item');
    expect(api?.focusedKey()).toBe('d');
    expect(api?.scrollToSection('missing')).toBe(false);
    expect(api?.scrollToTop()).toBe(true);
    await tick();
    expect(translateY(track)).toBe(0);
    expect(focusedElement()?.getAttribute('aria-label')).toContain('a Item');
  });

  it('releases the sections kept for a scroll animation once it has arrived (lag decays)', async () => {
    h = mountWithFocus(() => (
      <RailList
        anchor={300}
        overscan={0}
        sections={Array.from({ length: 12 }, (_, i) => simpleRail(`s${String(i)}`))}
      />
    ));
    await tick();
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowDown');
    await tick();
    const during = keysInDom().length;
    await new Promise((resolve) => setTimeout(resolve, 500));
    await tick();
    const after = keysInDom().length;
    expect(after).toBeLessThan(during);
    expect(keysInDom()).not.toContain('s0');
  });
});
