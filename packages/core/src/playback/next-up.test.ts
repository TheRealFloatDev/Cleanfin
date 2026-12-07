import { describe, expect, it } from 'vitest';
import type { BaseItemDto } from '../api/dto';
import { toMediaItem } from '../library/mapping';
import type { MediaItem } from '../library/types';
import { createUserSession } from '../session';
import { createMockFetch, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import {
  createNextUpCardTracker,
  getEpisodeAfter,
  nextUpStartSeconds,
  pickNextEpisode,
  shouldAskStillWatching,
} from './next-up';
import type { MediaSegment } from './segments';

function episodeDto(id: string, season: number, index: number): BaseItemDto {
  return {
    Id: id,
    Type: 'Episode',
    MediaType: 'Video',
    SeriesId: 'series',
    ParentIndexNumber: season,
    IndexNumber: index,
    Name: id,
  };
}

const ep = (id: string, season: number, index: number): MediaItem =>
  toMediaItem(episodeDto(id, season, index), 'srv');

const outro = (start: number, end: number): MediaSegment => ({
  id: 'o',
  itemId: 'i',
  type: 'Outro',
  startSeconds: start,
  endSeconds: end,
});

describe('next episode', () => {
  const list = [ep('s1e9', 1, 9), ep('s1e10', 1, 10), ep('sp1', 0, 1), ep('s2e1', 2, 1)];

  it('crosses season boundaries and ends after the last episode', () => {
    expect(pickNextEpisode(list, 's1e9')?.id).toBe('s1e10');
    expect(pickNextEpisode(list, 'sp1')?.id).toBe('s2e1');
    expect(pickNextEpisode(list, 's2e1')).toBeUndefined();
    expect(pickNextEpisode(list, 'unknown')).toBeUndefined();
  });

  it('follows inline specials by default, skips them on request (not when watching one)', () => {
    expect(pickNextEpisode(list, 's1e10')?.id).toBe('sp1');
    expect(pickNextEpisode(list, 's1e10', { skipSpecials: true })?.id).toBe('s2e1');
    const specials = [ep('sp1', 0, 1), ep('sp2', 0, 2), ep('s1e1', 1, 1)];
    expect(pickNextEpisode(specials, 'sp1', { skipSpecials: true })?.id).toBe('sp2');
  });

  it('queries the episodes from the current one on', async () => {
    const mock = createMockFetch().on('GET', '/Shows/series/Episodes', {
      Items: [episodeDto('s1e10', 1, 10), episodeDto('s2e1', 2, 1)],
      TotalRecordCount: 2,
    });
    const session = createUserSession(
      {
        id: 's:u',
        server: { id: 'srv', name: 'S', address: 'http://jf', version: '10.11.0' },
        user: { id: 'u', name: 'U' },
        accessToken: 'tok',
        lastUsedAt: 0,
      },
      { device: TEST_DEVICE, client: TEST_CLIENT, fetch: mock.fetch },
    );
    const next = await getEpisodeAfter(session, ep('s1e10', 1, 10));
    expect(next?.id).toBe('s2e1');
    const query = mock.last('/Shows/series/Episodes')?.url.searchParams;
    expect(query?.get('startItemId')).toBe('s1e10');
    expect(query?.get('isMissing')).toBe('false');
    expect(query?.get('userId')).toBe('u');
    // Movies have no next episode (no request).
    const count = mock.requests.length;
    expect(
      await getEpisodeAfter(session, { id: 'm', kind: 'Movie', seriesId: undefined }),
    ).toBeUndefined();
    expect(mock.requests.length).toBe(count);
  });
});

describe('next-up timing', () => {
  it('starts at the outro, else a fixed time before the end', () => {
    expect(nextUpStartSeconds(1400, [outro(1300, 1400)])).toBe(1300);
    expect(nextUpStartSeconds(1400, [])).toBe(1370);
    expect(nextUpStartSeconds(1400, [], { secondsBeforeEnd: 45 })).toBe(1355);
    // Outro in the first half is ignored (mis-detected credits).
    expect(nextUpStartSeconds(1400, [outro(300, 400)])).toBe(1370);
    // The last of several outros.
    expect(nextUpStartSeconds(1400, [outro(800, 900), outro(1250, 1350)])).toBe(1250);
    expect(nextUpStartSeconds(undefined, [])).toBeUndefined();
    expect(nextUpStartSeconds(20, [])).toBe(0);
  });

  it('runs the countdown on playback time and reports due', () => {
    const card = createNextUpCardTracker({
      startSeconds: 100,
      countdownSeconds: 10,
      countdown: true,
    });
    expect(card.update(99).visible).toBe(false);
    expect(card.update(100)).toEqual({ visible: true, remainingSeconds: 10, due: false });
    // Paused: same position, same remaining time.
    expect(card.update(100).remainingSeconds).toBe(10);
    card.update(102);
    expect(card.update(104).remainingSeconds).toBe(6);
    card.update(107);
    expect(card.update(110)).toEqual({ visible: true, remainingSeconds: 0, due: true });
  });

  it('restarts the countdown after a jump (seek inside the credits)', () => {
    const card = createNextUpCardTracker({ startSeconds: 100, countdown: true });
    for (let t = 100; t <= 103; t++) card.update(t);
    expect(card.state.remainingSeconds).toBe(7);
    // Seek forward to a post-credit scene: no autoplay, a fresh countdown.
    expect(card.update(230)).toEqual({ visible: true, remainingSeconds: 10, due: false });
    for (let t = 231; t <= 239; t++) card.update(t);
    expect(card.update(240).due).toBe(true);
    // Larger steps count as continuous with a higher threshold.
    const coarse = createNextUpCardTracker({
      startSeconds: 100,
      countdown: true,
      maxStepSeconds: 10,
    });
    coarse.update(100);
    expect(coarse.update(105).remainingSeconds).toBe(5);
  });

  it('can be dismissed until the position goes back before the start', () => {
    const card = createNextUpCardTracker({ startSeconds: 100, countdown: true });
    card.update(101);
    card.dismiss();
    expect(card.state.visible).toBe(false);
    expect(card.update(120).visible).toBe(false);
    expect(card.update(50).visible).toBe(false);
    expect(card.update(105)).toEqual({ visible: true, remainingSeconds: 10, due: false });
  });

  it('shows the card without countdown when disabled and restarts it when enabled', () => {
    const card = createNextUpCardTracker({ startSeconds: 100, countdown: false });
    expect(card.update(105)).toEqual({ visible: true, remainingSeconds: undefined, due: false });
    card.setCountdown(true);
    expect(card.state.remainingSeconds).toBe(10);
    for (let t = 106; t < 115; t++) card.update(t);
    expect(card.update(115).due).toBe(true);
  });

  it('asks "still watching?" after the limit of auto-started episodes', () => {
    expect(shouldAskStillWatching(2, 3)).toBe(false);
    expect(shouldAskStillWatching(3, 3)).toBe(true);
    expect(shouldAskStillWatching(99, 0)).toBe(false);
  });
});
