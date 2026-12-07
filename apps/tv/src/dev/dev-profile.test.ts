import { createProfileStore, type KeyValueStorage, type Profile } from '@cleanfin/core';
import { describe, expect, it } from 'vitest';
import { applyDevProfile, DEV_PROFILE_KEY } from './dev-profile';

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    get: (key) => data.get(key) ?? null,
    set: (key, value) => {
      data.set(key, value);
    },
    remove: (key) => {
      data.delete(key);
    },
  };
}

const PROFILE: Profile = {
  id: 's1:u1',
  server: { id: 's1', name: 'Demo', address: 'https://demo.example', version: '10.11.0' },
  user: { id: 'u1', name: 'demo' },
  accessToken: 'token',
  lastUsedAt: 1,
};

function injected(profile: Profile): Storage {
  const values = new Map([[DEV_PROFILE_KEY, JSON.stringify(profile)]]);
  return { getItem: (key: string) => values.get(key) ?? null } as unknown as Storage;
}

describe('dev profile', () => {
  it('saves and activates the injected profile', () => {
    const store = createProfileStore(memoryStorage());
    applyDevProfile(store, injected(PROFILE));
    expect(store.get().activeProfileId).toBe(PROFILE.id);
    expect(store.getProfile(PROFILE.id)?.accessToken).toBe('token');
  });

  it('keeps a look set in the app across starts', () => {
    const store = createProfileStore(memoryStorage());
    applyDevProfile(store, injected(PROFILE));
    store.updateProfileAppearance(PROFILE.id, { displayName: 'Mama', color: 'teal' });
    applyDevProfile(store, injected({ ...PROFILE, accessToken: 'token2' })); // next start
    expect(store.getProfile(PROFILE.id)).toMatchObject({
      accessToken: 'token2',
      appearance: { displayName: 'Mama', color: 'teal' },
    });
  });
});
