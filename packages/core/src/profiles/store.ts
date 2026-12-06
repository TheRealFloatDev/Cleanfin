import type { Profile, ProfileUser } from '../profile';
import type { ServerInfo } from '../server';
import type { KeyValueStorage } from '../storage';
import { Emitter, type Subscribable } from '../util/subscribable';

/** Storage key used by default. */
export const PROFILE_STORE_KEY = 'cleanfin.profiles';
/** Current on-disk schema version. */
export const PROFILE_STORE_VERSION = 1;
/** How many entered server addresses are remembered. */
export const MAX_RECENT_ADDRESSES = 8;

/** Immutable view of the store. A new object is emitted on every change. */
export interface ProfileStoreSnapshot {
  /** All profiles, most recently used first. */
  readonly profiles: readonly Profile[];
  readonly activeProfileId: string | null;
  readonly activeProfile: Profile | null;
  /** Server addresses the user entered, most recent first. */
  readonly recentAddresses: readonly string[];
}

/**
 * Persistent list of profiles plus the active profile and the history of
 * entered server addresses. `get()` / `subscribe()` follow the
 * {@link Subscribable} contract.
 */
export interface ProfileStore extends Subscribable<ProfileStoreSnapshot> {
  getProfile(id: string): Profile | undefined;
  /** Adds a profile or replaces the one with the same id. */
  saveProfile(profile: Profile): void;
  /** Removes a profile; clears the active profile if it was active. */
  removeProfile(id: string): void;
  /** Activates a profile (and bumps its `lastUsedAt`), or clears it with `null`. */
  setActiveProfile(id: string | null): void;
  /** Remembers a server address (moved to the front, deduplicated, capped). */
  addRecentAddress(address: string): void;
  removeRecentAddress(address: string): void;
  /** Removes everything. */
  clear(): void;
}

export interface ProfileStoreOptions {
  /** Storage key. Default {@link PROFILE_STORE_KEY}. */
  readonly key?: string;
  /** Clock for `lastUsedAt`. Default `Date.now`. */
  readonly now?: () => number;
}

interface PersistedState {
  readonly version: number;
  readonly profiles: readonly Profile[];
  readonly activeProfileId: string | null;
  readonly recentAddresses: readonly string[];
}

/** Creates a profile store backed by `storage` (loaded synchronously). */
export function createProfileStore(
  storage: KeyValueStorage,
  options: ProfileStoreOptions = {},
): ProfileStore {
  const key = options.key ?? PROFILE_STORE_KEY;
  const now = options.now ?? (() => Date.now());
  const emitter = new Emitter<ProfileStoreSnapshot>();

  let state = load(storage, key);
  let snapshot = toSnapshot(state);

  function commit(next: Omit<PersistedState, 'version'>): void {
    state = { version: PROFILE_STORE_VERSION, ...next };
    snapshot = toSnapshot(state);
    try {
      storage.set(key, JSON.stringify(state));
    } catch (error) {
      // Quota or a broken backend: keep working in memory.
      console.warn('[cleanfin/core] could not persist profiles', error);
    }
    emitter.emit(snapshot);
  }

  return {
    get: () => snapshot,
    subscribe: (listener) => emitter.subscribe(listener),

    getProfile(id) {
      return state.profiles.find((p) => p.id === id);
    },

    saveProfile(profile) {
      const profiles = state.profiles.filter((p) => p.id !== profile.id);
      commit({ ...state, profiles: [...profiles, profile] });
    },

    removeProfile(id) {
      if (!state.profiles.some((p) => p.id === id)) return;
      commit({
        ...state,
        profiles: state.profiles.filter((p) => p.id !== id),
        activeProfileId: state.activeProfileId === id ? null : state.activeProfileId,
      });
    },

    setActiveProfile(id) {
      if (id === null) {
        if (state.activeProfileId !== null) commit({ ...state, activeProfileId: null });
        return;
      }
      if (!state.profiles.some((p) => p.id === id)) {
        throw new Error(`Unknown profile ${id}`);
      }
      const timestamp = now();
      commit({
        ...state,
        profiles: state.profiles.map((p) => (p.id === id ? { ...p, lastUsedAt: timestamp } : p)),
        activeProfileId: id,
      });
    },

    addRecentAddress(address) {
      const trimmed = address.trim();
      if (!trimmed) return;
      const rest = state.recentAddresses.filter((a) => a !== trimmed);
      commit({
        ...state,
        recentAddresses: [trimmed, ...rest].slice(0, MAX_RECENT_ADDRESSES),
      });
    },

    removeRecentAddress(address) {
      if (!state.recentAddresses.includes(address)) return;
      commit({ ...state, recentAddresses: state.recentAddresses.filter((a) => a !== address) });
    },

    clear() {
      commit({ profiles: [], activeProfileId: null, recentAddresses: [] });
    },
  };
}

