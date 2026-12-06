import type { KeyValueStorage, ProfileStore } from '@cleanfin/core';
import { createSignal, type Accessor } from 'solid-js';
import { usePlatform } from '../../platform/context';
import { useProfiles } from '../../session';

/** Storage key of the ids of profiles whose token the server rejected (401). */
export const EXPIRED_PROFILES_KEY = 'profiles.expired';

/**
 * Profiles whose access token is no longer accepted. They stay on "Who's
 * watching?"; picking one leads to a new sign-in for exactly that server and
 * user. Persisted, so the mark survives a restart (the token would fail again).
 * Holds ids only – never tokens.
 */
export interface ExpiredProfiles {
  /** Reactive. */
  readonly ids: Accessor<ReadonlySet<string>>;
  has(profileId: string): boolean;
  mark(profileId: string): void;
  clear(profileId: string): void;
}

const instances = new WeakMap<KeyValueStorage, ExpiredProfiles>();

function read(storage: KeyValueStorage): Set<string> {
  try {
    const raw = storage.get(EXPIRED_PROFILES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [],
    );
  } catch {
    return new Set();
  }
}

/** The (shared) expired-profile marks kept in `storage`. */
export function expiredProfilesFor(storage: KeyValueStorage): ExpiredProfiles {
  const existing = instances.get(storage);
  if (existing) return existing;
  const [ids, setIds] = createSignal<ReadonlySet<string>>(read(storage));
  const write = (next: Set<string>): void => {
    setIds(next);
    try {
      if (next.size === 0) storage.remove(EXPIRED_PROFILES_KEY);
      else storage.set(EXPIRED_PROFILES_KEY, JSON.stringify([...next]));
    } catch {
      // Storage full/unavailable: the mark still holds for this run.
    }
  };
  const instance: ExpiredProfiles = {
    ids,
    has: (id) => ids().has(id),
    mark: (id) => {
      if (ids().has(id)) return;
      write(new Set([...ids(), id]));
    },
    clear: (id) => {
      if (!ids().has(id)) return;
      const next = new Set(ids());
      next.delete(id);
      write(next);
    },
  };
  instances.set(storage, instance);
  return instance;
}

/** Expired-profile marks of this app (platform storage). */
export function useExpiredProfiles(): ExpiredProfiles {
  return expiredProfilesFor(usePlatform().storage);
}

/**
 * Reaction to a rejected token (HTTP 401 on a request made with it): mark
 * the profile and leave it, so the shell shows "Who's watching?". The profile
 * stays on this TV; picking it opens the sign-in for that server and user.
 */
export function handleUnauthorized(
  deps: { store: ProfileStore; storage: KeyValueStorage },
  profileId: string,
): void {
  expiredProfilesFor(deps.storage).mark(profileId);
  if (deps.store.get().activeProfileId === profileId) deps.store.setActiveProfile(null);
}

/**
 * Hook for the session layer: `(profileId) => void` to call from the core
 * `onUnauthorized` callback of the active profile's API client.
 */
export function useUnauthorizedHandler(): (profileId: string) => void {
  const storage = usePlatform().storage;
  const { store } = useProfiles();
  return (profileId) => {
    handleUnauthorized({ store, storage }, profileId);
  };
}
