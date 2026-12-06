import type { MediaSegment } from '@cleanfin/core';
import { describe, expect, it } from 'vitest';
import { shouldFocusSkip } from './skip';

const intro = { type: 'Intro', startSeconds: 60, endSeconds: 120 } as MediaSegment;

describe('skip button focus', () => {
  it('focuses when playback runs into the segment from its start', () => {
    expect(shouldFocusSkip({ segment: intro, shownAtSeconds: 60.2 }, 60.4)).toBe(true);
    expect(shouldFocusSkip({ segment: intro, shownAtSeconds: 61.5 }, 62)).toBe(true);
  });

  it('does not steal focus after a seek or scrub into the middle', () => {
    expect(shouldFocusSkip({ segment: intro, shownAtSeconds: 90 }, 90)).toBe(false);
    expect(shouldFocusSkip({ segment: intro, shownAtSeconds: 60 }, 60, { scrubbing: true })).toBe(
      false,
    );
    expect(shouldFocusSkip({ segment: intro, shownAtSeconds: 60 }, 60, { seeking: true })).toBe(
      false,
    );
  });

  it('does not focus an offer that has been showing for a while (e.g. after the panel closed)', () => {
    expect(shouldFocusSkip({ segment: intro, shownAtSeconds: 60 }, 64)).toBe(false);
    expect(shouldFocusSkip(undefined, 60)).toBe(false);
  });
});
