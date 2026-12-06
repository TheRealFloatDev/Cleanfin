/** Test helpers (not part of the app bundle: only imported by *.test.tsx). */
import { profileId, type KeyValueStorage, type Profile } from '@cleanfin/core';

export function memoryStorage(): KeyValueStorage {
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

export function makeProfile(user: string, server = 'srv1'): Profile {
  return {
    id: profileId(server, user),
    server: { id: server, name: 'Home Server', address: 'http://127.0.0.1:9', version: '10.11.0' },
    user: { id: user, name: user.toUpperCase() },
    accessToken: `token-${user}`,
    lastUsedAt: 0,
  };
}
