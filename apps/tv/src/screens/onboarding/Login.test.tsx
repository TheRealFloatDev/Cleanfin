import {
  AuthenticationError,
  authenticateByName,
  connectToServer,
  fetchServerInfo,
  getPublicUsers,
  isQuickConnectEnabled,
  NetworkError,
  QuickConnectExpiredError,
  startQuickConnect,
  type AuthResult,
  type PublicUser,
  type QuickConnectPollOptions,
  type QuickConnectSession,
  type ServerInfo,
} from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  byTestId,
  deferred,
  focusedText,
  press,
  settle,
  startApp,
  step,
  stopApp,
  topScreen,
  typeText,
  type Harness,
} from '../screen-test-utils';

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  return {
    ...actual,
    connectToServer: vi.fn(),
    fetchServerInfo: vi.fn(),
    isQuickConnectEnabled: vi.fn(),
    getPublicUsers: vi.fn(),
    startQuickConnect: vi.fn(),
    authenticateByName: vi.fn(),
  };
});

const SERVER: ServerInfo = {
  id: 'srv1',
  name: 'Living Room',
  address: 'https://jf.example.com',
  version: '10.11.2',
};
const AUTH: AuthResult = {
  accessToken: 'secret-token',
  serverId: 'srv1',
  user: { id: 'u1', name: 'Anna' },
};
const USERS: PublicUser[] = [
  { id: 'u1', name: 'Anna', serverId: 'srv1', hasPassword: true },
  { id: 'u2', name: 'Kids', serverId: 'srv1', hasPassword: false },
];

/** A Quick Connect session whose polling the test resolves or rejects. */
function fakeSession(code: string): QuickConnectSession & {
  poll: ReturnType<typeof deferred<AuthResult>>;
  signal: () => AbortSignal | undefined;
} {
  const poll = deferred<AuthResult>();
  let signal: AbortSignal | undefined;
  return {
    code,
    secret: `secret-${code}`,
    poll,
    signal: () => signal,
    waitForAuthorization: (options?: QuickConnectPollOptions) => {
      signal = options?.signal;
      return new Promise<AuthResult>((resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
        poll.promise.then(resolve, reject);
      });
    },
  };
}

beforeEach(() => {
  vi.mocked(connectToServer).mockReset().mockResolvedValue(SERVER);
  vi.mocked(fetchServerInfo).mockReset().mockRejectedValue(new NetworkError('down'));
  vi.mocked(isQuickConnectEnabled).mockReset().mockResolvedValue(true);
  vi.mocked(getPublicUsers).mockReset().mockResolvedValue(USERS);
  vi.mocked(startQuickConnect).mockReset();
  vi.mocked(authenticateByName).mockReset();
});
afterEach(() => {
  stopApp();
});

/** Starts the app and connects to SERVER: the sign-in screen is on top. */
async function openLogin(): Promise<Harness> {
  const harness = await startApp();
  typeText('jf.example.com');
  press('Enter');
  await settle();
  expect(topScreen(harness.host)).toBe('login');
  return harness;
}

const code = (host: HTMLElement): string =>
  byTestId(host, 'quick-connect-code')?.getAttribute('data-code') ?? '';

