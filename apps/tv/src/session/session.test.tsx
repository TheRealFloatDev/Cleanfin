import { createProfileStore, profileId } from '@cleanfin/core';
import { makeProfile, memoryStorage } from '../test-utils';
import { focusManager, type QueryClient } from '@tanstack/solid-query';
import { createEffect, createRoot, onCleanup, type JSX } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SessionProvider,
  useActiveSession,
  useProfiles,
  useSession,
  type AppSession,
  type ProfilesApi,
} from './context';
import {
  bindQueryFocusToVisibility,
  createAppQueryClient,
  profileQueryKey,
  QUERY_DEFAULTS,
} from './query';
import { decideStartScreen, rootScreenFor, rootScreenForChange } from './start-screen';

const device = { deviceId: 'dev-1', deviceName: 'Test TV' };
const client = { name: 'Cleanfin', version: '0.0.0-test' };

describe('start screen', () => {
  it('decides the cold-start screen', () => {
    expect(decideStartScreen({ profileCount: 0, activeProfileId: null })).toBe('onboarding');
    expect(decideStartScreen({ profileCount: 2, activeProfileId: null })).toBe('profiles');
    // Even if a profile was active last time: "Who's watching?" first.
    expect(decideStartScreen({ profileCount: 1, activeProfileId: 'a' })).toBe('profiles');
  });

  it('maps a running state to its root screen', () => {
    expect(rootScreenFor({ profileCount: 0, activeProfileId: null })).toBe('onboarding');
    expect(rootScreenFor({ profileCount: 1, activeProfileId: null })).toBe('profiles');
    expect(rootScreenFor({ profileCount: 1, activeProfileId: 'a' })).toBe('home');
  });

  it('resets the stack only on relevant profile changes', () => {
    const none = { profileCount: 0, activeProfileId: null };
    const oneIdle = { profileCount: 1, activeProfileId: null };
    const oneActive = { profileCount: 1, activeProfileId: 'a' };
    const twoActive = { profileCount: 2, activeProfileId: 'a' };
    const switched = { profileCount: 2, activeProfileId: 'b' };
    expect(rootScreenForChange(none, oneActive)).toBe('home'); // first login
    expect(rootScreenForChange(none, oneIdle)).toBeNull(); // saved, not yet active
    expect(rootScreenForChange(oneIdle, oneActive)).toBe('home'); // picked
    expect(rootScreenForChange(oneActive, twoActive)).toBeNull(); // profile added
    expect(rootScreenForChange(twoActive, switched)).toBe('home'); // switched
    expect(rootScreenForChange(twoActive, { profileCount: 2, activeProfileId: null })).toBe(
      'profiles',
    );
    expect(rootScreenForChange(oneActive, none)).toBe('onboarding'); // last one removed
    expect(rootScreenForChange(none, none)).toBeNull();
  });
});

describe('query client', () => {
  it('uses TV defaults', () => {
    const qc = createAppQueryClient();
    const defaults = qc.getDefaultOptions().queries;
    expect(defaults?.staleTime).toBe(QUERY_DEFAULTS.staleTime);
    expect(defaults?.gcTime).toBe(QUERY_DEFAULTS.gcTime);
    expect(defaults?.networkMode).toBe('always');
  });

  it('scopes keys by profile', () => {
    expect(profileQueryKey('s:u', 'home', 'resume')).toEqual(['profile', 's:u', 'home', 'resume']);
  });

  it('refetches on app visibility instead of window focus', () => {
    let state: 'visible' | 'hidden' = 'visible';
    const listeners = new Set<(v: 'visible' | 'hidden') => void>();
    const unbind = bindQueryFocusToVisibility({
      get: () => state,
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    });
    expect(focusManager.isFocused()).toBe(true);
    state = 'hidden';
    for (const l of listeners) l(state);
    expect(focusManager.isFocused()).toBe(false);
    state = 'visible';
    for (const l of listeners) l(state);
    expect(focusManager.isFocused()).toBe(true);
    unbind();
    expect(listeners.size).toBe(0);
  });
});

