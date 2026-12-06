import {
  authenticateByName,
  getPublicUsers,
  isQuickConnectEnabled,
  logout,
  startQuickConnect,
  type AuthResult,
  type Profile,
  type ServerInfo,
} from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  byTestId,
  focusedText,
  hold,
  press,
  settle,
  startApp,
  step,
  stopApp,
  topScreen,
  typeText,
  type Harness,
} from '../screen-test-utils';
import {
  EXPIRED_PROFILES_KEY,
  expiredProfilesFor,
  handleUnauthorized,
  reauthenticate,
} from './session-expiry';

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  return {
    ...actual,
    logout: vi.fn(),
    isQuickConnectEnabled: vi.fn(),
    getPublicUsers: vi.fn(),
    startQuickConnect: vi.fn(),
    authenticateByName: vi.fn(),
  };
});

const HOME: ServerInfo = {
  id: 's1',
  name: 'Living Room',
  address: 'https://jf.example.com',
  version: '10.11.2',
};
const CABIN: ServerInfo = {
  id: 's2',
  name: 'Cabin',
  address: 'http://cabin.lan:8096',
  version: '10.11.0',
};

const profile = (
  server: ServerInfo,
  userId: string,
  name: string,
  lastUsedAt: number,
): Profile => ({
  id: `${server.id}:${userId}`,
  server,
  user: { id: userId, name },
  accessToken: `token-${userId}`,
  lastUsedAt,
});

const ANNA = profile(HOME, 'u1', 'Anna', 3000);
const BEN = profile(HOME, 'u2', 'Ben', 2000);
const KIDS = profile(CABIN, 'u3', 'Kids', 1000);

beforeEach(() => {
  vi.mocked(logout).mockReset().mockResolvedValue(undefined);
  vi.mocked(isQuickConnectEnabled).mockReset().mockResolvedValue(true);
  vi.mocked(getPublicUsers).mockReset().mockResolvedValue([]);
  vi.mocked(startQuickConnect)
    .mockReset()
    .mockResolvedValue({
      code: '123456',
      secret: 's',
      waitForAuthorization: () => new Promise(() => undefined),
    });
  vi.mocked(authenticateByName).mockReset();
});
afterEach(() => {
  stopApp();
});

const tile = (host: HTMLElement, p: Profile): HTMLElement | null =>
  byTestId(host, `profile-${p.id}`);

