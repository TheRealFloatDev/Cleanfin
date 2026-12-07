import { describe, expect, it } from 'vitest';
import { episode, item } from '../../data/fixtures';
import {
  buildGroups,
  focusAfterUpdate,
  foldText,
  groupKind,
  hitAction,
  matchScore,
  normalizeQuery,
  searchRequest,
} from './results';

describe('search query', () => {
  it('normalizes whitespace', () => {
    expect(normalizeQuery('  the   night ')).toBe('the night');
    expect(normalizeQuery('\t')).toBe('');
  });

  it('asks for a prefix with one character and full text from two', () => {
    expect(searchRequest('')).toBeNull();
    expect(searchRequest('m')).toEqual({ nameStartsWith: 'm' });
    expect(searchRequest('ä')).toEqual({ nameStartsWith: 'ä' });
    expect(searchRequest('ma')).toEqual({ searchTerm: 'ma' });
    // One user-visible character, two UTF-16 units: still a prefix query.
    expect(searchRequest('😀')).toEqual({ nameStartsWith: '😀' });
  });

  it('folds case and diacritics', () => {
    expect(foldText('Amélie')).toBe('amelie');
    expect(matchScore('amelie', 'Amélie')).toBe(100);
  });

  it('scores exact > prefix > word prefix > contains > other field', () => {
    expect(matchScore('night', 'Night')).toBe(100);
    expect(matchScore('night', 'Nightcrawler')).toBe(80);
    expect(matchScore('night', 'Alone in the Night')).toBe(60);
    expect(matchScore('night', 'Midnight Run')).toBe(40);
    expect(matchScore('night', 'La Notte')).toBe(20);
  });
});

describe('result groups', () => {
  it('omits empty groups and puts the group with the best match first', () => {
    const groups = buildGroups('dune', {
      movies: [item('m1', { name: 'Dunes of Mars' })],
      shows: [item('s1', { kind: 'Series', name: 'Dune' })],
      episodes: [],
      collections: undefined,
    });
    expect(groups.map((g) => g.key)).toEqual(['shows', 'movies']);
  });

  it('keeps the default order on equal matches; episodes yield to titles', () => {
    const groups = buildGroups('night', {
      episodes: [episode('e1', 1, 1, { name: 'Night' })],
      collections: [item('c1', { kind: 'BoxSet', name: 'Night' })],
      movies: [item('m1', { name: 'Night' })],
    });
    expect(groups.map((g) => g.key)).toEqual(['movies', 'collections', 'episodes']);
  });

  it('sorts hits by match quality, stable otherwise; episodes also match their show', () => {
    const [movies] = buildGroups('alien', {
      movies: [
        item('a', { name: 'The Alienist' }),
        item('b', { name: 'Alien' }),
        item('c', { name: 'Aliens' }),
        item('d', { name: 'Alien Nation' }),
      ],
    });
    expect(movies?.items.map((i) => i.id)).toEqual(['b', 'c', 'd', 'a']);
    const [episodes] = buildGroups('pioneer', {
      episodes: [episode('e1', 1, 3, { name: 'Alone', seriesName: 'Pioneer One' })],
    });
    expect(episodes?.score).toBeGreaterThan(70);
  });

  it('shows episodes as 16:9 tiles that open their show', () => {
    expect(groupKind('episodes')).toBe('landscape');
    expect(groupKind('movies')).toBe('poster');
    expect(hitAction(episode('e1', 1, 1))).toBe('show');
    expect(hitAction(episode('e1', 1, 1, { seriesId: undefined }))).toBe('detail');
    expect(hitAction(item('m1'))).toBe('detail');
  });
});

describe('focus after new results', () => {
  const next = buildGroups('ab', {
    movies: [item('m1', { name: 'ab' }), item('m2', { name: 'abc' })],
  });

  it('stays when no result tile has focus', () => {
    expect(focusAfterUpdate(null, next)).toEqual({ kind: 'stay' });
  });

  it('follows the focused item to its new position', () => {
    expect(focusAfterUpdate({ group: 'movies', itemId: 'm2' }, next)).toEqual({
      kind: 'item',
      group: 'movies',
      index: 1,
    });
  });

  it('returns to the keyboard when the focused item (or its group) is gone', () => {
    expect(focusAfterUpdate({ group: 'movies', itemId: 'zz' }, next)).toEqual({
      kind: 'keyboard',
    });
    expect(focusAfterUpdate({ group: 'shows', itemId: 'm1' }, next)).toEqual({
      kind: 'keyboard',
    });
    expect(focusAfterUpdate({ group: 'movies', itemId: 'm1' }, [])).toEqual({ kind: 'keyboard' });
  });
});
