import { describe, expect, it } from 'vitest';
import {
  anchoredOffset,
  fullyVisibleWindow,
  gridColumns,
  gridIndexWindow,
  gridRows,
  isFullyVisible,
  itemPosition,
  maxOffset,
  poolSize,
  prefixOffsets,
  renderWindow,
  sectionWindow,
  slotIndex,
  visibleWindow,
  type AxisMetrics,
} from './virtual';

/** Poster rail: 248 px tiles, 40 px gap, 90 px inset, 1920 px viewport. */
const rail = (count: number): AxisMetrics => ({
  count,
  pitch: 288,
  size: 248,
  viewport: 1920,
  leading: 90,
});

describe('maxOffset', () => {
  it('is 0 for rows that fit', () => {
    expect(maxOffset(rail(0))).toBe(0);
    expect(maxOffset(rail(6))).toBe(0); // 90 + 5*288 + 248 + 90 = 1868 ≤ 1920
  });

  it('ends the last tile one inset before the viewport end', () => {
    const m = rail(60);
    const end = m.leading + 59 * m.pitch + m.size + m.leading;
    expect(maxOffset(m)).toBe(end - 1920);
    expect(itemPosition(m, 59, maxOffset(m)) + m.size).toBe(1920 - m.leading);
  });

  it('honours a separate trailing padding', () => {
    expect(maxOffset({ ...rail(60), trailing: 0 })).toBe(maxOffset(rail(60)) - 90);
  });
});

describe('anchoredOffset', () => {
  const m = rail(60);

  it('holds the focused tile at the inset (anchor 0)', () => {
    expect(anchoredOffset(m, 0)).toBe(0);
    expect(anchoredOffset(m, 1)).toBe(288);
    expect(itemPosition(m, 10, anchoredOffset(m, 10))).toBe(m.leading);
  });

  it('respects an anchor further right', () => {
    expect(anchoredOffset(m, 3, 288)).toBe(2 * 288);
    expect(itemPosition(m, 3, anchoredOffset(m, 3, 288))).toBe(m.leading + 288);
  });

  it('never scrolls before the start (no hole on the left)', () => {
    expect(anchoredOffset(m, 0, 500)).toBe(0);
    expect(anchoredOffset(m, 1, 500)).toBe(0);
  });

  it('runs out at the end instead of scrolling past the last tile', () => {
    const max = maxOffset(m);
    expect(anchoredOffset(m, 59)).toBe(max);
    expect(anchoredOffset(m, 58)).toBe(max);
    // max = 15500: tile 53 (15264) still scrolls freely, tile 54 (15552) does not.
    expect(anchoredOffset(m, 53)).toBe(53 * 288);
    expect(anchoredOffset(m, 54)).toBe(max);
  });

  it('is 0 for short rows', () => {
    expect(anchoredOffset(rail(4), 3)).toBe(0);
  });
});