describe('who is watching', () => {
  it('shows the profiles on a cold start, the last used one focused', async () => {
    const { host } = await startApp({ profiles: [KIDS, BEN, ANNA], active: BEN.id });
    expect(topScreen(host)).toBe('profiles');
    expect(tile(host, ANNA)?.textContent).toContain('Living Room');
    expect(tile(host, KIDS)?.textContent).toContain('Cabin');
    expect(byTestId(host, 'profile-add')).not.toBeNull();
    // Initials stand in for missing images.
    expect(tile(host, ANNA)?.textContent).toContain('A');
    expect(focusedText(host)).toBe(`profile-${BEN.id}`);
    // Plain http (Cabin) gets the "unencrypted" mark, https does not.
    expect(tile(host, KIDS)?.querySelector('.pf-tile__insecure')).not.toBeNull();
    expect(tile(host, KIDS)?.getAttribute('aria-label')).toContain('Unencrypted connection');
    expect(tile(host, ANNA)?.querySelector('.pf-tile__insecure')).toBeNull();
  });

  it('shows the screen with a single profile, too', async () => {
    const { host } = await startApp({ profiles: [ANNA] });
    expect(topScreen(host)).toBe('profiles');
    expect(focusedText(host)).toBe(`profile-${ANNA.id}`);
  });

  it('opens home for the chosen profile', async () => {
    const { host, services } = await startApp({ profiles: [ANNA, BEN] });
    await step('ArrowRight');
    expect(focusedText(host)).toBe(`profile-${BEN.id}`);
    await step('Enter');
    await settle();
    expect(services.profileStore.get().activeProfileId).toBe(BEN.id);
    expect(topScreen(host)).toBe('home');
  });

  it('removes a profile after a confirmation (long OK → menu → confirm)', async () => {
    const { host, services } = await startApp({ profiles: [ANNA, BEN] });
    await hold('Enter');
    const sheet = host.ownerDocument.querySelector('.cf-sheet');
    expect(sheet?.textContent).toContain('Anna');
    expect(focusedText(host)).toBe('Sign Out and Remove');

    await step('Enter');
    await settle();
    const dialog = host.ownerDocument.querySelector('.cf-dialog');
    expect(dialog?.textContent).toContain('Anna');
    expect(focusedText(host)).toBe('Cancel'); // the safe choice is the default
    await step('ArrowDown');
    await step('Enter');

    expect(services.profileStore.get().profiles.map((p) => p.id)).toEqual([BEN.id]);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(tile(host, ANNA)).toBeNull();
    expect(focusedText(host)).toBe(`profile-${BEN.id}`);
  });

  it('Back closes the confirmation and the menu one step at a time', async () => {
    const { host, services } = await startApp({ profiles: [ANNA] });
    await hold('Enter');
    await step('Escape');
    expect(host.ownerDocument.querySelector('.cf-sheet.is-open, .cf-dialog')).toBeNull();
    expect(focusedText(host)).toBe(`profile-${ANNA.id}`);

    await hold('Enter');
    await step('Enter');
    await settle();
    expect(focusedText(host)).toBe('Cancel');
    await step('Escape');
    expect(focusedText(host)).toBe(`profile-${ANNA.id}`);
    expect(services.profileStore.get().profiles).toHaveLength(1);
    expect(logout).not.toHaveBeenCalled();
  });

  it('removing the last profile leads to onboarding', async () => {
    const { host } = await startApp({ profiles: [ANNA] });
    await hold('Enter');
    await step('Enter');
    await settle();
    await step('ArrowDown');
    await step('Enter');
    expect(topScreen(host)).toBe('onboarding');
  });

  it('adds a profile on a known server or a new one', async () => {
    const { host } = await startApp({ profiles: [ANNA, KIDS] });
    await step('ArrowRight');
    await step('ArrowRight');
    expect(focusedText(host)).toBe('profile-add');
    await step('Enter');
    const sheet = host.ownerDocument.querySelector('.cf-sheet');
    expect(sheet?.textContent).toContain('Living Room');
    expect(sheet?.textContent).toContain('Cabin');
    expect(sheet?.textContent).toContain('cabin.lan:8096 · Not encrypted');
    expect(sheet?.textContent).not.toContain('jf.example.com · Not encrypted');
    expect(sheet?.textContent).toContain('New Server');

    await step('Enter'); // Living Room
    await settle();
    expect(topScreen(host)).toBe('login');
    await step('Escape');
    expect(topScreen(host)).toBe('profiles');
  });
});