describe('SessionProvider', () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    vi.unstubAllGlobals();
  });

  function mount(children: () => JSX.Element): {
    store: ReturnType<typeof createProfileStore>;
    queryClient: QueryClient;
  } {
    const store = createProfileStore(memoryStorage());
    const queryClient = createAppQueryClient();
    dispose = render(
      () => (
        <SessionProvider store={store} device={device} client={client} queryClient={queryClient}>
          {children()}
        </SessionProvider>
      ),
      document.createElement('div'),
    );
    return { store, queryClient };
  }

  it('derives the session of the active profile', () => {
    let session: (() => AppSession | null) | undefined;
    let profiles: ProfilesApi | undefined;
    const { store } = mount(() => {
      session = useSession();
      profiles = useProfiles();
      return null;
    });
    expect(session?.()).toBeNull();
    store.saveProfile(makeProfile('anna'));
    profiles?.select(profileId('srv1', 'anna'));
    const s = session?.();
    expect(s?.userId).toBe('anna');
    expect(s?.serverId).toBe('srv1');
    expect(s?.api.accessToken).toBe('token-anna');
    expect(s?.api.client).toEqual(client);
    expect(s?.api.device).toEqual(device);
    expect(s?.key('home')).toEqual(['profile', 'srv1:anna', 'home']);
    // Re-selecting (lastUsedAt changes) keeps the same session object.
    profiles?.select(profileId('srv1', 'anna'));
    expect(session?.()).toBe(s);
  });

  it('clears the query cache when the profile changes', () => {
    let profiles: ProfilesApi | undefined;
    const { store, queryClient } = mount(() => {
      profiles = useProfiles();
      return null;
    });
    store.saveProfile(makeProfile('anna'));
    store.saveProfile(makeProfile('ben'));
    profiles?.select('srv1:anna');
    queryClient.setQueryData(profileQueryKey('srv1:anna', 'resume'), ['item']);
    profiles?.select('srv1:anna'); // same profile: cache stays
    expect(queryClient.getQueryData(profileQueryKey('srv1:anna', 'resume'))).toEqual(['item']);
    profiles?.select('srv1:ben');
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    queryClient.setQueryData(profileQueryKey('srv1:ben', 'resume'), ['b']);
    profiles?.deactivate();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('passes appearance changes of the active profile on without a new session or cache reset', () => {
    let session: (() => AppSession | null) | undefined;
    let profiles: ProfilesApi | undefined;
    const { store, queryClient } = mount(() => {
      session = useSession();
      profiles = useProfiles();
      return null;
    });
    store.saveProfile(makeProfile('anna'));
    profiles?.select('srv1:anna');
    const before = session?.();
    queryClient.setQueryData(profileQueryKey('srv1:anna', 'resume'), ['item']);
    const names: string[] = [];
    createRoot((disposeRoot) => {
      createEffect(() => {
        names.push(session?.()?.profile.appearance?.displayName ?? '-');
      });
      onCleanup(disposeRoot);
    });

    profiles?.updateAppearance('srv1:anna', { displayName: 'Mama', color: 'teal' });
    expect(session?.()).toBe(before);
    expect(session?.()?.profile.appearance).toEqual({ displayName: 'Mama', color: 'teal' });
    expect(profiles?.activeProfile()?.appearance?.displayName).toBe('Mama');
    expect(names).toEqual(['-', 'Mama']);
    expect(queryClient.getQueryData(profileQueryKey('srv1:anna', 'resume'))).toEqual(['item']);
  });

  it('signs out: revokes the token (best effort) and removes the profile', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    vi.stubGlobal('fetch', fetchMock);
    let profiles: ProfilesApi | undefined;
    const { store } = mount(() => {
      profiles = useProfiles();
      return null;
    });
    store.saveProfile(makeProfile('anna'));
    store.setActiveProfile('srv1:anna');
    await profiles?.signOut('srv1:anna');
    expect(fetchMock).toHaveBeenCalled();
    const url = fetchMock.mock.calls[0]?.[0];
    expect(typeof url === 'string' ? url : url instanceof URL ? url.href : url?.url).toContain(
      '/Sessions/Logout',
    );
    expect(store.get().profiles).toHaveLength(0);
    expect(profiles?.activeProfile()).toBeNull();
  });

  it('useActiveSession throws without an active profile', () => {
    expect(() =>
      mount(() => {
        useActiveSession();
        return null;
      }),
    ).toThrow(/no active profile/);
  });
});
