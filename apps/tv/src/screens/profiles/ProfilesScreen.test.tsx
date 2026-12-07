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
    expect(focusedText(host)).toBe('Edit');
    await step('ArrowDown');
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
    await step('ArrowDown');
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
    await step('ArrowDown');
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

describe('edit profile', () => {
  const ANNA_IMG: Profile = { ...ANNA, user: { ...ANNA.user, primaryImageTag: 'img1' } };

  async function openEditor(profiles: readonly Profile[] = [ANNA, BEN]): Promise<Harness> {
    const harness = await startApp({ profiles });
    await hold('Enter');
    expect(focusedText(harness.host)).toBe('Edit');
    await step('Enter');
    await settle();
    expect(byTestId(harness.host, 'profile-edit')).not.toBeNull();
    // Only the editor is open: the menu closed first.
    expect(harness.host.ownerDocument.querySelectorAll('.cf-sheet')).toHaveLength(1);
    return harness;
  }

  const nameField = (host: HTMLElement): string =>
    byTestId(host, 'profile-edit-name')?.querySelector('.cf-textfield__text')?.textContent ?? '';

  it('shows a custom name and colour on the tile', async () => {
    const { host } = await startApp({
      profiles: [{ ...ANNA, appearance: { displayName: 'Mama', color: 'teal' } }, BEN],
    });
    const anna = tile(host, ANNA);
    expect(anna?.querySelector('.pf-tile__name')?.textContent).toBe('Mama');
    expect(anna?.querySelector('.pf-avatar')?.getAttribute('data-color')).toBe('teal');
    expect(anna?.querySelector('.pf-avatar__initials')?.textContent).toBe('M');
    expect(tile(host, BEN)?.querySelector('.pf-tile__name')?.textContent).toBe('Ben');
  });

  it('renames and recolours with the remote, applied on Done', async () => {
    const { host, services } = await openEditor();
    // The keyboard has the focus, the field holds the current name.
    expect(focusedText(host)).toBe('a');
    expect(nameField(host)).toBe('Anna');
    for (let i = 0; i < 4; i++) press('Backspace');
    typeText('Mama');
    await settle();
    expect(nameField(host)).toBe('Mama');
    // Live preview.
    expect(
      byTestId(host, 'profile-edit-preview')?.querySelector('.pf-avatar__initials')?.textContent,
    ).toBe('M');

    await step('ArrowLeft');
    expect(focusedText(host)).toBe('profile-edit-name');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('profile-edit-swatch-default');
    for (let i = 0; i < 6; i++) await step('ArrowRight');
    expect(focusedText(host)).toBe('profile-edit-swatch-teal');
    await step('Enter');
    expect(byTestId(host, 'profile-edit-swatch-teal')?.getAttribute('aria-checked')).toBe('true');
    expect(byTestId(host, 'profile-edit-swatch-default')?.getAttribute('aria-checked')).toBe(
      'false',
    );
    // Nothing is stored before Done.
    expect(services.profileStore.getProfile(ANNA.id)?.appearance).toBeUndefined();

    await step('ArrowDown');
    expect(focusedText(host)).toBe('Done');
    await step('Enter');
    expect(services.profileStore.getProfile(ANNA.id)?.appearance).toEqual({
      displayName: 'Mama',
      color: 'teal',
    });
    // Back on the (updated) tile.
    expect(focusedText(host)).toBe(`profile-${ANNA.id}`);
    expect(tile(host, ANNA)?.querySelector('.pf-tile__name')?.textContent).toBe('Mama');
    expect(tile(host, ANNA)?.querySelector('.pf-avatar')?.getAttribute('data-color')).toBe('teal');
    // The menu title uses the new name, too.
    await hold('Enter');
    expect(host.ownerDocument.querySelector('.cf-sheet__title')?.textContent).toBe('Mama');
  });

  it('Back cancels without changes', async () => {
    const { host, services } = await openEditor();
    typeText('xyz');
    await step('ArrowLeft');
    await step('ArrowDown');
    await step('ArrowRight');
    await step('Enter'); // rose
    await step('Escape');
    expect(services.profileStore.getProfile(ANNA.id)?.appearance).toBeUndefined();
    expect(focusedText(host)).toBe(`profile-${ANNA.id}`);
    expect(tile(host, ANNA)?.querySelector('.pf-tile__name')?.textContent).toBe('Anna');
  });

  it('an empty name returns to the server name; Default resets the colour', async () => {
    const { host, services } = await openEditor([
      { ...ANNA, appearance: { displayName: 'Mama', color: 'plum' } },
      BEN,
    ]);
    expect(nameField(host)).toBe('Mama');
    for (let i = 0; i < 4; i++) press('Backspace');
    await settle();
    // Empty: the server name is the placeholder.
    expect(nameField(host)).toBe('');
    expect(byTestId(host, 'profile-edit-name')?.textContent).toContain('Anna');
    await step('ArrowLeft');
    await step('ArrowDown');
    // Entering the swatches lands on the current colour.
    expect(focusedText(host)).toBe('profile-edit-swatch-plum');
    for (let i = 0; i < 10; i++) await step('ArrowLeft');
    expect(focusedText(host)).toBe('profile-edit-swatch-default');
    await step('Enter');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('Done');
    await step('Enter');
    expect(services.profileStore.getProfile(ANNA.id)).not.toHaveProperty('appearance');
    expect(tile(host, ANNA)?.querySelector('.pf-tile__name')?.textContent).toBe('Anna');
  });

  it('applies with ✓ on the keyboard, too', async () => {
    const { services } = await openEditor();
    typeText('!');
    await settle();
    press('Enter'); // Enter right after typing: "go"
    await settle();
    expect(services.profileStore.getProfile(ANNA.id)?.appearance).toEqual({
      displayName: 'Anna!',
    });
  });

  it('the selected "Default" swatch shows the check instead of the initials', async () => {
    const { host } = await openEditor();
    const swatch = byTestId(host, 'profile-edit-swatch-default');
    expect(swatch?.classList.contains('is-selected')).toBe(true);
    // The initials sit in the content layer that gives way to the check mark …
    const initialsEl = swatch?.querySelector('.pf-edit__swatch-initials');
    expect(initialsEl?.parentElement?.classList.contains('cf-swatch__content')).toBe(true);
    // … which swatch.css hides while selected (no "M✓V"; jsdom loads no CSS,
    // the look is checked in the browser).
  });

  it('changing only the colour never writes a name (long or padded server names)', async () => {
    const LONG = 'Maximilian Alexander von Hohenberg';
    for (const serverName of [LONG, '  Anna  ']) {
      const user = { ...ANNA, user: { ...ANNA.user, name: serverName } };
      const { host, services } = await openEditor([user, BEN]);
      if (serverName === LONG) {
        // Longer than can be typed: empty field, the full name as placeholder.
        expect(nameField(host)).toBe('');
        expect(byTestId(host, 'profile-edit-name')?.textContent).toContain(LONG);
      }
      await step('ArrowLeft');
      await step('ArrowDown');
      await step('ArrowRight');
      await step('Enter'); // a colour
      await step('ArrowDown');
      expect(focusedText(host)).toBe('Done');
      await step('Enter');
      const appearance = services.profileStore.getProfile(ANNA.id)?.appearance;
      expect(appearance).not.toHaveProperty('displayName');
      expect(appearance?.color).toBeDefined();
      expect(tile(host, ANNA)?.querySelector('.pf-tile__name')?.textContent).toBe(serverName);
      stopApp();
    }
  });

  it('typing over a long server name starts a new name; an existing custom name stays untouched', async () => {
    const LONG = 'Maximilian Alexander von Hohenberg';
    const long = { ...ANNA, user: { ...ANNA.user, name: LONG } };
    const first = await openEditor([long, BEN]);
    typeText('Max');
    await settle();
    expect(nameField(first.host)).toBe('Max');
    press('Enter');
    await settle();
    expect(first.services.profileStore.getProfile(ANNA.id)?.appearance).toEqual({
      displayName: 'Max',
    });
    stopApp();

    const custom = { ...long, appearance: { displayName: 'Opa', color: 'plum' as const } };
    const second = await openEditor([custom, BEN]);
    expect(nameField(second.host)).toBe('Opa');
    await step('ArrowLeft');
    await step('ArrowDown');
    await step('ArrowRight');
    await step('Enter');
    await step('ArrowDown');
    await step('Enter');
    expect(second.services.profileStore.getProfile(ANNA.id)?.appearance?.displayName).toBe('Opa');
  });

  it('offers the server picture when the user has one', async () => {
    const { host, services } = await openEditor([ANNA_IMG]);
    expect(byTestId(host, 'profile-edit-swatch-image')).not.toBeNull();
    await step('ArrowLeft');
    await step('ArrowDown');
    await step('ArrowRight');
    expect(focusedText(host)).toBe('profile-edit-swatch-image');
    await step('Enter');
    await step('ArrowDown');
    await step('Enter');
    expect(services.profileStore.getProfile(ANNA.id)?.appearance).toEqual({ avatar: 'image' });
  });

  it('works with the pointer', async () => {
    const { host, services } = await openEditor();
    // A click right after an OK press counts as part of it (Magic Remote): wait that out.
    await new Promise((resolve) => {
      setTimeout(resolve, 150);
    });
    const click = (el: HTMLElement | null | undefined): void => {
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    };
    click(byTestId(host, 'profile-edit-swatch-amber'));
    await settle();
    expect(byTestId(host, 'profile-edit-swatch-amber')?.getAttribute('aria-checked')).toBe('true');
    const done = Array.from(host.ownerDocument.querySelectorAll<HTMLElement>('.cf-button')).find(
      (b) => b.querySelector('.cf-control__label')?.textContent === 'Done',
    );
    click(done);
    await settle();
    expect(services.profileStore.getProfile(ANNA.id)?.appearance).toEqual({ color: 'amber' });
  });
});

