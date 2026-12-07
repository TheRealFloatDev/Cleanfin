import {
  checkAccessToken,
  createUserSession,
  logout,
  type ClientInfo,
  type DeviceInfo,
  type KeyValueStorage,
  type Profile,
  type ProfileAppearancePatch,
  type ProfileStore,
  type ProfileStoreSnapshot,
  type UserSession,
} from '@cleanfin/core';
import { QueryClientProvider, type QueryClient } from '@tanstack/solid-query';
import {
  createContext,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { purgeProfileData } from './profile-data';
import { profileQueryKey } from './query';
import { createTokenProbe } from './token-probe';

/** The signed-in profile: a core `UserSession` plus profile-scoped query keys. */
export interface AppSession extends UserSession {
  /**
   * The profile as stored now (reactive): local changes such as its
   * appearance show up here without a new session or a cleared cache.
   */
  readonly profile: Profile;
  readonly profileId: string;
  /** Query key scoped to this profile: `key('home', 'resume')` → `['profile', id, 'home', 'resume']`. */
  key(...parts: readonly unknown[]): unknown[];
  /**
   * A screen's whole first load failed without HTTP status: is the token the
   * reason? Probes the server's public endpoint and an authenticated one now
   * (see {@link createTokenProbe}). `true`: rejected – handled like a 401
   * (`onUnauthorized`, the shell leaves this profile); `false`: the server is
   * unreachable or the token works, show the screen's own error.
   */
  verifyAccess(): Promise<boolean>;
}

export interface ProfilesApi {
  /** Raw store snapshot (reactive). */
  readonly snapshot: Accessor<ProfileStoreSnapshot>;
  /** All profiles, most recently used first. */
  readonly profiles: Accessor<readonly Profile[]>;
  readonly activeProfile: Accessor<Profile | null>;
  readonly recentAddresses: Accessor<readonly string[]>;
  /** Activates a profile (the shell then resets to `home`). */
  select(id: string): void;
  /** Leaves the active profile without signing out (the shell shows `profiles`). */
  deactivate(): void;
  /**
   * The profile left with {@link deactivate} in this run (Settings → "Switch
   * Profile"): Back on "Who's watching?" returns to it. `null` after a cold
   * start or once a profile was selected.
   */
  readonly returnTo: Accessor<string | null>;
  /** Saves (adds or updates) a profile; `activate` also selects it. */
  save(profile: Profile, options?: { activate?: boolean }): void;
  /**
   * Changes a profile's local look (name, colour, avatar). Only stored in
   * Cleanfin; the session and its cached data stay as they are.
   */
  updateAppearance(id: string, patch: ProfileAppearancePatch): void;
  /** Removes the profile from this device (the token stays valid on the server). */
  remove(id: string): void;
  /** Revokes the token on the server (best effort, 5 s) and removes the profile. */
  signOut(id: string): Promise<void>;
  addRecentAddress(address: string): void;
  removeRecentAddress(address: string): void;
  /** The underlying core store. */
  readonly store: ProfileStore;
}

interface SessionContextValue {
  readonly profiles: ProfilesApi;
  readonly session: Accessor<AppSession | null>;
}

const SessionContext = createContext<SessionContextValue>();

export interface SessionProviderProps {
  store: ProfileStore;
  device: DeviceInfo;
  client: ClientInfo;
  queryClient: QueryClient;
  /**
   * The server rejected the active profile's token: an HTTP 401 (core's
   * `onUnauthorized`), or – behind a reverse proxy that answers 401 without
   * CORS headers – requests failing without status while the server is
   * reachable (see {@link createTokenProbe}). Called at most once per session.
   */
  onUnauthorized?: (profile: Profile) => void;
  /**
   * Storage of the per-profile data (`registerProfileData`): whatever a
   * profile kept there is removed when the profile leaves the store (sign
   * out, removal from Settings or "Who's watching?").
   */
  profileStorage?: KeyValueStorage;
  children?: JSX.Element;
}

/**
 * Wires the core profile store into Solid, derives the `UserSession` of the
 * active profile and provides the TanStack query client. Switching (or
 * leaving) the active profile clears the whole query cache before anything
 * re-renders, so no screen can see another profile's data.
 */
export function SessionProvider(props: SessionProviderProps): JSX.Element {
  // eslint-disable-next-line solid/reactivity -- read once, services never change
  const { store, device, client, queryClient } = props;
  const [snapshot, setSnapshot] = createSignal(store.get());
  onCleanup(
    // eslint-disable-next-line solid/reactivity -- a store callback, not a tracked scope
    store.subscribe((next) => {
      const previous = untrack(snapshot);
      const previousId = previous.activeProfileId;
      const storage = props.profileStorage;
      if (storage) {
        for (const old of previous.profiles) {
          if (!next.profiles.some((p) => p.id === old.id)) purgeProfileData(storage, old.id);
        }
      }
      if (next.activeProfileId !== previousId) {
        void queryClient.cancelQueries();
        queryClient.clear();
      }
      setSnapshot(next);
    }),
  );

  const activeProfile = createMemo(() => snapshot().activeProfile, null, {
    // Same id and token → same session object (lastUsedAt changes do not matter).
    equals: (a, b) => a?.id === b?.id && a?.accessToken === b?.accessToken,
  });

  const session = createMemo<AppSession | null>(() => {
    const current = activeProfile();
    if (!current) return null;
    let reported = false;
    const unauthorized = (): void => {
      if (reported) return;
      reported = true;
      props.onUnauthorized?.(current);
    };
    const probe = createTokenProbe({
      check: (signal) => checkAccessToken(user.api, { signal }),
      onRejected: unauthorized,
    });
    onCleanup(() => {
      probe.dispose();
    });
    const user = createUserSession(current, {
      device,
      client,
      onUnauthorized: unauthorized,
      onNetworkError: () => {
        probe.report();
      },
    });
    const profileId = current.id;
    // The session lives as long as id and token; the profile itself (its
    // appearance) is read from the store each time, so renaming or recolouring
    // updates the top bar and settings without touching the session or cache.
    const latest = (): Profile => {
      const stored = snapshot().activeProfile;
      return stored?.id === profileId ? stored : current;
    };
    return {
      ...user,
      get profile() {
        return latest();
      },
      profileId,
      key: (...parts) => profileQueryKey(profileId, ...parts),
      verifyAccess: () => probe.checkNow(),
    };
  });

  const [returnTo, setReturnTo] = createSignal<string | null>(null);

  const profiles: ProfilesApi = {
    snapshot,
    profiles: () => snapshot().profiles,
    activeProfile: () => snapshot().activeProfile,
    recentAddresses: () => snapshot().recentAddresses,
    select: (id) => {
      setReturnTo(null);
      store.setActiveProfile(id);
    },
    deactivate: () => {
      setReturnTo(store.get().activeProfileId);
      store.setActiveProfile(null);
    },
    returnTo,
    save: (profile, options) => {
      store.saveProfile(profile);
      if (options?.activate) store.setActiveProfile(profile.id);
    },
    updateAppearance: (id, patch) => {
      store.updateProfileAppearance(id, patch);
    },
    remove: (id) => {
      store.removeProfile(id);
    },
    signOut: async (id) => {
      const profile = store.getProfile(id);
      if (profile) {
        try {
          const user = createUserSession(profile, { device, client, timeoutMs: 5000 });
          await logout(user.api);
        } catch {
          // Offline or token already revoked: removing it locally is what matters.
        }
      }
      store.removeProfile(id);
    },
    addRecentAddress: (address) => {
      store.addRecentAddress(address);
    },
    removeRecentAddress: (address) => {
      store.removeRecentAddress(address);
    },
    store,
  };

  return (
    <SessionContext.Provider value={{ profiles, session }}>
      <QueryClientProvider client={queryClient}>{props.children}</QueryClientProvider>
    </SessionContext.Provider>
  );
}

function useSessionContext(hook: string): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error(`${hook}: missing <SessionProvider>`);
  return value;
}

/** Profiles of this device and the active one. */
export function useProfiles(): ProfilesApi {
  return useSessionContext('useProfiles').profiles;
}

/** The session of the active profile (reactive; `null` when no profile is active). */
export function useSession(): Accessor<AppSession | null> {
  return useSessionContext('useSession').session;
}

/**
 * The session the calling component was created under – for screens that
 * only exist while a profile is active (home, detail, player …). Throws if
 * none is active. A profile switch resets the router, so such screens never
 * outlive their session.
 */
export function useActiveSession(): AppSession {
  const session = untrack(useSession());
  if (!session) throw new Error('useActiveSession: no active profile');
  return session;
}
