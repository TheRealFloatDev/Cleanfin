import { describe, expect, it } from 'vitest';
import { episode, item, library } from '../../data/fixtures';
import {
  buildHomeRows,
  cardAction,
  homeState,
  latestLibraries,
  prefetchTargetFor,
  refocusRowIndex,
  type HomeRowSource,
  type HomeRowType,
  type RowQueryState,
} from './rows';

const pending: RowQueryState = { status: 'pending', items: undefined };
const failed: RowQueryState = { status: 'error', items: undefined };
const loaded = (...ids: string[]): RowQueryState => ({
  status: 'success',
  items: ids.map((id) => item(id)),
});

const source = (key: string, type: HomeRowType, query: RowQueryState): HomeRowSource => ({
  key,
  type,
  title: key,
  query,
});

describe('buildHomeRows', () => {
  it('keeps the source order and drops rows that loaded empty or failed', () => {
    const rows = buildHomeRows([
      source('resume', 'resume', loaded()),
      source('nextUp', 'nextUp', loaded('e1')),
      source('favorites', 'favorites', failed),
      source('latest:m', 'latest', loaded('m1', 'm2')),
      source('collections', 'collections', loaded()),
    ]);
    expect(rows.map((r) => r.key)).toEqual(['nextUp', 'latest:m']);
    expect(rows[1]?.items.map((i) => i.id)).toEqual(['m1', 'm2']);
  });

  it('shows loading rows as skeletons with the final tile kind', () => {
    const rows = buildHomeRows([
      source('resume', 'resume', pending),
      source('favorites', 'favorites', pending),
    ]);
    expect(rows.map((r) => [r.key, r.loading, r.kind, r.items.length])).toEqual([
      ['resume', true, 'landscape', 0],
      ['favorites', true, 'poster', 0],
    ]);
  });

  it('keeps a row whose background refetch failed (items win over the status)', () => {
    const rows = buildHomeRows([
      source('favorites', 'favorites', { status: 'error', items: [item('a')] }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.loading).toBe(false);
  });
});

describe('latestLibraries', () => {
  it('only movie and show libraries get a "New in" row, in order', () => {
    const libs = [
      library('music', 'music'),
      library('shows', 'tvshows'),
      library('movies', 'movies'),
      library('photos', 'homevideos'),
    ];
    expect(latestLibraries(libs).map((l) => l.id)).toEqual(['shows', 'movies']);
  });
});

describe('homeState', () => {
  it('is loading until something arrives, content as soon as one row has items', () => {
    expect(homeState('pending', [])).toBe('loading');
    expect(homeState('success', [source('resume', 'resume', pending)])).toBe('loading');
    expect(
      homeState('success', [
        source('resume', 'resume', pending),
        source('favorites', 'favorites', loaded('a')),
      ]),
    ).toBe('content');
  });

  it('is empty when everything loaded without items, error when nothing could load', () => {
    expect(homeState('success', [source('resume', 'resume', loaded())])).toBe('empty');
    expect(homeState('success', [])).toBe('empty');
    expect(homeState('error', [])).toBe('error');
    expect(
      homeState('success', [source('resume', 'resume', failed), source('f', 'favorites', failed)]),
    ).toBe('error');
  });
});

describe('homeState when only the libraries fail (/UserViews)', () => {
  it('still shows the rows that loaded', () => {
    const sources = [source('resume', 'resume', loaded('r1')), source('f', 'favorites', loaded())];
    expect(homeState('error', sources)).toBe('content');
  });

  it('waits for the other rows before giving up', () => {
    expect(homeState('error', [source('resume', 'resume', pending)])).toBe('loading');
    expect(homeState('error', [source('resume', 'resume', loaded())])).toBe('error');
  });
});

describe('prefetchTargetFor', () => {
  it('prefetches what OK opens', () => {
    // Plays directly: nothing to prefetch.
    expect(prefetchTargetFor('resume', episode('e', 1, 2))).toBeUndefined();
    expect(prefetchTargetFor('nextUp', episode('e', 1, 3))).toBeUndefined();
    // A single new episode opens its show: the show (with its next episode etc.).
    expect(prefetchTargetFor('latest', episode('e', 1, 1))).toEqual({
      itemId: 'show',
      isSeries: true,
    });
    expect(prefetchTargetFor('favorites', item('s', { kind: 'Series' }))).toEqual({
      itemId: 's',
      isSeries: true,
    });
    expect(prefetchTargetFor('latest', item('m'))).toEqual({ itemId: 'm', isSeries: false });
  });
});

describe('cardAction', () => {
  it('plays from Continue Watching and Next Up', () => {
    expect(cardAction('resume', item('m'))).toBe('play');
    expect(cardAction('resume', episode('e', 1, 2))).toBe('play');
    expect(cardAction('nextUp', episode('e', 1, 3))).toBe('play');
  });

  it('opens the detail page everywhere else, and for shows in those rows', () => {
    expect(cardAction('favorites', item('m'))).toBe('detail');
    expect(cardAction('latest', item('s', { kind: 'Series' }))).toBe('detail');
    expect(cardAction('collections', item('c', { kind: 'BoxSet' }))).toBe('detail');
    expect(cardAction('resume', item('s', { kind: 'Series' }))).toBe('detail');
  });

  it('a single new episode in "New in <shows>" opens its show', () => {
    expect(cardAction('latest', episode('e', 1, 1))).toBe('show');
    expect(cardAction('favorites', item('e', { kind: 'Episode' }))).toBe('detail');
  });
});

describe('refocusRowIndex', () => {
  it('follows the focused row when rows above appear or vanish', () => {
    expect(refocusRowIndex(['resume', 'favorites', 'latest'], 'favorites', 0)).toBe(1);
    expect(refocusRowIndex(['favorites', 'latest'], 'favorites', 1)).toBe(0);
  });

  it('falls back to the old position (clamped) when the row itself is gone', () => {
    expect(refocusRowIndex(['a', 'c'], 'b', 1)).toBe(1);
    expect(refocusRowIndex(['a'], 'b', 3)).toBe(0);
    expect(refocusRowIndex([], 'b', 0)).toBe(-1);
  });
});
