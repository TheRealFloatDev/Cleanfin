import {
  createFocusGroup,
  getElement,
  useInputMode,
  type FocusLeaf,
  type FocusReason,
  type Rect,
} from '@cleanfin/focus';
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  on,
  onCleanup,
  Show,
  untrack,
  type Accessor,
  type JSX,
} from 'solid-js';
import { Skeleton } from '../components/misc';
import { IconChevronLeft, IconChevronRight } from '../icons/icons';
import { imagePreloader } from '../image/preloader';
import { useUiLabels } from '../labels';
import { safeArea, stage, tile } from '../tokens/tokens';
import { cx } from '../util/cx';
import { CollectionItemContext, createOriginReader } from './context';
import { createAxisScroller, createLag } from './scroller';
import { useSection } from './section-context';
import {
  anchoredOffset,
  clamp,
  fullyVisibleWindow,
  isFullyVisible,
  itemPosition,
  maxOffset,
  poolSize,
  renderWindow,
  slotIndex,
  visibleWindow,
  type AxisMetrics,
} from './virtual';
import './rail.css';

export type RailKind = 'poster' | 'landscape';

/** Height of the title block (heading line + gap to the tiles). */
export const RAIL_TITLE_HEIGHT = 40 + tile.rowTitleGap;

/** Total height of a rail: title block, tile, reserved meta area. */
export function railHeight(kind: RailKind, hasTitle = true, itemHeight?: number): number {
  const h = itemHeight ?? (kind === 'landscape' ? tile.landscapeHeight : tile.posterHeight);
  return (hasTitle ? RAIL_TITLE_HEIGHT : 0) + h + tile.metaHeight;
}

export interface RailProps<T> {
  /** Items; `undefined` while loading. */
  items: readonly T[] | undefined;
  /**
   * Renders one item. Called once per *slot*: slots are recycled, so `item`
   * and `index` change over time – read them inside JSX (`item().name`), and
   * pass `index()` to the card (`<PosterCard index={index()} … />`).
   */
  renderItem: (item: Accessor<T>, index: Accessor<number>) => JSX.Element;
  title?: string;
  /** Tile preset (default `poster`). */
  kind?: RailKind;
  /** Override tile size (px). */
  itemWidth?: number;
  itemHeight?: number;
  /** Gap between tiles (default token 40). */
  gap?: number;
  /** Left/right inset of the first/last tile (default safe area 90). */
  inset?: number;
  /** Width of the rail viewport (default stage width 1920). */
  viewportWidth?: number;
  /** Focus anchor: px from the inset where the focused tile is held (default 0). */
  anchor?: number;
  /** Extra tiles rendered on each side (default 3). */
  buffer?: number;
  /** Show skeleton tiles (with `items` undefined or empty). */
  loading?: boolean;
  /** Number of skeleton tiles (default: what fits). */
  skeletonCount?: number;
  /** Image URL of an item, for preloading the next tiles in the direction of travel. */
  imageUrl?: (item: T, index: number) => string | null | undefined;
  /** How many tiles beyond the rendered window are preloaded (default 6). */
  preloadAhead?: number;
  /** Index focused on first entry (default 0). */
  initialIndex?: number;
  /**
   * Content identity. When it changes (e.g. new search results in a reused
   * rail), the rail returns to `initialIndex` – scroll position and the
   * remembered tile – without being re-mounted; a remembered position of an
   * unmounted rail (`RailList`) is dropped as well. Default: never resets.
   */
  resetKey?: unknown;
  /** Page arrows at the edges in pointer mode (default true). */
  arrows?: boolean;
  /** Accessible names of the page arrows (default: `UiLabelsProvider`, else English). */
  labels?: RailLabels;
  id?: string;
  /** Focus moved to an item (not debounced). */
  onItemFocus?: (item: T, index: number, reason: FocusReason) => void;
  /** OK on a tile without its own `onSelect`. `element` is the card root. */
  onSelect?: (item: T, index: number, element: HTMLElement | undefined) => void;
  /** Long OK on a tile without its own `onLongSelect`. */
  onLongSelect?: (item: T, index: number, element: HTMLElement | undefined) => void;
  class?: string;
  style?: JSX.CSSProperties;
}

