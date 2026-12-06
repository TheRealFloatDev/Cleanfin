/**
 * Pure geometry of the virtualized collections (Rail, RailList, Grid): offsets,
 * anchors, render windows and slot recycling. No DOM, no Solid – unit tested.
 *
 * Conventions: one axis, positions in stage px. Item `i` starts at
 * `leading + i * pitch` in content coordinates; the viewport shows content
 * `[offset, offset + viewport)`.
 */

export interface AxisMetrics {
  /** Number of items. */
  count: number;
  /** Distance from one item start to the next (size + gap). */
  pitch: number;
  /** Extent of one item (without the gap). */
  size: number;
  /** Visible length of the viewport. */
  viewport: number;
  /** Padding before the first item (e.g. the safe-area inset). */
  leading: number;
  /** Padding after the last item when scrolled to the end (default = leading). */
  trailing?: number;
}

export interface IndexWindow {
  /** First index (inclusive). */
  first: number;
  /** Last index (inclusive); `first - 1` when empty. */
  last: number;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Largest useful scroll offset: the last item ends `trailing` px before the viewport end. */
export function maxOffset(m: AxisMetrics): number {
  if (m.count <= 0) return 0;
  const end = m.leading + (m.count - 1) * m.pitch + m.size + (m.trailing ?? m.leading);
  return Math.max(0, end - m.viewport);
}

/**
 * Offset that puts item `index` at the anchor (`anchor` px after `leading`),
 * clamped to `[0, maxOffset]` – so the first items never leave a hole on the
 * left and the end of the row runs out cleanly instead of scrolling past it.
 */
export function anchoredOffset(m: AxisMetrics, index: number, anchor = 0): number {
  return clamp(index * m.pitch - anchor, 0, maxOffset(m));
}

/** Viewport position (stage px) of the start of item `index` at `offset`. */
export function itemPosition(m: AxisMetrics, index: number, offset: number): number {
  return m.leading + index * m.pitch - offset;
}

/** Items that intersect the viewport at `offset` (partially visible ones included). */
export function visibleWindow(m: AxisMetrics, offset: number): IndexWindow {
  if (m.count <= 0) return { first: 0, last: -1 };
  // start + size > 0  ⇔  i > (offset - leading - size) / pitch
  const first = clamp(Math.floor((offset - m.leading - m.size) / m.pitch) + 1, 0, m.count - 1);
  // start < viewport  ⇔  i < (offset + viewport - leading) / pitch
  const last = clamp(Math.ceil((offset + m.viewport - m.leading) / m.pitch) - 1, 0, m.count - 1);
  return { first, last: Math.max(first, last) };
}

/** Items completely inside `[0, viewport]` at `offset`. */
export function fullyVisibleWindow(m: AxisMetrics, offset: number): IndexWindow {
  if (m.count <= 0) return { first: 0, last: -1 };
  // `+ 0` turns a `-0` from `Math.ceil(-0.x)` into `0`.
  const first = clamp(Math.ceil((offset - m.leading) / m.pitch), 0, m.count) + 0;
  const last = clamp(
    Math.floor((offset + m.viewport - m.leading - m.size) / m.pitch),
    -1,
    m.count - 1,
  );
  return { first, last };
}

export function isFullyVisible(m: AxisMetrics, index: number, offset: number): boolean {
  const start = itemPosition(m, index, offset);
  return start >= -0.5 && start + m.size <= m.viewport + 0.5;
}

/** Number of recycled slots: everything that can be visible at once plus `buffer` on each side. */
export function poolSize(m: AxisMetrics, buffer: number): number {
  const visible = Math.ceil(m.viewport / m.pitch) + 1;
  return Math.max(0, Math.min(m.count, visible + 2 * buffer));
}

/**
 * Indices to render: a fixed-size window (`poolSize`) around the viewport. The
 * window covers the range between `offset` and `offset + lag` (`lag` = how far
 * the running scroll animation still trails the target; negative = the
 * content is still left of/above the target), then is filled up with `buffer`
 * items on both sides – always exactly `poolSize` items, so the DOM node count
 * stays constant.
 */
export function renderWindow(m: AxisMetrics, offset: number, buffer: number, lag = 0): IndexWindow {
  const size = poolSize(m, buffer);
  if (size <= 0) return { first: 0, last: -1 };
  const from = visibleWindow(m, Math.min(offset, offset + lag));
  const to = visibleWindow(m, Math.max(offset, offset + lag));
  const span = to.last - from.first + 1;
  // Centre the spare slots around the covered span; favour the side the
  // content is coming from (`lag`) only through the span itself.
  const spare = Math.max(0, size - span);
  let first = from.first - Math.floor(spare / 2);
  first = clamp(first, 0, Math.max(0, m.count - size));
  return { first, last: first + size - 1 };
}

/**
 * Slot recycling: with a window of `pool` consecutive indices starting at
 * `first`, slot `slot` shows the one index `i` in the window with
 * `i % pool === slot`. Moving the window by one item re-assigns exactly one
 * slot; all other slots keep their index (and their DOM).
 */
export function slotIndex(slot: number, first: number, pool: number): number {
  if (pool <= 0) return -1;
  return first + ((((slot - first) % pool) + pool) % pool);
}

// ---------------------------------------------------------------------------
// Grid
// ---------------------------------------------------------------------------

/** Number of columns that fit: `floor((available + gap) / (tile + gap))`, at least 1. */
export function gridColumns(available: number, tileWidth: number, gap: number): number {
  return Math.max(1, Math.floor((available + gap) / (tileWidth + gap)));
}

export function gridRows(count: number, columns: number): number {
  return columns <= 0 ? 0 : Math.ceil(count / columns);
}

/**
 * Index window of a row-virtualized grid: whole rows from `rows.first` to
 * `rows.last`, aligned to `columns`. The last row may be partial.
 */
export function gridIndexWindow(rows: IndexWindow, columns: number, count: number): IndexWindow {
  if (rows.last < rows.first) return { first: 0, last: -1 };
  const first = rows.first * columns;
  const last = Math.min(count - 1, (rows.last + 1) * columns - 1);
  return { first, last };
}

// ---------------------------------------------------------------------------
// Variable-size sections (RailList)
// ---------------------------------------------------------------------------

/** Start position of every section plus the total length (prefix sums). */
export function prefixOffsets(sizes: readonly number[]): number[] {
  const out = new Array<number>(sizes.length + 1);
  out[0] = 0;
  for (let i = 0; i < sizes.length; i++) out[i + 1] = (out[i] ?? 0) + (sizes[i] ?? 0);
  return out;
}

/**
 * Sections intersecting `[offset - before, offset + viewport + after]`
 * (`starts` from `prefixOffsets`).
 */
export function sectionWindow(
  starts: readonly number[],
  offset: number,
  viewport: number,
  before: number,
  after: number,
): IndexWindow {
  const n = starts.length - 1;
  if (n <= 0) return { first: 0, last: -1 };
  const lo = offset - before;
  const hi = offset + viewport + after;
  let first = 0;
  while (first < n - 1 && (starts[first + 1] ?? 0) <= lo) first++;
  let last = first;
  while (last < n - 1 && (starts[last + 1] ?? 0) < hi) last++;
  return { first, last };
}
