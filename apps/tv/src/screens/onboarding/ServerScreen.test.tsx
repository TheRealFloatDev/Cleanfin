import {
  connectToServer,
  InsecureServerError,
  NotJellyfinServerError,
  ServerConnectionError,
  ServerTooOldError,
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
  stopApp,
  topScreen,
  step,
  typeText,
} from '../screen-test-utils';

vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  return {
    ...actual,
    connectToServer: vi.fn(),
    // The login screen pushed after a successful connect: keep it loading.
    isQuickConnectEnabled: vi.fn(() => new Promise(() => undefined)),
    getPublicUsers: vi.fn(() => new Promise(() => undefined)),
  };
});

const connect = vi.mocked(connectToServer);
const SERVER: ServerInfo = {
  id: 'srv1',
  name: 'Living Room',
  address: 'https://jf.example.com',
  version: '10.11.2',
};

beforeEach(() => {
  connect.mockReset();
});
afterEach(() => {
  stopApp();
});

const statusTitle = (host: HTMLElement): string =>
  byTestId(host, 'server-status-title')?.textContent ?? '';

describe('server screen', () => {
  it('starts on the keyboard, connects with Enter after typing and opens the sign-in', async () => {
    connect.mockResolvedValue(SERVER);
    const { host, services } = await startApp();
    expect(topScreen(host)).toBe('onboarding');
    expect(focusedText(host)).toBe('1'); // first key of the URL layout
    const logo = host.querySelector('.ob-header .cf-logo-mark');
    expect(logo?.getAttribute('role')).toBe('img');
    expect(logo?.getAttribute('aria-label')).toBe('Cleanfin');

    typeText('jf.example.com');
    press('Enter');
    await settle();

    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect.mock.calls[0]?.[0]).toBe('jf.example.com');
    expect(topScreen(host)).toBe('login');
    expect(services.profileStore.get().recentAddresses).toEqual(['https://jf.example.com']);
  });

  it('shows a calm loading state that Back cancels', async () => {
    const pending = deferred<ServerInfo>();
    connect.mockReturnValue(pending.promise);
    const { host } = await startApp();
    typeText('slow.example.com');
    press('Enter');
    await settle();

    expect(statusTitle(host)).toBe('Connecting to slow.example.com…');
    const signal = connect.mock.calls[0]?.[1].signal;
    expect(signal?.aborted).toBe(false);

    press('Escape'); // Back: cancel, stay on the screen (no exit prompt)
    await settle();
    expect(signal?.aborted).toBe(true);
    expect(statusTitle(host)).toBe('');
    expect(topScreen(host)).toBe('onboarding');
    expect(byTestId(host, 'exit-prompt')).toBeNull();

    // A late answer of the cancelled attempt changes nothing.
    pending.resolve(SERVER);
    await settle();
    expect(topScreen(host)).toBe('onboarding');
  });

  it.each([
    [
      'unreachable',
      (): Error => new ServerConnectionError('nowhere', []),
      'Server Not Reachable',
      'Check the address and make sure the server is running.',
    ],
    [
      'not Jellyfin',
      (): Error => new NotJellyfinServerError('https://example.com'),
      'No Jellyfin Server Found',
      'Something answered at this address, but it is not Jellyfin.',
    ],
    [
      'too old',
      (): Error => new ServerTooOldError('10.10.7', '10.11.0', 'https://old.example.com'),
      'Server Update Needed',
      'Cleanfin needs Jellyfin 10.11 or newer. This server runs 10.10.7.',
    ],
  ])('explains "%s" and keeps the address', async (_name, makeError, title, body) => {
    connect.mockRejectedValue(makeError());
    const { host } = await startApp();
    typeText('x.example.com');
    press('Enter');
    await settle();

    expect(topScreen(host)).toBe('onboarding');
    expect(statusTitle(host)).toBe(title);
    expect(byTestId(host, 'server-status')?.textContent).toContain(body);
    expect(host.querySelector('.cf-textfield__text')?.textContent).toBe('x.example.com');

    // Editing the address clears the message.
    typeText('m');
    expect(statusTitle(host)).toBe('');
  });

  it('offers "Try Again" when the server is unreachable', async () => {
    connect.mockRejectedValueOnce(new ServerConnectionError('x', [])).mockResolvedValue(SERVER);
    const { host } = await startApp();
    typeText('x.example.com');
    press('Enter');
    await settle();
    press('ArrowLeft'); // keyboard → form column (the button)
    expect(focusedText(host)).toBe('Try Again');
    press('Enter');
    await settle();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(topScreen(host)).toBe('login');
  });

  it('asks before using an unencrypted connection; Cancel is the default', async () => {
    const insecureServer = { ...SERVER, address: 'http://media.example.org:8096' };
    connect.mockRejectedValue(new InsecureServerError(insecureServer, []));
    const { host } = await startApp();
    typeText('media.example.org');
    press('Enter');
    await settle();

    const dialog = host.querySelector('.cf-dialog');
    expect(dialog?.textContent).toContain('Connection Is Not Encrypted');
    expect(dialog?.textContent).toContain('media.example.org:8096');
    expect(focusedText(host)).toBe('Cancel');

    await step('Enter'); // Cancel
    expect(topScreen(host)).toBe('onboarding');
    expect(host.querySelector('.cf-dialog')).toBeNull();

    // Again, this time "Connect Anyway": no second probe, the found server is used.
    await step('ArrowLeft');
    await step('Enter');
    expect(focusedText(host)).toBe('Cancel');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('Connect Anyway');
    press('Enter');
    await settle();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(topScreen(host)).toBe('login');
  });

  it('Back on the dialog closes only the dialog', async () => {
    connect.mockRejectedValue(new InsecureServerError(SERVER, []));
    const { host } = await startApp();
    typeText('media.example.org');
    press('Enter');
    await settle();
    expect(focusedText(host)).toBe('Cancel');
    press('Escape');
    await settle();
    expect(topScreen(host)).toBe('onboarding');
    expect(byTestId(host, 'exit-prompt')).toBeNull();
    expect(focusedText(host)).not.toBe('Cancel');
  });

  it('connects to a recent address with one OK', async () => {
    connect.mockResolvedValue(SERVER);
    const { host, services } = await startApp();
    services.profileStore.addRecentAddress('https://jf.example.com');
    await settle();
    expect(byTestId(host, 'recent-servers')?.textContent).toContain('jf.example.com');

    press('ArrowLeft'); // to the form column; the Connect button is disabled (empty)
    expect(focusedText(host)).toBe('jf.example.com');
    press('Enter');
    await settle();
    expect(connect.mock.calls[0]?.[0]).toBe('https://jf.example.com');
    expect(topScreen(host)).toBe('login');
  });

  it('marks plain-http recent addresses as unencrypted', async () => {
    const { host, services } = await startApp();
    services.profileStore.addRecentAddress('https://jf.example.com');
    services.profileStore.addRecentAddress('http://cabin.lan:8096');
    await settle();
    const pills = [
      ...(byTestId(host, 'recent-servers')?.querySelectorAll('.ob-recent__pill') ?? []),
    ];
    const marked = pills.map((p) => p.querySelector('.cf-icon--unlocked') !== null);
    const labels = pills.map(
      (p) => p.querySelector('.cf-control__label, .cf-pill__label')?.textContent ?? p.textContent,
    );
    expect(labels).toEqual(['cabin.lan:8096', 'jf.example.com']);
    expect(marked).toEqual([true, false]);
  });

  it('shows the exit prompt on Back at the root', async () => {
    const { host } = await startApp();
    press('Escape');
    await settle();
    expect(byTestId(host, 'exit-prompt')).not.toBeNull();
  });
});
