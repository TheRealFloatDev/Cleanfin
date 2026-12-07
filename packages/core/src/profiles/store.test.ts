import { describe, expect, it, vi } from 'vitest';
import type { Profile } from '../profile';
import type { KeyValueStorage } from '../storage';
import {
  createProfileStore,
  MAX_RECENT_ADDRESSES,
  PROFILE_STORE_KEY,
  PROFILE_STORE_VERSION,
} from './store';

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    get: (key) => data[key] ?? null,
    set: (key, value) => {
      data[key] = value;
    },
    remove: (key) => {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete data[key];
    },
  };
}

function profile(id: string, lastUsedAt: number): Profile {
  const [serverId = '', userId = ''] = id.split(':');
  return {
    id,
    server: { id: serverId, name: 'Home', address: 'http://srv:8096', version: '10.11.0' },
    user: { id: userId, name: userId },
    accessToken: `token-${id}`,
    lastUsedAt,
  };
}

describe('createProfileStore', () => {
  it('adds, lists by lastUsedAt and persists', () => {
    const storage = memoryStorage();
    const store = createProfileStore(storage);
    store.saveProfile(profile('s:a', 10));
    store.saveProfile(profile('s:b', 30));
    store.saveProfile(profile('s:c', 20));
    expect(store.get().profiles.map((p) => p.id)).toEqual(['s:b', 's:c', 's:a']);

    const reloaded = createProfileStore(storage);
    expect(reloaded.get().profiles.map((p) => p.id)).toEqual(['s:b', 's:c', 's:a']);
    expect(JSON.parse(storage.data[PROFILE_STORE_KEY] ?? '{}')).toMatchObject({ version: 1 });
  });

  it('replaces profiles with the same id', () => {
    const store = createProfileStore(memoryStorage());
    store.saveProfile(profile('s:a', 1));
    store.saveProfile({ ...profile('s:a', 1), accessToken: 'new' });
    expect(store.get().profiles).toHaveLength(1);
    expect(store.getProfile('s:a')?.accessToken).toBe('new');
  });

  it('sets the active profile and bumps lastUsedAt', () => {
    let now = 100;
    const store = createProfileStore(memoryStorage(), { now: () => now });
    store.saveProfile(profile('s:a', 10));
    store.saveProfile(profile('s:b', 50));
    now = 200;
    store.setActiveProfile('s:a');
    const snapshot = store.get();
    expect(snapshot.activeProfileId).toBe('s:a');
    expect(snapshot.activeProfile?.lastUsedAt).toBe(200);
    expect(snapshot.profiles[0]?.id).toBe('s:a');
    expect(() => {
      store.setActiveProfile('nope');
    }).toThrow();
    store.setActiveProfile(null);
    expect(store.get().activeProfile).toBeNull();
  });

  it('clears the active profile when it is removed', () => {
    const store = createProfileStore(memoryStorage());
    store.saveProfile(profile('s:a', 1));
    store.setActiveProfile('s:a');
    store.removeProfile('s:a');
    expect(store.get()).toMatchObject({ profiles: [], activeProfileId: null, activeProfile: null });
  });

  it('keeps a deduplicated, capped history of server addresses', () => {
    const store = createProfileStore(memoryStorage());
    for (let i = 0; i < MAX_RECENT_ADDRESSES + 3; i += 1) store.addRecentAddress(`host${i}`);
    store.addRecentAddress(' host5 ');
    store.addRecentAddress('');
    const recent = store.get().recentAddresses;
    expect(recent[0]).toBe('host5');
    expect(recent).toHaveLength(MAX_RECENT_ADDRESSES);
    expect(new Set(recent).size).toBe(recent.length);
    store.removeRecentAddress('host5');
    expect(store.get().recentAddresses).not.toContain('host5');
  });

  it('notifies subscribers with new snapshots and supports unsubscribe', () => {
    const store = createProfileStore(memoryStorage());
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();
    store.saveProfile(profile('s:a', 1));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(store.get());
    unsubscribe();
    store.saveProfile(profile('s:b', 1));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['invalid JSON', '{not json'],
    ['a string', '"hello"'],
    ['an array', '[1,2]'],
    ['null', 'null'],
    ['a future version', JSON.stringify({ version: 99, profiles: [profile('s:a', 1)] })],
  ])('starts empty for %s', (_, raw) => {
    const store = createProfileStore(memoryStorage({ [PROFILE_STORE_KEY]: raw }));
    expect(store.get()).toMatchObject({ profiles: [], activeProfileId: null, recentAddresses: [] });
  });

  it('keeps valid entries and drops broken ones', () => {
    const raw = JSON.stringify({
      version: 1,
      activeProfileId: 's:missing',
      recentAddresses: ['nas', 42, null, ''],
      profiles: [
        profile('s:a', 5),
        { ...profile('s:b', 1), accessToken: '' },
        { id: 's:c', server: { id: 's' }, user: { id: 'c' }, accessToken: 't' },
        { ...profile('s:d', 1), lastUsedAt: 'yesterday' },
        profile('s:a', 7),
        'garbage',
        null,
      ],
    });
    const store = createProfileStore(memoryStorage({ [PROFILE_STORE_KEY]: raw }));
    const snapshot = store.get();
    expect(snapshot.profiles.map((p) => p.id)).toEqual(['s:a', 's:d']);
    expect(snapshot.profiles[1]?.lastUsedAt).toBe(0);
    expect(snapshot.activeProfileId).toBeNull();
    expect(snapshot.recentAddresses).toEqual(['nas']);
  });

  it('reports ok and writes no backup for valid data', () => {
    const storage = memoryStorage();
    const store = createProfileStore(storage);
    store.saveProfile(profile('s:a', 1));
    const reloaded = createProfileStore(storage);
    expect(reloaded.get()).toMatchObject({ status: 'ok', backupKey: null });
    reloaded.saveProfile(profile('s:b', 1));
    expect(Object.keys(storage.data)).toEqual([PROFILE_STORE_KEY]);
  });

  it('backs up unparseable data before the first write', () => {
    const storage = memoryStorage({ [PROFILE_STORE_KEY]: '{not json' });
    const store = createProfileStore(storage);
    expect(store.get()).toMatchObject({ status: 'repaired', backupKey: null, profiles: [] });
    // Reading alone does not write.
    expect(storage.data).toEqual({ [PROFILE_STORE_KEY]: '{not json' });
    store.saveProfile(profile('s:a', 1));
    const backupKey = `${PROFILE_STORE_KEY}.backup`;
    expect(storage.data[backupKey]).toBe('{not json');
    expect(store.get().backupKey).toBe(backupKey);
    expect(JSON.parse(storage.data[PROFILE_STORE_KEY] ?? '{}')).toMatchObject({ version: 1 });
    // Only once.
    store.saveProfile(profile('s:b', 1));
    expect(storage.data[backupKey]).toBe('{not json');
  });

  it('backs up the raw state before dropping invalid entries, keeping older backups', () => {
    const raw = JSON.stringify({
      version: 1,
      activeProfileId: null,
      recentAddresses: [],
      profiles: [profile('s:a', 5), { id: 's:broken' }],
    });
    const backupKey = `${PROFILE_STORE_KEY}.backup`;
    const storage = memoryStorage({ [PROFILE_STORE_KEY]: raw, [backupKey]: 'older' });
    const store = createProfileStore(storage, { now: () => 1234 });
    expect(store.get().status).toBe('repaired');
    store.addRecentAddress('nas');
    expect(storage.data[backupKey]).toBe('older');
    expect(storage.data[`${backupKey}.1234`]).toBe(raw);
    expect(store.get().backupKey).toBe(`${backupKey}.1234`);
  });

  it('does not overwrite data of a newer version (read-only, in memory)', () => {
    const raw = JSON.stringify({ version: 99, profiles: [profile('s:a', 1)] });
    const storage = memoryStorage({ [PROFILE_STORE_KEY]: raw });
    const store = createProfileStore(storage);
    expect(store.get()).toMatchObject({ status: 'newerVersion', profiles: [] });
    store.saveProfile(profile('s:b', 1));
    store.clear();
    store.saveProfile(profile('s:c', 1));
    expect(store.get().profiles.map((p) => p.id)).toEqual(['s:c']);
    expect(storage.data).toEqual({ [PROFILE_STORE_KEY]: raw });
  });

  it('does not overwrite repaired data when the backup cannot be written', () => {
    const data: Record<string, string> = { [PROFILE_STORE_KEY]: '{broken' };
    const storage: KeyValueStorage = {
      get: (key) => data[key] ?? null,
      set: (key, value) => {
        if (key !== PROFILE_STORE_KEY) throw new Error('quota');
        data[key] = value;
      },
      remove: () => undefined,
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = createProfileStore(storage);
    store.saveProfile(profile('s:a', 1));
    expect(data[PROFILE_STORE_KEY]).toBe('{broken');
    expect(store.get().profiles).toHaveLength(1);
    warn.mockRestore();
  });

  it('survives storage that throws', () => {
    const broken: KeyValueStorage = {
      get: () => {
        throw new Error('denied');
      },
      set: () => {
        throw new Error('quota');
      },
      remove: () => undefined,
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = createProfileStore(broken);
    store.saveProfile(profile('s:a', 1));
    expect(store.get().profiles).toHaveLength(1);
    warn.mockRestore();
  });
});

describe('profile appearance', () => {
  const stored = (storage: { data: Record<string, string> }): { profiles: Profile[] } =>
    JSON.parse(storage.data[PROFILE_STORE_KEY] ?? '{}') as { profiles: Profile[] };

  it('reads a valid appearance as is (no repair, no version change)', () => {
    const raw = JSON.stringify({
      version: 1,
      activeProfileId: null,
      recentAddresses: [],
      profiles: [
        {
          ...profile('s:a', 1),
          appearance: { displayName: 'Mama', color: 'teal', avatar: 'color' },
        },
      ],
    });
    const store = createProfileStore(memoryStorage({ [PROFILE_STORE_KEY]: raw }));
    expect(store.get().status).toBe('ok');
    expect(store.getProfile('s:a')?.appearance).toEqual({
      displayName: 'Mama',
      color: 'teal',
      avatar: 'color',
    });
    expect(PROFILE_STORE_VERSION).toBe(1);
  });

  it.each([
    ['an unknown colour', { displayName: 'Mama', color: 'neon' }, { displayName: 'Mama' }],
    ['a non-string name', { displayName: 42, color: 'rose' }, { color: 'rose' }],
    ['an empty name', { displayName: '   ', avatar: 'image' }, { avatar: 'image' }],
    ['a name too long', { displayName: 'x'.repeat(25), color: 'plum' }, { color: 'plum' }],
    ['an unknown avatar mode', { avatar: 'video', color: 'moss' }, { color: 'moss' }],
  ])('drops %s and keeps the other fields', (_, appearance, expected) => {
    const raw = JSON.stringify({
      version: 1,
      profiles: [{ ...profile('s:a', 1), appearance }],
    });
    const storage = memoryStorage({ [PROFILE_STORE_KEY]: raw });
    const store = createProfileStore(storage);
    expect(store.getProfile('s:a')?.appearance).toEqual(expected);
    expect(store.get().status).toBe('repaired');
  });

  it('drops an appearance that is not an object, or has nothing valid', () => {
    const raw = JSON.stringify({
      version: 1,
      profiles: [
        { ...profile('s:a', 1), appearance: 'teal' },
        { ...profile('s:b', 1), appearance: { color: 'nope' } },
      ],
    });
    const store = createProfileStore(memoryStorage({ [PROFILE_STORE_KEY]: raw }));
    expect(store.getProfile('s:a')).not.toHaveProperty('appearance');
    expect(store.getProfile('s:b')).not.toHaveProperty('appearance');
    expect(store.get().profiles).toHaveLength(2);
  });

  it('patches the appearance, persists it and notifies', () => {
    const storage = memoryStorage();
    const store = createProfileStore(storage);
    store.saveProfile(profile('s:a', 1));
    const listener = vi.fn();
    store.subscribe(listener);

    store.updateProfileAppearance('s:a', { displayName: '  Oma Ilse ', color: 'amber' });
    expect(store.getProfile('s:a')?.appearance).toEqual({
      displayName: 'Oma Ilse',
      color: 'amber',
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(stored(storage).profiles[0]?.appearance).toEqual({
      displayName: 'Oma Ilse',
      color: 'amber',
    });

    // Absent fields stay, null resets.
    store.updateProfileAppearance('s:a', { avatar: 'image', color: null });
    expect(store.getProfile('s:a')?.appearance).toEqual({
      displayName: 'Oma Ilse',
      avatar: 'image',
    });
    expect(createProfileStore(storage).getProfile('s:a')?.appearance).toEqual({
      displayName: 'Oma Ilse',
      avatar: 'image',
    });
  });

  it('cuts long names, and an empty name returns to the server name', () => {
    const storage = memoryStorage();
    const store = createProfileStore(storage);
    store.saveProfile(profile('s:a', 1));
    store.updateProfileAppearance('s:a', { displayName: 'abcdefghijklmnopqrstuvwxyz' });
    expect(store.getProfile('s:a')?.appearance?.displayName).toBe('abcdefghijklmnopqrstuvwx');

    store.updateProfileAppearance('s:a', { displayName: '   ' });
    // Nothing customised any more: stored exactly as before.
    expect(store.getProfile('s:a')).not.toHaveProperty('appearance');
    expect(stored(storage).profiles[0]).not.toHaveProperty('appearance');
  });

  it('ignores unknown colours in a patch, unknown ids and no-op patches', () => {
    const store = createProfileStore(memoryStorage());
    store.saveProfile(profile('s:a', 1));
    const listener = vi.fn();
    store.subscribe(listener);
    store.updateProfileAppearance('s:a', { color: 'neon' as never });
    store.updateProfileAppearance('s:missing', { color: 'rose' });
    store.updateProfileAppearance('s:a', {});
    expect(listener).not.toHaveBeenCalled();
    expect(store.getProfile('s:a')).not.toHaveProperty('appearance');
  });

  it('keeps the appearance of the active profile and its lastUsedAt', () => {
    const store = createProfileStore(memoryStorage(), { now: () => 500 });
    store.saveProfile(profile('s:a', 1));
    store.setActiveProfile('s:a');
    store.updateProfileAppearance('s:a', { color: 'rose' });
    expect(store.get().activeProfile?.appearance).toEqual({ color: 'rose' });
    expect(store.get().activeProfile?.lastUsedAt).toBe(500);
    expect(store.get().activeProfileId).toBe('s:a');
  });
});
