import type { KeyValueStorage } from '@cleanfin/core';

/**
 * Everything this app keeps per profile outside the profile store (recent
 * searches, library selections, pending playback reports, expiry marks …).
 * Each per-profile store registers how to forget a profile here, next to its
 * own storage key; signing out and removing a profile – from Settings, from
 * "Who's watching?", or an expired one – then leaves nothing of it behind
 * (`SessionProvider` purges every profile that leaves the store).
 */
export type ProfileDataCleanup = (storage: KeyValueStorage, profileId: string) => void;

const cleanups = new Set<ProfileDataCleanup>();

/** Registers a per-profile store. Call it at module level, beside the store's key. */
export function registerProfileData(cleanup: ProfileDataCleanup): void {
  cleanups.add(cleanup);
}

/** Shorthand for stores that keep exactly one key per profile. */
export function registerProfileKey(key: (profileId: string) => string): void {
  registerProfileData((storage, profileId) => {
    storage.remove(key(profileId));
  });
}

/** Removes everything registered for `profileId`. Never throws. */
export function purgeProfileData(storage: KeyValueStorage, profileId: string): void {
  for (const cleanup of cleanups) {
    try {
      cleanup(storage, profileId);
    } catch (error) {
      console.warn('[cleanfin] could not remove the data of a removed profile', error);
    }
  }
}