describe('Quick Connect', () => {
  it('shows the code, signs in when it is approved and opens home', async () => {
    const session = fakeSession('418302');
    vi.mocked(startQuickConnect).mockResolvedValue(session);
    const { host, services } = await openLogin();

    expect(code(host)).toBe('418302');
    expect(host.textContent).toContain('Living Room');
    expect(byTestId(host, 'quick-connect-status')?.textContent).toContain('Waiting');
    expect(focusedText(host)).toBe('Sign In with Password');

    session.poll.resolve(AUTH);
    await settle();
    const snapshot = services.profileStore.get();
    expect(snapshot.activeProfile?.user.name).toBe('Anna');
    expect(snapshot.activeProfile?.accessToken).toBe('secret-token');
    expect(topScreen(host)).toBe('home');
  });

  it('replaces an expired code with a new one', async () => {
    const first = fakeSession('418302');
    const second = fakeSession('905117');
    vi.mocked(startQuickConnect).mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const { host } = await openLogin();
    expect(code(host)).toBe('418302');

    first.poll.reject(new QuickConnectExpiredError());
    await settle();
    expect(startQuickConnect).toHaveBeenCalledTimes(2);
    expect(code(host)).toBe('905117');
    expect(byTestId(host, 'quick-connect-status')?.textContent).toContain('Here is a new one');
  });

  it('stops polling when the screen is left, and resumes the same code on return', async () => {
    const session = fakeSession('418302');
    vi.mocked(startQuickConnect).mockResolvedValue(session);
    const { host } = await openLogin();
    expect(session.signal()?.aborted).toBe(false);

    // Covered by the password screen: polling pauses.
    await step('Enter');
    expect(topScreen(host)).toBe('loginPassword');
    expect(session.signal()?.aborted).toBe(true);

    // Back: the same code is polled again, no new request.
    await step('Escape');
    expect(topScreen(host)).toBe('login');
    expect(code(host)).toBe('418302');
    expect(startQuickConnect).toHaveBeenCalledTimes(1);
    const resumed = session.signal();
    expect(resumed?.aborted).toBe(false);

    // Leaving the screen ends it for good.
    await step('Escape');
    expect(topScreen(host)).toBe('onboarding');
    expect(resumed?.aborted).toBe(true);
    session.poll.resolve(AUTH);
    await settle();
    expect(topScreen(host)).toBe('onboarding');
  });

  it('pauses polling while the app is in the background and resumes in front', async () => {
    const setVisibility = (state: 'visible' | 'hidden'): void => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const session = fakeSession('418302');
    vi.mocked(startQuickConnect).mockResolvedValue(session);
    const { host } = await openLogin();
    const first = session.signal();
    expect(first?.aborted).toBe(false);

    setVisibility('hidden');
    await settle();
    expect(first?.aborted).toBe(true);

    setVisibility('visible');
    await settle();
    expect(code(host)).toBe('418302');
    expect(startQuickConnect).toHaveBeenCalledTimes(1);
    expect(session.signal()).not.toBe(first);
    expect(session.signal()?.aborted).toBe(false);
  });

  it('goes straight to the password sign-in when Quick Connect is off', async () => {
    vi.mocked(isQuickConnectEnabled).mockResolvedValue(false);
    const { host } = await openLogin();
    expect(byTestId(host, 'screen-login')?.getAttribute('data-phase')).toBe('password');
    expect(byTestId(host, 'login-users')).not.toBeNull();
    expect(startQuickConnect).not.toHaveBeenCalled();
    expect(byTestId(host, 'quick-connect-scan')).toBeNull();
    expect(byTestId(host, 'quick-connect-qr')).toBeNull();
  });
});

describe('Quick Connect QR code', () => {
  const qrValue = (host: HTMLElement): string | null =>
    byTestId(host, 'quick-connect-qr')?.getAttribute('data-value') ?? null;

  it('links the server’s Quick Connect page with the code filled in', async () => {
    vi.mocked(startQuickConnect).mockResolvedValue(fakeSession('418302'));
    const { host } = await openLogin();
    expect(qrValue(host)).toBe('https://jf.example.com/web/#/quickconnect?code=418302');
    expect(byTestId(host, 'quick-connect-qr')?.querySelector('svg path')).not.toBeNull();
    expect(byTestId(host, 'quick-connect-scan')?.textContent).toContain(
      'Scan with your phone and approve',
    );
    // A public address: no same-network hint.
    expect(byTestId(host, 'quick-connect-scan-local')).toBeNull();
    // Focus and the password path are unchanged.
    expect(focusedText(host)).toBe('Sign In with Password');
  });

  it('follows a replaced code', async () => {
    const first = fakeSession('418302');
    vi.mocked(startQuickConnect)
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(fakeSession('905117'));
    const { host } = await openLogin();
    expect(qrValue(host)).toContain('code=418302');

    first.poll.reject(new QuickConnectExpiredError());
    await settle();
    expect(qrValue(host)).toBe('https://jf.example.com/web/#/quickconnect?code=905117');
  });

  it('keeps a sub-path and names the network for a LAN address', async () => {
    vi.mocked(connectToServer).mockResolvedValue({
      ...SERVER,
      address: 'http://192.168.1.10:8096/jellyfin',
    });
    vi.mocked(startQuickConnect).mockResolvedValue(fakeSession('123456'));
    const { host } = await openLogin();
    expect(qrValue(host)).toBe('http://192.168.1.10:8096/jellyfin/web/#/quickconnect?code=123456');
    expect(byTestId(host, 'quick-connect-scan-local')?.textContent).toContain('same network');
  });

  it('shows an empty tile until a code is there', async () => {
    const pending = deferred<QuickConnectSession>();
    vi.mocked(startQuickConnect).mockReturnValue(pending.promise);
    const { host } = await openLogin();
    expect(byTestId(host, 'quick-connect-qr')).toBeNull();
    const empty = byTestId(host, 'quick-connect-qr-empty');
    expect(empty).not.toBeNull();

    pending.resolve(fakeSession('418302'));
    await settle();
    expect(byTestId(host, 'quick-connect-qr-empty')).toBeNull();
    const tile = byTestId(host, 'quick-connect-qr');
    // The placeholder had exactly the tile's size: nothing moves.
    expect(tile?.style.width).toBe(empty?.style.width);
  });

  it('is left out for a loopback address a phone cannot open', async () => {
    vi.mocked(connectToServer).mockResolvedValue({ ...SERVER, address: 'http://localhost:8096' });
    vi.mocked(startQuickConnect).mockResolvedValue(fakeSession('418302'));
    const { host } = await openLogin();
    expect(code(host)).toBe('418302');
    expect(byTestId(host, 'quick-connect-scan')).toBeNull();
  });
});