describe('expired sign-in (401)', () => {
  async function expireAnna(anna: Profile = ANNA): Promise<Harness> {
    const harness = await startApp({ profiles: [anna, BEN] });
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
    expect(byTestId(host, 'login-user-account')).toBeNull(); // no second "Anna"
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

  it('keeps the local name and colour when signing in again', async () => {
    vi.mocked(authenticateByName).mockResolvedValue({
      accessToken: 'fresh-token',
      serverId: HOME.id,
      user: { id: 'u1', name: 'Anna' },
    });
    const { host, services } = await expireAnna({
      ...ANNA,
      appearance: { displayName: 'Mama', color: 'teal' },
    });
    await step('Enter');
    await settle();
    // The re-sign-in screens show the profile as the tile does: "Mama", teal.
    expect(byTestId(host, 'quick-connect-eyebrow')?.textContent).toBe('Mama · Living Room');
    await step('Enter');
    const user = byTestId(host, 'login-user');
    expect(user?.querySelector('.ob-user__name')?.textContent).toBe('Mama');
    // The account name stays visible as the second line.
    expect(byTestId(host, 'login-user-account')?.textContent).toBe('Anna');
    const avatar = user?.querySelector('.pf-avatar');
    expect(avatar?.getAttribute('data-color')).toBe('teal');
    expect(avatar?.textContent).toBe('M');
    typeText('pw');
    press('Enter');
    await settle();
    const active = services.profileStore.get().activeProfile;
    expect(active?.accessToken).toBe('fresh-token');
    expect(active?.appearance).toEqual({ displayName: 'Mama', color: 'teal' });
    expect(topScreen(host)).toBe('home');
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
    // The QR code on the re-sign-in screen follows the fresh code.
    expect(byTestId(host, 'quick-connect-qr')?.getAttribute('data-value')).toMatch(
      /\/web\/#\/quickconnect\?code=222222$/,
    );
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
