import { describe, expect, it } from 'vitest';
import { memoryStorage } from '../../test-utils';
import {
  addRecent,
  createRecentSearches,
  MAX_RECENT,
  parseRecent,
  recentKey,
  removeRecent,
} from './recent';

describe('recent searches', () => {
  it('puts the newest first, without duplicates (case-insensitive), at most 8', () => {
    let list: string[] = [];
    for (const term of ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8', 'i9']) {
      list = addRecent(list, term);
    }
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0]).toBe('i9');
    expect(list).not.toContain('a1');
    list = addRecent(list, ' C3 ');
    expect(list[0]).toBe('C3');
    expect(list.filter((t) => t.toLowerCase() === 'c3')).toHaveLength(1);
    expect(addRecent(list, '   ')).toEqual(list);
  });

  it('never remembers a single letter', () => {
    expect(addRecent(['night'], 'a')).toEqual(['night']);
    expect(addRecent(['night'], ' ü ')).toEqual(['night']);
    expect(addRecent(['night'], 'up')).toEqual(['up', 'night']);
  });

  it('removes one entry', () => {
    expect(removeRecent(['Dune', 'Alien'], 'dune')).toEqual(['Alien']);
  });

  it('reads stored data defensively', () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent('{nope')).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent(JSON.stringify(['x', 3, '', 'X', '  y  ']))).toEqual(['x', 'y']);
  });

  it('is stored per profile', () => {
    const storage = memoryStorage();
    const anna = createRecentSearches(storage, 'srv:anna');
    const ben = createRecentSearches(storage, 'srv:ben');
    anna.add('Dune');
    anna.add('Alien');
    ben.add('Heat');
    expect(anna.list()).toEqual(['Alien', 'Dune']);
    expect(ben.list()).toEqual(['Heat']);
    expect(storage.get(recentKey('srv:anna'))).toBe('["Alien","Dune"]');
    anna.remove('alien');
    expect(anna.list()).toEqual(['Dune']);
    anna.clear();
    expect(anna.list()).toEqual([]);
    expect(storage.get(recentKey('srv:anna'))).toBeNull();
    expect(ben.list()).toEqual(['Heat']);
  });

  it('keeps working when the storage fails', () => {
    const broken = {
      get: () => {
        throw new Error('unavailable');
      },
      set: () => {
        throw new Error('full');
      },
      remove: () => {
        throw new Error('unavailable');
      },
    };
    const recent = createRecentSearches(broken, 'p');
    expect(recent.list()).toEqual([]);
    expect(recent.add('Dune')).toEqual(['Dune']);
  });
});
