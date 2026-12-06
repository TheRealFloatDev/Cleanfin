import { describe, expect, it } from 'vitest';
import { stageScale } from './Stage';

describe('stageScale', () => {
  it('is 1 at 1080p', () => {
    expect(stageScale(1920, 1080)).toBe(1);
  });

  it('fits 4K and letterboxes other aspect ratios', () => {
    expect(stageScale(3840, 2160)).toBe(2);
    expect(stageScale(1280, 1024)).toBeCloseTo(1280 / 1920);
  });
});