function toSnapshot(state: PersistedState): ProfileStoreSnapshot {
  const profiles = [...state.profiles].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  const activeProfile = profiles.find((p) => p.id === state.activeProfileId) ?? null;
  return Object.freeze({
    profiles: Object.freeze(profiles),
    activeProfileId: activeProfile ? activeProfile.id : null,
    activeProfile,
    recentAddresses: Object.freeze([...state.recentAddresses]),
  });
}

const EMPTY: PersistedState = {
  version: PROFILE_STORE_VERSION,
  profiles: [],
  activeProfileId: null,
  recentAddresses: [],
};

/** Reads persisted state; anything unreadable degrades to an empty store. */
function load(storage: KeyValueStorage, key: string): PersistedState {
  let raw: string | null;
  try {
    raw = storage.get(key);
  } catch {
    return EMPTY;
  }
  if (!raw) return EMPTY;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  if (!isRecord(data)) return EMPTY;
  // Future versions are not understood; start empty rather than misread them.
  if (typeof data.version === 'number' && data.version > PROFILE_STORE_VERSION) return EMPTY;

  const profiles: Profile[] = [];
  if (Array.isArray(data.profiles)) {
    for (const entry of data.profiles) {
      const profile = parseProfile(entry);
      if (profile && !profiles.some((p) => p.id === profile.id)) profiles.push(profile);
    }
  }
  const activeProfileId =
    typeof data.activeProfileId === 'string' && profiles.some((p) => p.id === data.activeProfileId)
      ? data.activeProfileId
      : null;
  const recentAddresses = Array.isArray(data.recentAddresses)
    ? data.recentAddresses
        .filter((a): a is string => typeof a === 'string' && a.trim() !== '')
        .slice(0, MAX_RECENT_ADDRESSES)
    : [];
  return { version: PROFILE_STORE_VERSION, profiles, activeProfileId, recentAddresses };
}

function parseProfile(value: unknown): Profile | null {
  if (!isRecord(value)) return null;
  const server = parseServer(value.server);
  const user = parseUser(value.user);
  if (!server || !user) return null;
  if (typeof value.id !== 'string' || !value.id) return null;
  if (typeof value.accessToken !== 'string' || !value.accessToken) return null;
  const lastUsedAt =
    typeof value.lastUsedAt === 'number' && Number.isFinite(value.lastUsedAt)
      ? value.lastUsedAt
      : 0;
  return { id: value.id, server, user, accessToken: value.accessToken, lastUsedAt };
}

function parseServer(value: unknown): ServerInfo | null {
  if (!isRecord(value)) return null;
  const { id, name, address, version } = value;
  if (typeof id !== 'string' || !id || typeof address !== 'string' || !address) return null;
  return {
    id,
    address,
    name: typeof name === 'string' ? name : address,
    version: typeof version === 'string' ? version : '',
  };
}

function parseUser(value: unknown): ProfileUser | null {
  if (!isRecord(value)) return null;
  const { id, name, primaryImageTag } = value;
  if (typeof id !== 'string' || !id) return null;
  return {
    id,
    name: typeof name === 'string' ? name : '',
    ...(typeof primaryImageTag === 'string' && primaryImageTag ? { primaryImageTag } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
