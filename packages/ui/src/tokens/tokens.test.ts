import { describe, expect, it } from 'vitest';
import tokensCss from '../styles/tokens.css?raw';
import {
  color,
  duration,
  durationReduced,
  easing,
  focus,
  fontFamily,
  fontWeight,
  radius,
  safeArea,
  shadow,
  space,
  tile,
  type,
  zIndex,
} from './tokens';

const kebab = (s: string): string => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Custom properties of the first `:root {}` block and of the reduced-motion block. */
function parseBlocks(css: string): { root: Map<string, string>; reduced: Map<string, string> } {
  const blocks = [...css.matchAll(/(:root(?:\[[^\]]+\])?)\s*\{([^}]*)\}/g)];
  const read = (body: string): Map<string, string> => {
    const map = new Map<string, string>();
    for (const m of body.matchAll(/(--cf-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      map.set(m[1] ?? '', norm(m[2] ?? ''));
    }
    return map;
  };
  const root = blocks.find((b) => b[1] === ':root');
  const reduced = blocks.find((b) => b[1]?.includes('reduced'));
  return { root: read(root?.[2] ?? ''), reduced: read(reduced?.[2] ?? '') };
}

describe('design tokens', () => {
  const { root, reduced } = parseBlocks(tokensCss);

  const expectGroup = (
    prefix: string,
    values: Record<string, string | number>,
    unit: (v: string | number) => string,
  ): void => {
    for (const [key, value] of Object.entries(values)) {
      expect(root.get(`--cf-${prefix}-${kebab(key)}`), `${prefix}.${key}`).toBe(norm(unit(value)));
    }
  };
  const px = (v: string | number): string => `${String(v)}px`;
  const raw = (v: string | number): string => String(v);
  const ms = (v: string | number): string => `${String(v)}ms`;

  it('CSS custom properties mirror the TS constants', () => {
    expectGroup('color', color, raw);
    expectGroup('space', space, px);
    expectGroup('radius', radius, px);
    expectGroup('safe-area', safeArea, px);
    expectGroup('z', zIndex, raw);
    expectGroup('font-weight', fontWeight, raw);
    expectGroup('tile', tile, px);
    expectGroup('focus', focus, raw);
    expectGroup('duration', duration, ms);
    expectGroup('easing', easing, raw);
    expectGroup('shadow', shadow, raw);
    expect(root.get('--cf-font-family')).toBe(norm(fontFamily));
    for (const [role, t] of Object.entries(type)) {
      expect(root.get(`--cf-type-${role}-size`)).toBe(px(t.size));
      expect(root.get(`--cf-type-${role}-line`)).toBe(String(t.line));
      expect(root.get(`--cf-type-${role}-weight`)).toBe(String(t.weight));
      expect(root.get(`--cf-type-${role}-tracking`)).toBe(t.tracking);
    }
  });

  it('reduced-motion block mirrors durationReduced and disables scale', () => {
    for (const [key, value] of Object.entries(durationReduced)) {
      expect(reduced.get(`--cf-duration-${key}`)).toBe(`${String(value)}ms`);
    }
    expect(reduced.get('--cf-focus-scale')).toBe('1');
    expect(reduced.get('--cf-focus-control-scale')).toBe('1');
  });

  it('keeps all text at 24 px or more', () => {
    for (const t of Object.values(type)) expect(t.size).toBeGreaterThanOrEqual(24);
  });

  it('tile rows show a cut-off next tile at 1920 px', () => {
    const visible = 1920 - safeArea.x;
    for (const w of [tile.posterWidth, tile.landscapeWidth]) {
      const step = w + tile.gap;
      const partial = (visible - Math.floor(visible / step) * step) / w;
      expect(partial).toBeGreaterThan(0.25);
      expect(partial).toBeLessThan(0.75);
    }
    expect(tile.posterHeight / tile.posterWidth).toBeCloseTo(1.5, 5);
    expect(tile.landscapeWidth / tile.landscapeHeight).toBeCloseTo(16 / 9, 1);
  });

  it('leaves room for the focus scale between tiles', () => {
    const growth = ((focus.scale - 1) * tile.landscapeWidth) / 2;
    expect(tile.gap).toBeGreaterThan(growth * 2 + 8);
  });
});
