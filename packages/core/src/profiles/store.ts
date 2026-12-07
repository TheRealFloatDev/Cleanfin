import {
  isProfileColor,
  MAX_PROFILE_NAME_LENGTH,
  normalizeProfileName,
  type Profile,
  type ProfileAppearance,
  type ProfileColor,
  type ProfileUser,
} from '../profile';
import type { ServerInfo } from '../server';
import type { KeyValueStorage } from '../storage';
import { Emitter, type Subscribable } from '../util/subscribable';

/** Storage key used by default. */
export const PROFILE_STORE_KEY = 'cleanfin.profiles';
/** Current on-disk schema version. */
export const PROFILE_STORE_VERSION = 1;
/** How many entered server addresses are remembered. */
export const MAX_RECENT_ADDRESSES = 8;

/**
 * State of the persisted data as found when the store was created.
 *
 * - `ok`: read completely (or nothing stored yet).
 * - `repaired`: the stored data was unreadable or had invalid entries; what
 *   could be read is used, and the raw data is copied to a backup key
 *   (`backupKey`) before the first write.
 * - `newerVersion`: written by a newer Cleanfin; it is never overwritten. The
 *   store starts empty and keeps changes in memory only (read-only storage).
 * - `unavailable`: the storage could not be read at all.
 */
export type ProfileStoreStatus = 'ok' | 'repaired' | 'newerVersion' | 'unavailable';

/** Immutable view of the store. A new object is emitted on every change. */
export interface ProfileStoreSnapshot {
  /** All profiles, most recently used first. */
  readonly profiles: readonly Profile[];
  readonly activeProfileId: string | null;
  readonly activeProfile: Profile | null;
  /** Server addresses the user entered, most recent first. */
  readonly recentAddresses: readonly string[];
  /** See {@link ProfileStoreStatus}. */
  readonly status: ProfileStoreStatus;
  /** Key holding the backup of the original raw data, once written. */
  readonly backupKey: string | null;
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
  /**
   * Changes the local look of a profile: a field set to `null` returns to the
   * default, an absent field stays as it is. The name is trimmed and cut to
   * {@link MAX_PROFILE_NAME_LENGTH} characters (empty = the server's name).
   * Unknown ids are ignored.
   */
  updateProfileAppearance(id: string, patch: ProfileAppearancePatch): void;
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

/** Change to a profile's {@link ProfileAppearance}: `null` resets a field, absent keeps it. */
export interface ProfileAppearancePatch {
  readonly displayName?: string | null;
  readonly color?: ProfileColor | null;
  readonly avatar?: 'image' | 'color' | null;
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

  const loaded = load(storage, key);
  let state = loaded.state;
  const status = loaded.status;
  /** Raw data still to be backed up before the first write. */
  let pendingBackup = loaded.status === 'repaired' ? loaded.raw : null;
  let backupKey: string | null = null;
  let snapshot = toSnapshot(state, status, backupKey);

  /** Copies the raw data to a free backup key. Returns false if that failed. */
  function writeBackup(raw: string): boolean {
    try {
      let candidate = `${key}.backup`;
      if (storage.get(candidate) !== null) {
        const base = `${candidate}.${now()}`;
        candidate = base;
        for (let i = 1; storage.get(candidate) !== null; i += 1) candidate = `${base}-${i}`;
      }
      storage.set(candidate, raw);
      backupKey = candidate;
      return true;
    } catch (error) {
      console.warn('[cleanfin/core] could not back up unreadable profile data', error);
      return false;
    }
  }

  function persist(): void {
    // Never overwrite data of a newer version.
    if (status === 'newerVersion') return;
    if (pendingBackup !== null) {
      // Without a backup, keep the original and work in memory only.
      if (!writeBackup(pendingBackup)) return;
      pendingBackup = null;
    }
    try {
      storage.set(key, JSON.stringify(state));
    } catch (error) {
      // Quota or a broken backend: keep working in memory.
      console.warn('[cleanfin/core] could not persist profiles', error);
    }
  }

