import { describe, expect, it } from 'vitest';
import { episode, item, userData } from '../../data/fixtures';
import { initialEpisodeIndex, initialSeasonId, seasonTitle, seriesMainAction } from './series';

const season = (n: number, unplayed = 0) =>
  item(`season-${n}`, {
    kind: 'Season',
    indexNumber: n,
    name: `Season ${n}`,
    userData: userData({ unplayedItemCount: unplayed }),
  });

describe('initialSeasonId', () => {
  const seasons = [season(0, 2), season(1), season(2, 3), season(3, 8)];

  it('selects the next episode’s season', () => {
    expect(initialSeasonId(seasons, episode('e', 3, 1))).toBe('season-3');
  });

  it('without a next episode: first regular season with unwatched episodes', () => {
    expect(initialSeasonId(seasons, null)).toBe('season-2');
    expect(initialSeasonId(seasons, undefined)).toBe('season-2');
  });

  it('ignores a next episode from an unknown season; specials only as last resort', () => {
    expect(initialSeasonId([season(1), season(2)], episode('e', 9, 1))).toBe('season-1');
    expect(initialSeasonId([season(0, 1)], null)).toBe('season-0');
    expect(initialSeasonId([], episode('e', 1, 1))).toBeUndefined();
  });
});

describe('initialEpisodeIndex', () => {
  const list = [episode('a', 2, 1), episode('b', 2, 2), episode('c', 2, 3)];
  it('pre-focuses the next episode, else the first', () => {
    expect(initialEpisodeIndex(list, list[2])).toBe(2);
    expect(initialEpisodeIndex(list, episode('x', 1, 9))).toBe(0);
    expect(initialEpisodeIndex(list, null)).toBe(0);
  });
});

describe('seriesMainAction', () => {
  it('loading until the next episode is known, none without one', () => {
    expect(seriesMainAction(undefined)).toEqual({ kind: 'loading' });
    expect(seriesMainAction(null)).toEqual({ kind: 'none' });
  });

  it('play "S2 · E4" for an unstarted episode', () => {
    expect(seriesMainAction(episode('e', 2, 4))).toEqual({ kind: 'play', season: 2, episode: 4 });
  });

  it('resume with the remaining time for a started episode', () => {
    const started = episode('e', 2, 4, {
      durationSeconds: 3000,
      userData: userData({ positionSeconds: 1200 }),
    });
    expect(seriesMainAction(started)).toEqual({
      kind: 'resume',
      season: 2,
      episode: 4,
      remainingSeconds: 1800,
    });
  });
});

describe('seasonTitle', () => {
  it('numbers, specials and named seasons', () => {
    expect(seasonTitle(season(2))).toEqual({ kind: 'number', number: 2 });
    expect(seasonTitle(season(0))).toEqual({ kind: 'specials' });
    expect(seasonTitle(item('x', { kind: 'Season', name: 'Extras' }))).toEqual({
      kind: 'name',
      name: 'Extras',
    });
  });
});
