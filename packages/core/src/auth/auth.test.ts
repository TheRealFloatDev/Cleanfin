import { describe, expect, it } from 'vitest';
import { createApiClient } from '../http/client';
import { AbortedError, HttpError, NetworkError, UnauthorizedError } from '../http/errors';
import { createMockFetch, json, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import {
  isQuickConnectEnabled,
  QuickConnectDisabledError,
  QuickConnectExpiredError,
  startQuickConnect,
} from './quick-connect';
import { authenticateByName, createProfile, getPublicUsers, logout } from './users';

const AUTH_RESULT = {
  AccessToken: 'token-1',
  ServerId: 'srv1',
  User: { Id: 'u1', Name: 'Anna', PrimaryImageTag: 'av1', ServerId: 'srv1' },
};

function setup() {
  const mock = createMockFetch();
  const api = createApiClient({
    address: 'http://srv:8096',
    device: TEST_DEVICE,
    client: TEST_CLIENT,
    fetch: mock.fetch,
  });
  return { mock, api };
}

/** Deterministic polling: virtual clock, sleeps recorded instead of waited. */
function virtualTime() {
  let time = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => time,
    sleep: (ms: number, signal?: AbortSignal) => {
      if (signal?.aborted) return Promise.reject(new AbortedError());
      sleeps.push(ms);
      time += ms;
      return Promise.resolve();
    },
  };
}

describe('Quick Connect', () => {
  it('reports whether it is enabled', async () => {
    const { mock, api } = setup();
    mock.on('GET', '/QuickConnect/Enabled', true);
    await expect(isQuickConnectEnabled(api)).resolves.toBe(true);
  });

  it('runs initiate → poll with backoff → authenticate', async () => {
    const { mock, api } = setup();
    let polls = 0;
    mock
      .on('POST', '/QuickConnect/Initiate', {
        Code: '123456',
        Secret: 's3cr3t',
        Authenticated: false,
      })
      .on('GET', '/QuickConnect/Connect', () => {
        polls += 1;
        return json({ Code: '123456', Secret: 's3cr3t', Authenticated: polls >= 4 });
      })
      .on('POST', '/Users/AuthenticateWithQuickConnect', AUTH_RESULT);

    const session = await startQuickConnect(api);
    expect(session.code).toBe('123456');
    const clock = virtualTime();
    const result = await session.waitForAuthorization({
      initialIntervalMs: 1000,
      backoffFactor: 2,
      maxIntervalMs: 3000,
      now: clock.now,
      sleep: clock.sleep,
    });

    expect(result).toEqual({
      accessToken: 'token-1',
      serverId: 'srv1',
      user: { id: 'u1', name: 'Anna', primaryImageTag: 'av1' },
    });
    expect(polls).toBe(4);
    expect(clock.sleeps).toEqual([1000, 2000, 3000]);
    expect(mock.last('/QuickConnect/Connect')?.url.searchParams.get('secret')).toBe('s3cr3t');
    expect(mock.last('/Users/AuthenticateWithQuickConnect')?.body).toEqual({ Secret: 's3cr3t' });
  });

  it('stops polling when aborted', async () => {
    const { mock, api } = setup();
    mock
      .on('POST', '/QuickConnect/Initiate', { Code: '1', Secret: 's' })
      .on('GET', '/QuickConnect/Connect', { Authenticated: false });
    const session = await startQuickConnect(api);
    const controller = new AbortController();
    const pending = session.waitForAuthorization({
      signal: controller.signal,
      initialIntervalMs: 10_000,
    });
    setTimeout(() => {
      controller.abort();
    }, 5);
    await expect(pending).rejects.toBeInstanceOf(AbortedError);
    expect(mock.requests.filter((r) => r.url.pathname === '/QuickConnect/Connect')).toHaveLength(1);
  });

  it('fails with QuickConnectExpiredError when the secret is unknown or time runs out', async () => {
    const { mock, api } = setup();
    mock.on('POST', '/QuickConnect/Initiate', { Code: '1', Secret: 's' });
    mock.on('GET', '/QuickConnect/Connect', new Response('', { status: 404 }));
    const session = await startQuickConnect(api);
    await expect(session.waitForAuthorization()).rejects.toBeInstanceOf(QuickConnectExpiredError);

    const second = setup();
    second.mock
      .on('POST', '/QuickConnect/Initiate', { Code: '1', Secret: 's' })
      .on('GET', '/QuickConnect/Connect', { Authenticated: false });
    const clock = virtualTime();
    const session2 = await startQuickConnect(second.api);
    await expect(
      session2.waitForAuthorization({ timeoutMs: 5000, now: clock.now, sleep: clock.sleep }),
    ).rejects.toBeInstanceOf(QuickConnectExpiredError);
  });

  it('keeps polling through 5xx, timeouts and network errors with backoff', async () => {
    const { api } = setup();
    const outcomes: (() => Promise<Response>)[] = [
      () => Promise.resolve(new Response('', { status: 503 })),
      () => Promise.reject(new TypeError('offline')),
      () => Promise.resolve(new Response('', { status: 500 })),
      () => Promise.resolve(new Response('', { status: 502 })),
      () => Promise.reject(new TypeError('offline')),
      () => Promise.resolve(new Response('', { status: 504 })),
      () => Promise.resolve(json({ Authenticated: true })),
    ];
    let calls = 0;
    const flaky = createApiClient({
      address: api.address,
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: (url) => {
        if (url.includes('/QuickConnect/Initiate'))
          return Promise.resolve(json({ Code: '1', Secret: 's3cr3t' }));
        if (url.includes('/Users/AuthenticateWithQuickConnect'))
          return Promise.resolve(json(AUTH_RESULT));
        const outcome = outcomes[calls];
        calls += 1;
        return outcome ? outcome() : Promise.resolve(json({ Authenticated: true }));
      },
    });
    const clock = virtualTime();
    const session = await startQuickConnect(flaky);
    const result = await session.waitForAuthorization({
      now: clock.now,
      sleep: clock.sleep,
      initialIntervalMs: 1000,
      maxIntervalMs: 8000,
    });
    expect(result.accessToken).toBe('token-1');
    expect(calls).toBe(7);
    expect(clock.sleeps[0]).toBe(2000); // doubled after the failure
    expect(Math.max(...clock.sleeps)).toBeLessThanOrEqual(8000);
  });

  it('treats a timed-out poll as transient', async () => {
    const { api } = setup();
    let calls = 0;
    const slow = createApiClient({
      address: api.address,
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      timeoutMs: 5,
      fetch: (url, init) => {
        if (url.includes('/QuickConnect/Initiate'))
          return Promise.resolve(json({ Code: '1', Secret: 's' }));
        if (url.includes('/Users/AuthenticateWithQuickConnect'))
          return Promise.resolve(json(AUTH_RESULT));
        calls += 1;
        if (calls > 1) return Promise.resolve(json({ Authenticated: true }));
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      },
    });
    const clock = virtualTime();
    const session = await startQuickConnect(slow);
    await expect(
      session.waitForAuthorization({ now: clock.now, sleep: clock.sleep }),
    ).resolves.toMatchObject({ accessToken: 'token-1' });
    expect(calls).toBe(2);
  });

  it('gives up with the last transient error when the code lifetime ends', async () => {
    const { api } = setup();
    const offline = createApiClient({
      address: api.address,
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: (url) => {
        if (url.includes('/QuickConnect/Initiate'))
          return Promise.resolve(json({ Code: '1', Secret: 's3cr3t' }));
        return Promise.reject(new TypeError('offline'));
      },
    });
    const clock = virtualTime();
    const session = await startQuickConnect(offline);
    const error = await session
      .waitForAuthorization({ now: clock.now, sleep: clock.sleep, timeoutMs: 60_000 })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NetworkError);
    expect(
      JSON.stringify({ message: (error as Error).message, url: (error as NetworkError).url }),
    ).not.toContain('s3cr3t');
    expect(clock.sleeps.length).toBeGreaterThan(5);
  });

  it('stops on other 4xx answers without leaking the secret', async () => {
    const { mock, api } = setup();
    mock
      .on('POST', '/QuickConnect/Initiate', { Code: '1', Secret: 's3cr3t' })
      .on('GET', '/QuickConnect/Connect', new Response('bad', { status: 400 }));
    const session = await startQuickConnect(api);
    const clock = virtualTime();
    const error = await session
      .waitForAuthorization({ now: clock.now, sleep: clock.sleep })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(400);
    expect((error as HttpError).url).not.toContain('s3cr3t');
    expect((error as HttpError).message).not.toContain('s3cr3t');
    expect(clock.sleeps).toEqual([]);
  });

  it('reports a disabled server', async () => {
    const { mock, api } = setup();
    mock.on('POST', '/QuickConnect/Initiate', new Response('', { status: 401 }));
    await expect(startQuickConnect(api)).rejects.toBeInstanceOf(QuickConnectDisabledError);
  });
});