/** Accessible names of a rail's page arrows. */
export interface RailLabels {
  previous?: string;
  next?: string;
}

const DEFAULT_BUFFER = 3;
const WHEEL_THROTTLE_MS = 110;

/**
 * Horizontal, virtualized tile row (tvOS behaviour): the focused tile stays at
 * a fixed anchor on the left while the row glides underneath; near the end the
 * focus walks out to the last tile instead of scrolling past it. Only the
 * visible tiles plus a buffer are mounted, in a fixed pool of recycled slots
 * (constant DOM size). Scrolling is a `translate3d` transition on the track.
 *
 * Focus reasons: `navigation` scrolls (animated, retargeting on held keys),
 * `pointer` never scrolls, `restore` jumps without animation (and not at all
 * in pointer mode). Rects for the focus engine are logical (index × pitch).
 */
export function Rail<T>(props: RailProps<T>): JSX.Element {
  const section = useSection();
  const inputMode = useInputMode();
  const uiLabels = useUiLabels();
  const kind = (): RailKind => props.kind ?? 'poster';
  const itemWidth = (): number =>
    props.itemWidth ?? (kind() === 'landscape' ? tile.landscapeWidth : tile.posterWidth);
  const itemHeight = (): number =>
    props.itemHeight ?? (kind() === 'landscape' ? tile.landscapeHeight : tile.posterHeight);
  const buffer = (): number => props.buffer ?? DEFAULT_BUFFER;
  const anchor = (): number => props.anchor ?? 0;
  const count = (): number => props.items?.length ?? 0;
  const titleBlock = (): number => (props.title ? RAIL_TITLE_HEIGHT : 0);

  const metrics = createMemo<AxisMetrics>(() => ({
    count: count(),
    pitch: itemWidth() + (props.gap ?? tile.gap),
    size: itemWidth(),
    viewport: props.viewportWidth ?? stage.width,
    leading: props.inset ?? safeArea.x,
  }));

  const memory = untrack(() => {
    const m = section?.memory();
    return m && m.resetKey === props.resetKey ? m : undefined;
  });
  let focusedIndex = memory?.index ?? untrack(() => props.initialIndex) ?? 0;
  const initialOffset = untrack(
    () => memory?.offset ?? anchoredOffset(metrics(), focusedIndex, anchor()),
  );
  const scroller = createAxisScroller({ axis: 'x', initial: initialOffset });
  const [target, setTarget] = createSignal(initialOffset);
  const [lag, updateLag] = createLag(scroller);

  const remember = (index: number, offset: number): void => {
    section?.remember({ index, offset, resetKey: props.resetKey });
  };

  const scrollTo = (offset: number, animate: boolean): void => {
    const m = metrics();
    const next = clamp(offset, 0, maxOffset(m));
    scroller.to(next, animate);
    batch(() => {
      updateLag(buffer() * m.pitch);
      setTarget(next);
    });
    remember(focusedIndex, next);
  };

  // Items removed / count changed: keep the offset valid.
  createEffect(
    on(
      metrics,
      (m) => {
        if (target() > maxOffset(m)) scrollTo(maxOffset(m), false);
      },
      { defer: true },
    ),
  );

  const pool = createMemo(() => poolSize(metrics(), buffer()));
  const win = createMemo(() => renderWindow(metrics(), target(), buffer(), lag()));
  const slots = createMemo(() => Array.from({ length: pool() }, (_, i) => i));

  // Speculative preloads of the tiles ahead, one batch at a time: a new step
  // aborts the previous batch, so stale low-priority loads never hold the
  // loader's slots.
  let preloads: AbortController | undefined;
  onCleanup(() => {
    preloads?.abort();
  });
  const preload = (dir: number): void => {
    const url = props.imageUrl;
    const items = props.items;
    if (!url || !items || dir === 0) return;
    preloads?.abort();
    const controller = new AbortController();
    preloads = controller;
    const w = win();
    const ahead = props.preloadAhead ?? 6;
    for (let k = 1; k <= ahead; k++) {
      const i = dir > 0 ? w.last + k : w.first - k;
      const item = items[i];
      if (item === undefined) continue;
      const src = url(item, i);
      if (src) imagePreloader.preload(src, { signal: controller.signal });
    }
  };

  let root: HTMLElement | undefined;
  const ownOrigin = createOriginReader(() => root);
  const rect = (index: number): Rect | null => {
    const o = section ? section.origin() : ownOrigin();
    if (!o) return null;
    const m = metrics();
    const x = itemPosition(m, index, target());
    const y = titleBlock();
    return {
      left: o.left + x * o.scale,
      top: o.top + y * o.scale,
      right: o.left + (x + m.size) * o.scale,
      bottom: o.top + (y + itemHeight()) * o.scale,
    };
  };

  const itemOf = (leaf: FocusLeaf): [T, number] | null => {
    const i = leaf.index ?? -1;
    const item = props.items?.[i];
    return item === undefined ? null : [item, i];
  };

  let lastWheel = -Infinity;
  let followingView = false;
  const group = createFocusGroup({
    get id() {
      return props.id;
    },
    orientation: 'horizontal',
    count,
    disabled: () => count() === 0,
    preferredChild: focusedIndex,
    onChildFocus: (index, _child, reason) => {
      const previous = focusedIndex;
      focusedIndex = index;
      const item = props.items?.[index];
      if (item !== undefined) {
        props.onItemFocus?.(item, index, reason);
        section?.report(item, index);
      }
      const m = metrics();
      const anchored = anchoredOffset(m, index, anchor());
      if (followingView) {
        // A pointer scroll is moving focus onto what it revealed: the
        // interim focus repair of recycled slots must not scroll back.
      } else if (reason === 'navigation') {
        scrollTo(anchored, true);
        preload(Math.sign(index - previous));
      } else if (reason === 'restore') {
        if (inputMode() !== 'pointer' && !isFullyVisible(m, index, target())) {
          scrollTo(anchored, false);
        }
      } else if (reason === 'programmatic' && !isFullyVisible(m, index, target())) {
        scrollTo(anchored, true);
      }
      remember(index, target());
    },
    onRevealIndex: (index) => {
      scrollTo(anchoredOffset(metrics(), index, anchor()), true);
    },
    visibleRange: () => {
      const w = fullyVisibleWindow(metrics(), target());
      return w.last >= w.first ? w : visibleWindow(metrics(), target());
    },
    onWheel: (input) => {
      if (Math.abs(input.deltaX) <= Math.abs(input.deltaY)) return false;
      const now = performance.now();
      if (now - lastWheel >= WHEEL_THROTTLE_MS) {
        lastWheel = now;
        const dir = input.deltaX > 0 ? 1 : -1;
        pointerScroll(target() + dir * metrics().pitch, dir);
      }
      return true;
    },
    get onSelect() {
      const handler = props.onSelect;
      return handler
        ? // eslint-disable-next-line solid/reactivity -- read live by the focus engine on OK
          (leaf: FocusLeaf) => {
            const hit = itemOf(leaf);
            if (hit) handler(hit[0], hit[1], getElement(leaf) as HTMLElement | undefined);
          }
        : undefined;
    },
    get onLongSelect() {
      const handler = props.onLongSelect;
      return handler
        ? // eslint-disable-next-line solid/reactivity -- read live by the focus engine on OK
          (leaf: FocusLeaf) => {
            const hit = itemOf(leaf);
            if (hit) handler(hit[0], hit[1], getElement(leaf) as HTMLElement | undefined);
          }
        : undefined;
    },
  });

  // New content in the same rail: back to the start (the slots are reused).
  const resetKey = createMemo(() => props.resetKey);
  createEffect(
    on(
      resetKey,
      () => {
        const start = clamp(untrack(() => props.initialIndex) ?? 0, 0, Math.max(0, count() - 1));
        focusedIndex = start;
        scrollTo(anchoredOffset(metrics(), start, anchor()), false);
        group.node.update({ rememberedIndex: start });
      },
      { defer: true },
    ),
  );

  /**
   * After a pointer scroll (page arrow, horizontal wheel): if the focused tile
   * left the view, the first fully visible tile in the direction of travel
   * becomes the focused one – focus never stays off-screen and the next D-pad
   * press continues from what the user sees. Reason `pointer`: no new scroll.
   */
  function pointerScroll(offset: number, dir: -1 | 1): void {
    followingView = true;
    try {
      scrollTo(offset, true);
      followView(dir);
    } finally {
      followingView = false;
    }
  }

  function followView(dir: -1 | 1): void {
    const m = metrics();
    const w = fullyVisibleWindow(m, target());
    if (m.count === 0 || w.last < w.first) return;
    if (focusedIndex >= w.first && focusedIndex <= w.last) return;
    const index = dir > 0 ? w.first : w.last;
    if (group.focusWithin()) {
      group.node.focusIndex(index, 'pointer');
      return;
    }
    // Focus is elsewhere: entering the rail later lands on the visible tile.
    focusedIndex = index;
    group.node.update({ rememberedIndex: index });
    remember(index, target());
  }

  const page = (dir: -1 | 1): void => {
    const m = metrics();
    const w = fullyVisibleWindow(m, target());
    const perPage = Math.max(1, w.last - w.first + 1);
    pointerScroll(target() + dir * perPage * m.pitch, dir);
  };

  const skeletons = createMemo(() => {
    const m = metrics();
    const n = props.skeletonCount ?? Math.ceil((m.viewport - m.leading) / m.pitch);
    return Array.from({ length: n }, (_, i) => i);
  });

  return (
    <section
      ref={(el) => {
        root = el;
      }}
      class={cx('cf-rail', `cf-rail--${kind()}`, props.class)}
      style={props.style}
      data-can-prev={target() > 0 ? '' : undefined}
      data-can-next={target() < maxOffset(metrics()) ? '' : undefined}
    >
      <Show when={props.title}>
        <h2 class="cf-rail__title" style={{ 'padding-left': `${String(metrics().leading)}px` }}>
          {props.title}
        </h2>
      </Show>
      <div
        ref={group.ref}
        class="cf-rail__viewport"
        style={{ height: `${String(itemHeight() + tile.metaHeight)}px` }}
      >
        <div
          ref={(el) => {
            scroller.attach(el);
          }}
          class="cf-rail__track"
        >
          <CollectionItemContext.Provider value={{ rect }}>
            <group.Provider>
              <Index each={slots()}>
                {(_, slot) => {
                  const index = createMemo(() => slotIndex(slot, win().first, pool()));
                  const item = (): T => (props.items ?? [])[index()] as T;
                  return (
                    <div
                      class="cf-rail__slot"
                      style={{
                        transform: `translate(${String(metrics().leading + index() * metrics().pitch)}px, 0)`,
                      }}
                    >
                      {props.renderItem(item, index)}
                    </div>
                  );
                }}
              </Index>
            </group.Provider>
          </CollectionItemContext.Provider>
          <Show when={props.loading && count() === 0}>
            <For each={skeletons()}>
              {(i) => (
                <div
                  class="cf-rail__slot"
                  style={{
                    transform: `translate(${String(metrics().leading + i * metrics().pitch)}px, 0)`,
                  }}
                >
                  <Skeleton width={itemWidth()} height={itemHeight()} radius="m" delay={i * 90} />
                </div>
              )}
            </For>
          </Show>
        </div>
        <Show when={props.arrows !== false && count() > 0}>
          <div
            class="cf-rail__arrow cf-rail__arrow--prev"
            style={{ top: `${String(itemHeight() / 2 - 36)}px` }}
            role="button"
            aria-label={props.labels?.previous ?? uiLabels().railPrevious}
            onClick={() => {
              page(-1);
            }}
          >
            <IconChevronLeft size={36} />
          </div>
          <div
            class="cf-rail__arrow cf-rail__arrow--next"
            style={{ top: `${String(itemHeight() / 2 - 36)}px` }}
            role="button"
            aria-label={props.labels?.next ?? uiLabels().railNext}
            onClick={() => {
              page(1);
            }}
          >
            <IconChevronRight size={36} />
          </div>
        </Show>
      </div>
    </section>
  );
}