  function commit(next: Omit<PersistedState, 'version'>): void {
    state = { version: PROFILE_STORE_VERSION, ...next };
    persist();
    snapshot = toSnapshot(state, status, backupKey);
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

    updateProfileAppearance(id, patch) {
      const current = state.profiles.find((p) => p.id === id);
      if (!current) return;
      const appearance = applyAppearancePatch(current.appearance, patch);
      if (sameJson(appearance ?? null, current.appearance ?? null)) return;
      const next: Profile = {
        id: current.id,
        server: current.server,
        user: current.user,
        accessToken: current.accessToken,
        lastUsedAt: current.lastUsedAt,
        ...(appearance ? { appearance } : {}),
      };
      commit({ ...state, profiles: state.profiles.map((p) => (p.id === id ? next : p)) });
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

function toSnapshot(
  state: PersistedState,
  status: ProfileStoreStatus,
  backupKey: string | null,
): ProfileStoreSnapshot {
  const profiles = [...state.profiles].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  const activeProfile = profiles.find((p) => p.id === state.activeProfileId) ?? null;
  return Object.freeze({
    profiles: Object.freeze(profiles),
    activeProfileId: activeProfile ? activeProfile.id : null,
    activeProfile,
    recentAddresses: Object.freeze([...state.recentAddresses]),
    status,
    backupKey,
  });
}

const EMPTY: PersistedState = {
  version: PROFILE_STORE_VERSION,
  profiles: [],
  activeProfileId: null,
  recentAddresses: [],
};

interface LoadResult {
  readonly state: PersistedState;
  readonly status: ProfileStoreStatus;
  /** The raw stored string (for the backup), if any. */
  readonly raw: string | null;
}

/**
 * Reads persisted state. Unreadable data degrades to an empty store, invalid
 * entries are dropped – in both cases with status `repaired`, so the raw data
 * is backed up before it is overwritten.
 */
function load(storage: KeyValueStorage, key: string): LoadResult {
  let raw: string | null;
  try {
    raw = storage.get(key);
  } catch {
    return { state: EMPTY, status: 'unavailable', raw: null };
  }
  if (!raw) return { state: EMPTY, status: 'ok', raw: null };
  const repaired = (state: PersistedState = EMPTY): LoadResult => ({
    state,
    status: 'repaired',
    raw,
  });
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return repaired();
  }
  if (!isRecord(data)) return repaired();
  // Future versions are not understood: start empty and never overwrite them.
  if (typeof data.version === 'number' && data.version > PROFILE_STORE_VERSION) {
    return { state: EMPTY, status: 'newerVersion', raw };
  }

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
  const state: PersistedState = {
    version: PROFILE_STORE_VERSION,
    profiles,
    activeProfileId,
    recentAddresses,
  };
  // Anything that would not survive the next write (dropped or defaulted
  // entries, unknown fields) counts as a repair and is backed up first.
  return sameJson(data, state) ? { state, status: 'ok', raw } : repaired(state);
}

/** Deep equality of JSON values; object key order and `undefined` members are ignored. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => sameJson(item, b[index]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined);
  const aKeys = keys(a);
  const bKeys = keys(b);
  return aKeys.length === bKeys.length && aKeys.every((k) => sameJson(a[k], b[k]));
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
  const appearance = parseAppearance(value.appearance);
  return {
    id: value.id,
    server,
    user,
    accessToken: value.accessToken,
    lastUsedAt,
    ...(appearance ? { appearance } : {}),
  };
}

/** Valid fields of a stored appearance; invalid ones are dropped one by one. */
function parseAppearance(value: unknown): ProfileAppearance | undefined {
  if (!isRecord(value)) return undefined;
  const { displayName, color, avatar } = value;
  const name =
    typeof displayName === 'string' &&
    displayName === displayName.trim() &&
    Array.from(displayName).length <= MAX_PROFILE_NAME_LENGTH
      ? normalizeProfileName(displayName)
      : undefined;
  return compactAppearance({
    displayName: name,
    color: isProfileColor(color) ? color : undefined,
    avatar: avatar === 'image' || avatar === 'color' ? avatar : undefined,
  });
}

function applyAppearancePatch(
  current: ProfileAppearance | undefined,
  patch: ProfileAppearancePatch,
): ProfileAppearance | undefined {
  const pick = <K extends keyof ProfileAppearance>(
    key: K,
    valid: (v: unknown) => ProfileAppearance[K] | undefined,
  ): ProfileAppearance[K] | undefined => {
    const value: unknown = patch[key];
    if (value === undefined) return current?.[key];
    return value === null ? undefined : valid(value);
  };
  return compactAppearance({
    displayName: pick('displayName', (v) =>
      typeof v === 'string' ? normalizeProfileName(v) : undefined,
    ),
    color: pick('color', (v) => (isProfileColor(v) ? v : undefined)),
    avatar: pick('avatar', (v) => (v === 'image' || v === 'color' ? v : undefined)),
  });
}

/** Drops empty fields; `undefined` when nothing is customised (stored as before). */
function compactAppearance(appearance: {
  displayName: string | undefined;
  color: ProfileColor | undefined;
  avatar: 'image' | 'color' | undefined;
}): ProfileAppearance | undefined {
  const out: { displayName?: string; color?: ProfileColor; avatar?: 'image' | 'color' } = {};
  if (appearance.displayName !== undefined) out.displayName = appearance.displayName;
  if (appearance.color !== undefined) out.color = appearance.color;
  if (appearance.avatar !== undefined) out.avatar = appearance.avatar;
  return Object.keys(out).length > 0 ? out : undefined;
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