describe('windows', () => {
  const m = rail(60);

  it('visibleWindow includes partially visible tiles', () => {
    expect(visibleWindow(m, 0)).toEqual({ first: 0, last: 6 }); // tile 6 starts at 1818
    expect(visibleWindow(m, 288)).toEqual({ first: 0, last: 7 }); // tile 0 ends at 50
    expect(visibleWindow(m, 338)).toEqual({ first: 1, last: 7 }); // tile 0 ends exactly at 0
  });

  it('fullyVisibleWindow excludes cut tiles', () => {
    expect(fullyVisibleWindow(m, 0)).toEqual({ first: 0, last: 5 });
    expect(fullyVisibleWindow(m, 288)).toEqual({ first: 1, last: 6 });
    expect(isFullyVisible(m, 6, 0)).toBe(false);
    expect(isFullyVisible(m, 5, 0)).toBe(true);
    expect(isFullyVisible(m, 0, 288)).toBe(false);
  });

  it('handles empty collections', () => {
    expect(visibleWindow(rail(0), 0)).toEqual({ first: 0, last: -1 });
    expect(fullyVisibleWindow(rail(0), 0)).toEqual({ first: 0, last: -1 });
    expect(renderWindow(rail(0), 0, 3)).toEqual({ first: 0, last: -1 });
  });

  it('poolSize is constant and capped by the count', () => {
    expect(poolSize(m, 3)).toBe(Math.ceil(1920 / 288) + 1 + 6);
    expect(poolSize(rail(4), 3)).toBe(4);
  });

  it('renderWindow always spans exactly poolSize items', () => {
    const pool = poolSize(m, 3);
    for (let i = 0; i < 60; i++) {
      const w = renderWindow(m, anchoredOffset(m, i), 3);
      expect(w.last - w.first + 1).toBe(pool);
      expect(w.first).toBeGreaterThanOrEqual(0);
      expect(w.last).toBeLessThanOrEqual(59);
      const v = visibleWindow(m, anchoredOffset(m, i));
      expect(w.first).toBeLessThanOrEqual(v.first);
      expect(w.last).toBeGreaterThanOrEqual(v.last);
    }
  });

  it('renderWindow covers the content still trailing a running animation (lag)', () => {
    const offset = anchoredOffset(m, 20);
    // The track is still 3 tiles behind (content further left = smaller offset).
    const w = renderWindow(m, offset, 3, -3 * 288);
    expect(w.first).toBeLessThanOrEqual(visibleWindow(m, offset - 3 * 288).first);
    expect(w.last).toBeGreaterThanOrEqual(visibleWindow(m, offset).last);
  });

  it('slotIndex reassigns exactly one slot when the window moves by one', () => {
    const pool = 14;
    const before = Array.from({ length: pool }, (_, s) => slotIndex(s, 10, pool));
    const after = Array.from({ length: pool }, (_, s) => slotIndex(s, 11, pool));
    expect([...before].sort((a, b) => a - b)).toEqual(
      Array.from({ length: pool }, (_, i) => 10 + i),
    );
    expect([...after].sort((a, b) => a - b)).toEqual(
      Array.from({ length: pool }, (_, i) => 11 + i),
    );
    const changed = before.filter((v, s) => after[s] !== v);
    expect(changed).toEqual([10]);
    expect(after[10 % pool]).toBe(24);
    expect(slotIndex(0, 0, 0)).toBe(-1);
  });
});

describe('grid helpers', () => {
  it('computes columns, rows and index windows', () => {
    expect(gridColumns(1740, 248, 40)).toBe(6);
    expect(gridColumns(100, 248, 40)).toBe(1);
    expect(gridRows(2000, 6)).toBe(334);
    expect(gridRows(0, 6)).toBe(0);
    expect(gridIndexWindow({ first: 2, last: 4 }, 6, 2000)).toEqual({ first: 12, last: 29 });
    expect(gridIndexWindow({ first: 332, last: 333 }, 6, 2000)).toEqual({
      first: 1992,
      last: 1999,
    });
    expect(gridIndexWindow({ first: 1, last: 0 }, 6, 10)).toEqual({ first: 0, last: -1 });
  });
});

describe('sections', () => {
  const starts = prefixOffsets([700, 480, 480, 380, 480]);

  it('prefixOffsets returns starts and the total', () => {
    expect(starts).toEqual([0, 700, 1180, 1660, 2040, 2520]);
  });

  it('sectionWindow selects intersecting sections with overscan', () => {
    expect(sectionWindow(starts, 0, 1080, 0, 0)).toEqual({ first: 0, last: 1 });
    expect(sectionWindow(starts, 700, 1080, 0, 0)).toEqual({ first: 1, last: 3 });
    expect(sectionWindow(starts, 700, 1080, 400, 400)).toEqual({ first: 0, last: 4 });
    expect(sectionWindow(starts, 5000, 1080, 0, 0)).toEqual({ first: 4, last: 4 });
    expect(sectionWindow([0], 0, 1080, 0, 0)).toEqual({ first: 0, last: -1 });
  });
});