describe('password sign-in', () => {
  beforeEach(() => {
    vi.mocked(isQuickConnectEnabled).mockResolvedValue(false);
  });

  it('keeps everything typed after a wrong password, then signs in', async () => {
    vi.mocked(authenticateByName)
      .mockRejectedValueOnce(new AuthenticationError())
      .mockResolvedValueOnce(AUTH);
    const { host, services } = await openLogin();
    expect(focusedText(host)).toBe('login-user-u1');

    await step('Enter'); // Anna → form, keyboard focused, password field active
    expect(byTestId(host, 'login-user')?.textContent).toContain('Anna');
    typeText('wrong');
    press('Enter');
    await settle();

    expect(authenticateByName).toHaveBeenCalledTimes(1);
    expect(vi.mocked(authenticateByName).mock.calls[0]?.slice(1, 3)).toEqual(['Anna', 'wrong']);
    expect(byTestId(host, 'login-status')?.textContent).toBe('Username or password is incorrect.');
    expect(byTestId(host, 'field-password')?.textContent).toContain('•••••');
    expect(topScreen(host)).toBe('login');

    typeText('!');
    expect(byTestId(host, 'login-status')?.textContent).toBe('');
    press('Enter');
    await settle();
    expect(vi.mocked(authenticateByName).mock.calls[1]?.slice(1, 3)).toEqual(['Anna', 'wrong!']);
    expect(services.profileStore.get().activeProfile?.user.id).toBe('u1');
    expect(topScreen(host)).toBe('home');
  });

  it('reports an unreachable server as such', async () => {
    vi.mocked(authenticateByName).mockRejectedValue(new NetworkError('offline'));
    const { host } = await openLogin();
    await step('Enter');
    typeText('pw');
    press('Enter');
    await settle();
    expect(byTestId(host, 'login-status')?.textContent).toBe(
      'Living Room can’t be reached right now.',
    );
  });

  it('treats a network error as wrong credentials while the server still answers', async () => {
    // Proxies often answer 401 without CORS headers: the browser only reports a network error.
    vi.mocked(authenticateByName).mockRejectedValue(new NetworkError('cors'));
    vi.mocked(fetchServerInfo).mockResolvedValue(SERVER);
    const { host } = await openLogin();
    await step('Enter');
    typeText('pw');
    press('Enter');
    await settle();
    expect(byTestId(host, 'login-status')?.textContent).toBe('Username or password is incorrect.');
  });

  it('signs a user without a password in right away', async () => {
    vi.mocked(authenticateByName).mockResolvedValue({ ...AUTH, user: { id: 'u2', name: 'Kids' } });
    const { host } = await openLogin();
    await step('ArrowRight');
    expect(focusedText(host)).toBe('login-user-u2');
    await step('Enter');
    expect(vi.mocked(authenticateByName).mock.calls[0]?.slice(1, 3)).toEqual(['Kids', '']);
    expect(topScreen(host)).toBe('home');
  });

  it('asks for the name of another user; Back returns to the user choice', async () => {
    vi.mocked(authenticateByName).mockResolvedValue(AUTH);
    const { host } = await openLogin();
    await step('ArrowRight');
    await step('ArrowRight');
    expect(focusedText(host)).toBe('login-user-other');
    await step('Enter');
    expect(byTestId(host, 'field-username')).not.toBeNull();

    typeText('anna');
    press('Enter'); // user name done → password
    typeText('pw');
    press('Enter');
    await settle();
    expect(vi.mocked(authenticateByName).mock.calls[0]?.slice(1, 3)).toEqual(['anna', 'pw']);
  });

  it('Back goes form → user choice → previous screen, one step at a time', async () => {
    const { host } = await openLogin();
    await step('Enter');
    expect(byTestId(host, 'login-form')).not.toBeNull();
    await step('Escape');
    expect(byTestId(host, 'login-users')).not.toBeNull();
    expect(focusedText(host)).toBe('login-user-u1');
    await step('Escape');
    expect(topScreen(host)).toBe('onboarding');
  });

  it('Back while signing in cancels the request and keeps the form', async () => {
    const pending = deferred<AuthResult>();
    vi.mocked(authenticateByName).mockReturnValue(pending.promise);
    const { host } = await openLogin();
    await step('Enter');
    typeText('pw');
    press('Enter');
    await settle();
    expect(byTestId(host, 'login-status')?.textContent).toBe('Signing in…');
    const signal = vi.mocked(authenticateByName).mock.calls[0]?.[3]?.signal;

    await step('Escape');
    expect(signal?.aborted).toBe(true);
    expect(byTestId(host, 'login-form')).not.toBeNull();
    pending.resolve(AUTH);
    await settle();
    expect(topScreen(host)).toBe('login');
  });
});
