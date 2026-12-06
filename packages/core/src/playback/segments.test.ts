import { describe, expect, it } from 'vitest';
import { createUserSession } from '../session';
import { createMockFetch, json, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { TICKS_PER_SECOND } from '../util/ticks';
import {
  activeSegment,
  createSkipOfferTracker,
  getMediaSegments,
  toMediaSegments,
  type MediaSegment,
} from './segments';

const T = TICKS_PER_SECOND;

function seg(type: MediaSegment['type'], start: number, end: number): MediaSegment {
  return { id: `${type}-${start}`, itemId: 'ep1', type, startSeconds: start, endSeconds: end };
}

describe('media segments', () => {
  it('maps DTOs to seconds, drops invalid ones and sorts', () => {
    expect(
      toMediaSegments([
        { Id: 'b', ItemId: 'i', Type: 'Outro', StartTicks: 1300 * T, EndTicks: 1400 * T },
        { Id: 'a', ItemId: 'i', Type: 'Intro', StartTicks: 10 * T, EndTicks: 70 * T },
        { Id: 'x', ItemId: 'i', Type: 'Recap', StartTicks: 5 * T, EndTicks: 5 * T },
        { Id: 'y', ItemId: 'i', StartTicks: 0, EndTicks: 10 * T },
      ]),
    ).toEqual([
      { id: 'a', itemId: 'i', type: 'Intro', startSeconds: 10, endSeconds: 70 },
      { id: 'b', itemId: 'i', type: 'Outro', startSeconds: 1300, endSeconds: 1400 },
    ]);
    expect(toMediaSegments(undefined)).toEqual([]);
  });

  it('queries /MediaSegments/{itemId}', async () => {
    const mock = createMockFetch().on('GET', '/MediaSegments/ep1', {
      Items: [{ Id: 'a', ItemId: 'ep1', Type: 'Intro', StartTicks: 0, EndTicks: 30 * T }],
      TotalRecordCount: 1,
      StartIndex: 0,
    });
    const session = createUserSession(
      {
        id: 's:u',
        server: { id: 's', name: 'S', address: 'http://jf', version: '10.11.0' },
        user: { id: 'u', name: 'U' },
        accessToken: 'tok',
        lastUsedAt: 0,
      },
      { device: TEST_DEVICE, client: TEST_CLIENT, fetch: mock.fetch },
    );
    const list = await getMediaSegments(session, 'ep1', { types: ['Intro', 'Outro'] });
    expect(list).toEqual([
      { id: 'a', itemId: 'ep1', type: 'Intro', startSeconds: 0, endSeconds: 30 },
    ]);
    expect(mock.last('/MediaSegments/ep1')?.url.searchParams.get('includeSegmentTypes')).toBe(
      'Intro,Outro',
    );
    mock.on('GET', '/MediaSegments/none', json({}));
    expect(await getMediaSegments(session, 'none')).toEqual([]);
  });

  it('finds the active segment (start inclusive, end exclusive, last start wins)', () => {
    const list = [seg('Intro', 10, 70), seg('Commercial', 60, 90), seg('Outro', 1300, 1400)];
    expect(activeSegment(list, 9.9)).toBeUndefined();
    expect(activeSegment(list, 10)?.type).toBe('Intro');
    expect(activeSegment(list, 65)?.type).toBe('Commercial');
    expect(activeSegment(list, 90)).toBeUndefined();
    expect(activeSegment(list, 1399)?.type).toBe('Outro');
    expect(activeSegment([], 5)).toBeUndefined();
  });
});

describe('skip offer tracker', () => {
  const intro = seg('Intro', 10, 70);

  it('offers from the segment start and hides after the visible time', () => {
    const tracker = createSkipOfferTracker([intro], { visibleSeconds: 8 });
    expect(tracker.update(5)).toBeUndefined();
    expect(tracker.update(10)).toMatchObject({
      segment: intro,
      targetSeconds: 70,
      hideAtSeconds: 18,
    });
    expect(tracker.update(17.9)).toBeDefined();
    expect(tracker.update(18)).toBeUndefined();
    // Ignored: not offered again while playing on.
    expect(tracker.update(30)).toBeUndefined();
  });

  it('hides at the segment end when it is shorter than the visible time', () => {
    const tracker = createSkipOfferTracker([seg('Recap', 0, 6)], { visibleSeconds: 8 });
    expect(tracker.update(0)?.hideAtSeconds).toBe(6);
    expect(tracker.update(6)).toBeUndefined();
  });

  it('does not offer again after skip or dismiss, but after rewinding into the segment', () => {
    const tracker = createSkipOfferTracker([intro]);
    tracker.update(12);
    expect(tracker.accept()).toBe(70);
    expect(tracker.offer).toBeUndefined();
    expect(tracker.update(70)).toBeUndefined();
    // Rewind into the intro: offered again.
    expect(tracker.update(20)?.shownAtSeconds).toBe(20);
    expect(tracker.dismiss()).toBe(true);
    expect(tracker.update(21)).toBeUndefined();
    expect(tracker.dismiss()).toBe(false);
    // Small backwards jitter (< 1 s) is not a rewind.
    expect(tracker.update(20.5)).toBeUndefined();
    // Rewind to before the segment, then play into it again.
    expect(tracker.update(2)).toBeUndefined();
    expect(tracker.update(10)).toBeDefined();
  });

  it('ignores short segments, other types and offers with too little left', () => {
    const tracker = createSkipOfferTracker(
      [seg('Intro', 0, 2), seg('Unknown', 10, 40), seg('Outro', 100, 130)],
      { minDurationSeconds: 3, minRemainingSeconds: 2 },
    );
    expect(tracker.update(1)).toBeUndefined();
    expect(tracker.update(15)).toBeUndefined();
    expect(tracker.update(128.5)).toBeUndefined();
    tracker.reset([seg('Preview', 0, 30)]);
    expect(tracker.update(0)?.segment.type).toBe('Preview');
    expect(tracker.accept()).toBe(30);
    expect(tracker.accept()).toBeUndefined();
  });
});
