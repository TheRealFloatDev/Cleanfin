import type { PlayerSnapshot, Subscribable } from '@cleanfin/core';
import { batch, createSignal, onCleanup, type Accessor } from 'solid-js';

/** One accessor per snapshot field (optional fields included). */
export type PlayerState = { readonly [K in keyof PlayerSnapshot]-?: Accessor<PlayerSnapshot[K]> };

/** Optional snapshot fields a controller may leave out of its first snapshot. */
const OPTIONAL_KEYS: readonly (keyof PlayerSnapshot)[] = [
  'recovery',
  'fallback',
  'skippedSubtitle',
  'maxBitrateOverride',
  'qualityNotice',
  'rebuffer',
];

/**
 * Connects the controller's immutable snapshots to Solid, field by field.
 * Unchanged fields keep their reference between snapshots, so a position
 * update (4×/s) only notifies readers of `positionSeconds`/`bufferedSeconds`,
 * never the whole screen. Must be called inside an owner (unsubscribes on cleanup).
 */
export function createPlayerState(source: Subscribable<PlayerSnapshot>): PlayerState {
  const initial = source.get();
  const keys = Object.keys(initial) as (keyof PlayerSnapshot)[];
  for (const key of OPTIONAL_KEYS) if (!keys.includes(key)) keys.push(key);
  const accessors = {} as Record<keyof PlayerSnapshot, Accessor<unknown>>;
  const setters = {} as Record<keyof PlayerSnapshot, (value: unknown) => void>;
  for (const key of keys) {
    const [get, set] = createSignal<unknown>(initial[key]);
    accessors[key] = get;
    setters[key] = (value) => set(() => value);
  }
  let last = initial;
  onCleanup(
    source.subscribe((next) => {
      const previous = last;
      last = next;
      batch(() => {
        for (const key of keys) {
          if (next[key] !== previous[key]) setters[key](next[key]);
        }
      });
    }),
  );
  return accessors as unknown as PlayerState;
}