describe('password login and users', () => {
  it('authenticates by name', async () => {
    const { mock, api } = setup();
    mock.on('POST', '/Users/AuthenticateByName', AUTH_RESULT);
    const auth = await authenticateByName(api, 'Anna', 'pw');
    expect(auth.accessToken).toBe('token-1');
    expect(mock.last('/Users/AuthenticateByName')?.body).toEqual({ Username: 'Anna', Pw: 'pw' });
  });

  it('surfaces wrong credentials as UnauthorizedError', async () => {
    const { mock, api } = setup();
    mock.on('POST', '/Users/AuthenticateByName', new Response('', { status: 401 }));
    await expect(authenticateByName(api, 'Anna', 'x')).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('lists public users', async () => {
    const { mock, api } = setup();
    mock.on('GET', '/Users/Public', [
      { Id: 'u1', Name: 'Anna', HasPassword: false, ServerId: 'srv1', PrimaryImageTag: 't' },
      { Id: 'u2', Name: 'Ben', HasPassword: true, ServerId: 'srv1' },
      { Name: 'broken' },
    ]);
    expect(await getPublicUsers(api)).toEqual([
      { id: 'u1', name: 'Anna', primaryImageTag: 't', serverId: 'srv1', hasPassword: false },
      { id: 'u2', name: 'Ben', serverId: 'srv1', hasPassword: true },
    ]);
  });

  it('logs out with the session token', async () => {
    const { mock, api } = setup();
    mock.on('POST', '/Sessions/Logout', new Response(null, { status: 204 }));
    await logout(api.withAccessToken('token-1'));
    expect(mock.last('/Sessions/Logout')?.headers.authorization).toContain('Token="token-1"');
  });

  it('creates a profile from an auth result', () => {
    const server = { id: 'srv1', name: 'Home', address: 'http://srv:8096', version: '10.11.0' };
    const profile = createProfile(
      server,
      { accessToken: 't', serverId: 'srv1', user: { id: 'u1', name: 'Anna' } },
      42,
    );
    expect(profile).toEqual({
      id: 'srv1:u1',
      server,
      user: { id: 'u1', name: 'Anna' },
      accessToken: 't',
      lastUsedAt: 42,
    });
  });
});
