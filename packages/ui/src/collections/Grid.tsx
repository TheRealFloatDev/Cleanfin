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
  Index,
  on,
  onCleanup,
  Show,
  untrack,
  type Accessor,
  type JSX,
} from 'solid-js';
import { ArtworkFadeProvider } from '../image/Artwork';
import { imagePreloader } from '../image/preloader';
import { stage, safeArea, tile } from '../tokens/tokens';
import { cx } from '../util/cx';
import { CollectionItemContext, createOriginReader } from './context';
import { createAxisScroller, createLag } from './scroller';
import {
  anchoredOffset,
  clamp,
  gridColumns,
  gridIndexWindow,
  gridRows,
  isFullyVisible,
  maxOffset,
  poolSize,
  renderWindow,
  slotIndex,
  visibleWindow,
  type AxisMetrics,
  type IndexWindow,
} from './virtual';
import './grid.css';

export interface GridProps<T> {
  /**
   * Loaded items. `undefined` entries (and indices ≥ `items.length` up to
   * `count`) are not loaded yet: they render as skeleton cards that stay
   * focusable, so focus is kept when their data arrives.
   */
  items: readonly (T | undefined)[];
  /** Total number of items if known (default `items.length`). */
  count?: number;
  /**
   * Renders one cell. Called once per recycled slot: read `item()` / `index()`
   * reactively; `item()` is `undefined` for not-yet-loaded indices
   * (`<PosterCard index={index()} loading={!item()} … />`).
   */
  renderItem: (item: Accessor<T | undefined>, index: Accessor<number>) => JSX.Element;
  /** Tile size (default poster 248×372). */
  itemWidth?: number;
  itemHeight?: number;
  /** Horizontal gap (default 40) and vertical gap below the meta area (default 24). */
  gapX?: number;
  gapY?: number;
  /** Fixed number of columns; default: as many as fit between the safe-area insets. */
  columns?: number;
  /**
   * Left edge of the first column in px (e.g. `safeArea.x`, to line up with
   * rails). Default: the columns are centred in the viewport.
   */
  inset?: number;
  /** Visible size of the grid (default the stage, 1920×1080). */
  viewportWidth?: number;
  viewportHeight?: number;
  /** Space above the first row (scrolls away with it, e.g. under a header). Default 0. */
  paddingTop?: number;
  /** y (px from the viewport top) where the focused row is held (default ≈ 0.35 rows). */
  anchor?: number;
  /** Extra rows rendered above and below (default 2). */
  buffer?: number;
  /** Called when the rendered rows come within `endThreshold` rows of the loaded end. */
  onEndReached?: () => void;
  /** Rows before the loaded end that trigger `onEndReached` (default 3). */
  endThreshold?: number;
  /**
   * The rendered index window (whole rows incl. the buffer) changed – for
   * paging by position (sparse loading) instead of `onEndReached`.
   */
  onWindowChange?: (window: IndexWindow) => void;
  /** Image URL of an item, for preloading the rows ahead in the direction of travel. */
  imageUrl?: (item: T, index: number) => string | null | undefined;
  /** Rows beyond the rendered window that are preloaded (default 1). */
  preloadRows?: number;
  /** Receives the imperative API once. */
  apiRef?: (api: GridApi) => void;
  initialIndex?: number;
  /** The grid is scrolled to the very top (e.g. show the top bar) – called on change. */
  onAtTopChange?: (atTop: boolean) => void;
  id?: string;
  onItemFocus?: (item: T | undefined, index: number, reason: FocusReason) => void;
  onSelect?: (item: T, index: number, element: HTMLElement | undefined) => void;
  onLongSelect?: (item: T, index: number, element: HTMLElement | undefined) => void;
  class?: string;
  style?: JSX.CSSProperties;
}

/** Imperative helpers of a {@link Grid}. */
export interface GridApi {
  /**
   * Focuses `index` (default: the focused column in the first row) and
   * scrolls back to the top. `false` if the grid is empty or already at the top.
   */
  scrollToTop(index?: number): boolean;
  /** The focused (or remembered) index. */
  focusedIndex(): number;
}

const WHEEL_THROTTLE_MS = 160;
/**
 * Row changes closer together than this (a held key) count as fast scrolling:
 * images then appear without their fade until the grid has been still for
 * `FAST_SCROLL_SETTLE_MS`.
 */
export const FAST_SCROLL_GAP_MS = 250;
export const FAST_SCROLL_SETTLE_MS = 300;

/**
 * Row-virtualized grid for libraries with thousands of items: a fixed pool of
 * recycled cells (whole rows), vertical translated-track scrolling with the
 * focused row held at an anchor, skeletons for unloaded indices, and
 * `onEndReached` for paging. Logical rects (row/column × pitch).
 */
