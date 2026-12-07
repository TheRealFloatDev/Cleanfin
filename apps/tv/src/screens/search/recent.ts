import type { KeyValueStorage } from '@cleanfin/core';
import { registerProfileKey } from '../../session/profile-data';
import { normalizeQuery } from './results';

/**
 * Recent searches, per profile (a profile switch never shows another
 * person's searches), most recent first, at most {@link MAX_RECENT}. A
 * search counts once the user acted on it (opened a result, or confirmed
 * with ✓ / Enter) – not every half-typed prefix on the way.
 */

export const MAX_RECENT = 8;
/** Storage key prefix (the platform storage adds its own app prefix). */
export const RECENT_KEY_PREFIX = 'cleanfin.search.recent.';

export function recentKey(profileId: string): string {
  return RECENT_KEY_PREFIX + profileId;
}
registerProfileKey(recentKey);

/** Shorter terms are never remembered (a single letter is not a search anyone repeats). */
export const MIN_RECENT_LENGTH = 2;

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Parses stored data defensively: anything unexpected is dropped. */
export function parseRecent(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const entry of value) {
      if (typeof entry !== 'string') continue;
      const term = normalizeQuery(entry);
      if (term !== '' && !out.some((t) => same(t, term))) out.push(term);
      if (out.length === MAX_RECENT) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** `term` first; an earlier entry differing only in case is replaced. */
export function addRecent(list: readonly string[], raw: string): string[] {
  const term = normalizeQuery(raw);
  if (Array.from(term).length < MIN_RECENT_LENGTH) return [...list];
  return [term, ...list.filter((t) => !same(t, term))].slice(0, MAX_RECENT);
}

export function removeRecent(list: readonly string[], term: string): string[] {
  return list.filter((t) => !same(t, term));
}

export interface RecentSearches {
  list(): string[];
  add(term: string): string[];
  remove(term: string): string[];
  clear(): string[];
}

/** Recent searches of one profile in `storage`; storage failures never break searching. */
export function createRecentSearches(storage: KeyValueStorage, profileId: string): RecentSearches {
  const key = recentKey(profileId);
  const read = (): string[] => {
    try {
      return parseRecent(storage.get(key));
    } catch {
      return [];
    }
  };
  const write = (list: string[]): string[] => {
    try {
      if (list.length === 0) storage.remove(key);
      else storage.set(key, JSON.stringify(list));
    } catch {
      // Full or unavailable storage: keep going with the in-memory list.
    }
    return list;
  };
  return {
    list: read,
    add: (term) => write(addRecent(read(), term)),
    remove: (term) => write(removeRecent(read(), term)),
    clear: () => write([]),
  };
}
