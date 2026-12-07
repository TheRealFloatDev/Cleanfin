import { describe, expect, it } from 'vitest';
import { item, userData } from '../../data/fixtures';
import { collectionPlayTarget, collectionYears } from './collection';

const movie = (id: string, year: number | undefined, played = false, position = 0) =>
  item(id, {
    kind: 'Movie',
    productionYear: year,
    durationSeconds: 6000,
    userData: userData({ played, positionSeconds: position }),
  });

describe('collectionPlayTarget', () => {
  it('nothing without items', () => {
    expect(collectionPlayTarget(undefined)).toBeUndefined();
    expect(collectionPlayTarget([])).toBeUndefined();
  });

  it('plays the first unwatched title in list (release) order', () => {
    const items = [movie('a', 1977, true), movie('b', 1980), movie('c', 1983)];
    expect(collectionPlayTarget(items)).toEqual({ item: items[1], resume: false });
  });

  it('resumes the first unwatched title when it was started', () => {
    const items = [movie('a', 1977, true), movie('b', 1980, false, 1200), movie('c', 1983)];
    expect(collectionPlayTarget(items)).toEqual({ item: items[1], resume: true });
  });

  it('starts over with the first title when everything was watched', () => {
    const items = [movie('a', 1977, true), movie('b', 1980, true)];
    expect(collectionPlayTarget(items)).toEqual({ item: items[0], resume: false });
  });
});

describe('collectionYears', () => {
  it('spans the release years, ignoring titles without one', () => {
    expect(collectionYears([movie('a', 1983), movie('b', undefined), movie('c', 1977)])).toBe(
      '1977–1983',
    );
  });

  it('a single year, or nothing', () => {
    expect(collectionYears([movie('a', 2001), movie('b', 2001)])).toBe('2001');
    expect(collectionYears([movie('a', undefined)])).toBeUndefined();
    expect(collectionYears(undefined)).toBeUndefined();
  });
});