export function Grid<T>(props: GridProps<T>): JSX.Element {
  const inputMode = useInputMode();
  const itemWidth = (): number => props.itemWidth ?? tile.posterWidth;
  const itemHeight = (): number => props.itemHeight ?? tile.posterHeight;
  const gapX = (): number => props.gapX ?? tile.gap;
  const pitchX = (): number => itemWidth() + gapX();
  const cellHeight = (): number => itemHeight() + tile.metaHeight;
  const pitchY = (): number => cellHeight() + (props.gapY ?? 24);
  const viewportWidth = (): number => props.viewportWidth ?? stage.width;
  const columns = (): number =>
    props.columns ?? gridColumns(viewportWidth() - 2 * safeArea.x, itemWidth(), gapX());
  const count = (): number => Math.max(props.count ?? 0, props.items.length);
  const buffer = (): number => props.buffer ?? 2;
  /** Left edge of column 0: `inset`, else the grid is centred on the stage. */
  const leadingX = (): number =>
    props.inset ?? Math.round((viewportWidth() - (columns() * pitchX() - gapX())) / 2);

  const rowMetrics = createMemo<AxisMetrics>(() => ({
    count: gridRows(count(), columns()),
    pitch: pitchY(),
    size: cellHeight(),
    viewport: props.viewportHeight ?? stage.height,
    leading: props.paddingTop ?? 0,
    trailing: safeArea.y,
  }));
  const anchor = (): number => props.anchor ?? Math.round(pitchY() * 0.35);
  const rowOffset = (row: number): number => {
    const m = rowMetrics();
    // The first row (and the header above it) stays put; every other row is
    // held at the anchor.
    return row <= 0 ? 0 : anchoredOffset(m, row, anchor() - m.leading);
  };

  let focusedIndex = untrack(() => props.initialIndex) ?? 0;
  const initial = untrack(() => rowOffset(Math.floor(focusedIndex / columns())));
  const scroller = createAxisScroller({ axis: 'y', initial });
  const [target, setTarget] = createSignal(initial);
  const [lag, updateLag] = createLag(scroller);

  const scrollTo = (offset: number, animate: boolean): void => {
    const m = rowMetrics();
    const next = clamp(offset, 0, maxOffset(m));
    scroller.to(next, animate);
    batch(() => {
      updateLag(buffer() * m.pitch);
      setTarget(next);
    });
  };

  const atTop = createMemo(() => target() <= 0);
  createEffect(
    on(atTop, (top) => {
      props.onAtTopChange?.(top);
    }),
  );

  createEffect(
    on(
      rowMetrics,
      (m) => {
        if (target() > maxOffset(m)) scrollTo(maxOffset(m), false);
      },
      { defer: true },
    ),
  );

  const rowWindow = createMemo(() => renderWindow(rowMetrics(), target(), buffer(), lag()));
  const indexWindow = createMemo(
    () => gridIndexWindow(rowWindow(), columns(), count()),
    { first: 0, last: -1 },
    { equals: (a, b) => a.first === b.first && a.last === b.last },
  );
  const pool = createMemo(() => Math.min(count(), poolSize(rowMetrics(), buffer()) * columns()));
  const slots = createMemo(() => Array.from({ length: pool() }, (_, i) => i));

  createEffect(
    on(indexWindow, (w) => {
      props.onWindowChange?.(w);
    }),
  );

  // Speculative preloads of the rows ahead, one batch at a time: a new step
  // aborts the previous batch, so stale low-priority loads never hold the
  // loader's slots.
  let preloads: AbortController | undefined;
  onCleanup(() => {
    preloads?.abort();
  });
  const preload = (dir: number): void => {
    const url = props.imageUrl;
    if (!url || dir === 0) return;
    preloads?.abort();
    const controller = new AbortController();
    preloads = controller;
    const w = indexWindow();
    const ahead = (props.preloadRows ?? 1) * columns();
    for (let k = 1; k <= ahead; k++) {
      const i = dir > 0 ? w.last + k : w.first - k;
      const item = props.items[i];
      if (item === undefined) continue;
      const src = url(item, i);
      if (src) imagePreloader.preload(src, { signal: controller.signal });
    }
  };

  // Paging: once per loaded length.
  let endFiredAt = -1;
  createEffect(() => {
    const loaded = props.items.length;
    const last = indexWindow().last;
    const threshold = (props.endThreshold ?? 3) * columns();
    if (last >= loaded - threshold && endFiredAt !== loaded) {
      endFiredAt = loaded;
      untrack(() => props.onEndReached?.());
    }
  });

  let root: HTMLElement | undefined;
  const origin = createOriginReader(() => root);
  const rect = (index: number): Rect | null => {
    const o = origin();
    if (!o) return null;
    const c = index % columns();
    const r = Math.floor(index / columns());
    const x = leadingX() + c * pitchX();
    const y = rowMetrics().leading + r * pitchY() - target();
    return {
      left: o.left + x * o.scale,
      top: o.top + y * o.scale,
      right: o.left + (x + itemWidth()) * o.scale,
      bottom: o.top + (y + itemHeight()) * o.scale,
    };
  };

  const hit = (leaf: FocusLeaf): [T, number] | null => {
    const i = leaf.index ?? -1;
    const item = props.items[i];
    return item === undefined ? null : [item, i];
  };

  let lastWheel = -Infinity;
  const [fast, setFast] = createSignal(false);
  const fadeAllowed = (): boolean => !fast();
  let lastRowMove = -Infinity;
  let fastTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    clearTimeout(fastTimer);
  });
  const noteRowMove = (): void => {
    const now = performance.now();
    if (now - lastRowMove < FAST_SCROLL_GAP_MS) setFast(true);
    lastRowMove = now;
    clearTimeout(fastTimer);
    fastTimer = setTimeout(() => {
      setFast(false);
    }, FAST_SCROLL_SETTLE_MS);
  };
  const group = createFocusGroup({
    get id() {
      return props.id;
    },
    orientation: 'grid',
    columns,
    count,
    disabled: () => count() === 0,
    preferredChild: focusedIndex,
    onChildFocus: (index, _child, reason) => {
      const previousRow = Math.floor(focusedIndex / columns());
      focusedIndex = index;
      props.onItemFocus?.(props.items[index], index, reason);
      const row = Math.floor(index / columns());
      const m = rowMetrics();
      if (reason === 'navigation') {
        if (row !== previousRow) noteRowMove();
        scrollTo(rowOffset(row), true);
        preload(Math.sign(row - previousRow));
      } else if (reason === 'restore') {
        if (inputMode() !== 'pointer' && !isFullyVisible(m, row, target())) {
          scrollTo(rowOffset(row), false);
        }
      } else if (reason === 'programmatic' && !isFullyVisible(m, row, target())) {
        scrollTo(rowOffset(row), true);
      }
    },
    onRevealIndex: (index) => {
      scrollTo(rowOffset(Math.floor(index / columns())), true);
    },
    visibleRange: () => {
      const rows = visibleWindow(rowMetrics(), target());
      const w = gridIndexWindow(rows, columns(), count());
      return w.last >= w.first ? w : null;
    },
    onWheel: (input) => {
      if (input.deltaY === 0 || Math.abs(input.deltaY) < Math.abs(input.deltaX)) return false;
      const now = performance.now();
      if (now - lastWheel >= WHEEL_THROTTLE_MS) {
        lastWheel = now;
        const next = focusedIndex + Math.sign(input.deltaY) * columns();
        // Scrolls like a D-pad step: back on the first row the grid returns to
        // the top, so the header above it (top bar, filters) shows again.
        if (next >= 0 && next < count() && group.focusIndex(next)) {
          scrollTo(rowOffset(Math.floor(next / columns())), true);
        }
      }
      return true;
    },
    get onSelect() {
      const handler = props.onSelect;
      return handler
        ? // eslint-disable-next-line solid/reactivity -- read live by the focus engine on OK
          (leaf: FocusLeaf) => {
            const h = hit(leaf);
            if (h) handler(h[0], h[1], getElement(leaf) as HTMLElement | undefined);
          }
        : undefined;
    },
    get onLongSelect() {
      const handler = props.onLongSelect;
      return handler
        ? // eslint-disable-next-line solid/reactivity -- read live by the focus engine on OK
          (leaf: FocusLeaf) => {
            const h = hit(leaf);
            if (h) handler(h[0], h[1], getElement(leaf) as HTMLElement | undefined);
          }
        : undefined;
    },
  });

  // eslint-disable-next-line solid/reactivity -- handed out once, like a ref
  props.apiRef?.({
    scrollToTop: (index) => {
      if (count() === 0) return false;
      const target = clamp(index ?? focusedIndex % columns(), 0, count() - 1);
      if (untrack(atTop) && focusedIndex === target) return false;
      if (!group.focusIndex(target)) return false;
      // Row 0 may already be visible below the anchor: scroll all the way up.
      scrollTo(0, true);
      return true;
    },
    focusedIndex: () => focusedIndex,
  });

  return (
    <div
      ref={(el) => {
        root = el;
        group.ref(el);
      }}
      class={cx('cf-grid', props.class)}
      style={{ height: `${String(rowMetrics().viewport)}px`, ...props.style }}
    >
      <div
        ref={(el) => {
          scroller.attach(el);
        }}
        class="cf-grid__track"
      >
        <CollectionItemContext.Provider value={{ rect }}>
          <ArtworkFadeProvider value={fadeAllowed}>
            <group.Provider>
              <Index each={slots()}>
                {(_, slot) => {
                  const index = createMemo(() => slotIndex(slot, indexWindow().first, pool()));
                  const item = (): T | undefined => props.items[index()];
                  const x = (): number => leadingX() + (index() % columns()) * pitchX();
                  const y = (): number =>
                    rowMetrics().leading + Math.floor(index() / columns()) * pitchY();
                  return (
                    <Show when={index() < count()}>
                      <div
                        class="cf-grid__cell"
                        style={{ transform: `translate(${String(x())}px, ${String(y())}px)` }}
                      >
                        {props.renderItem(item, index)}
                      </div>
                    </Show>
                  );
                }}
              </Index>
            </group.Provider>
          </ArtworkFadeProvider>
        </CollectionItemContext.Provider>
      </div>
    </div>
  );
}