describe('expired sign-in (401)', () => {
  async function expireAnna(): Promise<Harness> {
    const harness = await startApp({ profiles: [ANNA, BEN] });
    await step('Enter');
    await settle();
    expect(topScreen(harness.host)).toBe('home');
    // What the session layer does when a request of this profile gets a 401:
    handleUnauthorized(
      { store: harness.services.profileStore, storage: harness.services.platform.storage },
      ANNA.id,
    );
    await settle();
    return harness;
  }

  it('leaves the profile, keeps it listed and marks it', async () => {
    const { host, services } = await expireAnna();
    expect(topScreen(host)).toBe('profiles');
    expect(services.profileStore.get().activeProfileId).toBeNull();
    expect(services.profileStore.get().profiles).toHaveLength(2);
    expect(tile(host, ANNA)?.textContent).toContain('Signed out');
    const stored = services.platform.storage.get(EXPIRED_PROFILES_KEY) ?? '';
    expect(stored).toContain(ANNA.id);
    expect(stored).not.toContain('token');
  });

  it('signs that user in again on the same server, then clears the mark', async () => {
    vi.mocked(authenticateByName).mockResolvedValue({
      accessToken: 'fresh-token',
      serverId: HOME.id,
      user: { id: 'u1', name: 'Anna' },
    });
    const { host, services } = await expireAnna();
    expect(focusedText(host)).toBe(`profile-${ANNA.id}`);

    await step('Enter');
    await settle();
    expect(topScreen(host)).toBe('login');
    expect(byTestId(host, 'login-notice')?.textContent).toBe(
      'Your sign-in has expired. Please sign in again.',
    );

    await step('Enter'); // "Sign In with Password": the user is fixed
    expect(topScreen(host)).toBe('loginPassword');
    expect(byTestId(host, 'login-user')?.textContent).toContain('Anna');
    expect(byTestId(host, 'field-username')).toBeNull();
    typeText('pw');
    press('Enter');
    await settle();

    expect(vi.mocked(authenticateByName).mock.calls[0]?.slice(1, 3)).toEqual(['Anna', 'pw']);
    const active = services.profileStore.get().activeProfile;
    expect(active?.id).toBe(ANNA.id);
    expect(active?.accessToken).toBe('fresh-token');
    expect(expiredProfilesFor(services.platform.storage).has(ANNA.id)).toBe(false);
    expect(topScreen(host)).toBe('home');
    // The replaced token is revoked on the server (best effort).
    const revoked = vi.mocked(logout).mock.calls.map(([api]) => api.accessToken);
    expect(revoked).toContain('token-u1');
  });

  it('Quick Connect approved by another user does not replace the expired profile', async () => {
    let approve: ((auth: AuthResult) => void) | undefined;
    vi.mocked(startQuickConnect)
      .mockReset()
      .mockResolvedValueOnce({
        code: '111111',
        secret: 's1',
        waitForAuthorization: () =>
          new Promise<AuthResult>((resolve) => {
            approve = resolve;
          }),
      })
      .mockResolvedValue({
        code: '222222',
        secret: 's2',
        waitForAuthorization: () => new Promise(() => undefined),
      });
    const { host, services } = await expireAnna();
    await step('Enter');
    await settle();
    expect(topScreen(host)).toBe('login');

    approve?.({ accessToken: 'ben-token', serverId: HOME.id, user: { id: 'u2', name: 'Ben' } });
    await settle();
    await settle();
    // Still signed out, nothing saved for Ben's approval; his new session is ended.
    expect(services.profileStore.get().activeProfileId).toBeNull();
    expect(services.profileStore.getProfile(ANNA.id)?.accessToken).toBe('token-u1');
    expect(services.profileStore.getProfile(BEN.id)?.accessToken).toBe('token-u2');
    expect(vi.mocked(logout).mock.calls.map(([api]) => api.accessToken)).toContain('ben-token');
    expect(topScreen(host)).toBe('login');
    expect(byTestId(host, 'login-problem')?.textContent).toContain('approved by Ben, not Anna');
    // A fresh code for another try; password sign-in stays offered.
    expect(byTestId(host, 'quick-connect-code')?.getAttribute('data-code')).toBe('222222');
    expect(focusedText(host)).toBe('Sign In with Password');
  });
});

describe('"Sign In Again" (Home could not load)', () => {
  it('marks the profile and opens the sign-in for that user', async () => {
    const harness = await startApp({ profiles: [ANNA, BEN] });
    await step('Enter');
    await settle();
    reauthenticate(
      {
        store: harness.services.profileStore,
        storage: harness.services.platform.storage,
        router: {
          push: (...args: unknown[]) => {
            pushed.push(args);
            return true;
          },
        },
      },
      ANNA,
    );
    await settle();
    expect(topScreen(harness.host)).toBe('profiles');
    expect(expiredProfilesFor(harness.services.platform.storage).has(ANNA.id)).toBe(true);
    expect(pushed).toEqual([
      ['login', { server: HOME, reauth: { id: 'u1', name: 'Anna', primaryImageTag: undefined } }],
    ]);
  });
});

const pushed: unknown[][] = [];
