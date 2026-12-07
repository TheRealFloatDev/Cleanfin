import { describe, expect, it } from 'vitest';
import { createMockFetch, empty, json, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { buildAuthorizationHeader } from './authorization';
import { createApiClient } from './client';
import {
  AbortedError,
  HttpError,
  isAbortError,
  NetworkError,
  TimeoutError,
  UnauthorizedError,
} from './errors';
import { toQueryString } from './query';

describe('buildAuthorizationHeader', () => {
  it('builds the MediaBrowser header without token', () => {
    expect(buildAuthorizationHeader(TEST_CLIENT, TEST_DEVICE)).toBe(
      'MediaBrowser Client="Cleanfin", Device="Test%20TV", DeviceId="device-1", Version="1.2.3"',
    );
  });

  it('appends the token and percent-encodes quotes, commas and non-ASCII', () => {
    const header = buildAuthorizationHeader(
      TEST_CLIENT,
      { deviceName: 'Wohnzimmer "LG", Größe 55', deviceId: 'a=b' },
      'tok"en',
    );
    expect(header).toBe(
      'MediaBrowser Client="Cleanfin", Device="Wohnzimmer%20%22LG%22%2C%20Gr%C3%B6%C3%9Fe%2055", DeviceId="a%3Db", Version="1.2.3", Token="tok%22en"',
    );
    // Only Latin-1 is valid in header values.
    expect(/^[\x20-\x7e]*$/.test(header)).toBe(true);
  });
});

describe('toQueryString', () => {
  it('skips empty values and joins arrays with commas', () => {
    expect(
      toQueryString({ a: 1, b: undefined, c: null, d: ['x', 'y'], e: [], f: true, g: 'a b' }),
    ).toBe('a=1&d=x%2Cy&f=true&g=a+b');
  });
});

describe('createApiClient', () => {
  const make = (mock: ReturnType<typeof createMockFetch>, token?: string, timeoutMs?: number) =>
    createApiClient({
      address: 'http://srv:8096/jf/',
      accessToken: token,
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: mock.fetch,
      timeoutMs,
    });

  it('sends auth header, JSON body and query, and parses JSON', async () => {
    const mock = createMockFetch().on('POST', '/jf/Things', json({ ok: 1 }));
    const api = make(mock, 'secret');
    expect(api.address).toBe('http://srv:8096/jf');
    const result = await api.post<{ ok: number }>('/Things', { query: { a: 'b' }, body: { X: 1 } });
    expect(result).toEqual({ ok: 1 });
    const request = mock.requests[0];
    expect(request?.url.search).toBe('?a=b');
    expect(request?.body).toEqual({ X: 1 });
    expect(request?.headers['content-type']).toBe('application/json');
    expect(request?.headers.authorization).toContain('Token="secret"');
  });

  it('returns undefined for empty bodies', async () => {
    const mock = createMockFetch().on('POST', '/jf/Empty', empty());
    await expect(make(mock).post('/Empty')).resolves.toBeUndefined();
  });

  it('maps 401 to UnauthorizedError and other statuses to HttpError', async () => {
    const mock = createMockFetch()
      .on('GET', '/jf/Auth', new Response('nope', { status: 401 }))
      .on('GET', '/jf/Boom', new Response('broken', { status: 500 }));
    const api = make(mock);
    const unauthorized = await api.get('/Auth').catch((e: unknown) => e);
    expect(unauthorized).toBeInstanceOf(UnauthorizedError);
    expect(unauthorized).toBeInstanceOf(HttpError);
    const boom = await api.get('/Boom').catch((e: unknown) => e);
    expect(boom).toBeInstanceOf(HttpError);
    expect((boom as HttpError).status).toBe(500);
    expect((boom as HttpError).body).toBe('broken');
    expect((boom as HttpError).name).toBe('HttpError');
  });

  it('maps fetch failures to NetworkError', async () => {
    const api = createApiClient({
      address: 'http://srv',
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const error = await api.get('/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).url).toBe('http://srv/x');
  });

  it('times out with TimeoutError', async () => {
    const mock = createMockFetch().on(
      'GET',
      '/jf/Slow',
      () => new Promise<Response>(() => undefined),
    );
    const error = await make(mock, undefined, 20)
      .get('/Slow')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TimeoutError);
    expect(error).toBeInstanceOf(NetworkError);
  });

  it('aborts through the caller signal with AbortedError', async () => {
    const mock = createMockFetch().on(
      'GET',
      '/jf/Slow',
      () => new Promise<Response>(() => undefined),
    );
    const controller = new AbortController();
    const pending = make(mock).get('/Slow', { signal: controller.signal });
    controller.abort();
    const error = await pending.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AbortedError);
    expect(isAbortError(error)).toBe(true);
    await expect(make(mock).get('/Slow', { signal: controller.signal })).rejects.toBeInstanceOf(
      AbortedError,
    );
  });

  it('builds URLs with optional token and switches tokens immutably', () => {
    const api = make(createMockFetch());
    expect(api.url('/Items', { a: 1 })).toBe('http://srv:8096/jf/Items?a=1');
    expect(api.url('/Items', {}, { withToken: true })).toBe('http://srv:8096/jf/Items');
    const authed = api.withAccessToken('t');
    expect(api.accessToken).toBeUndefined();
    expect(authed.url('/Items', { a: 1 }, { withToken: true })).toBe(
      'http://srv:8096/jf/Items?a=1&ApiKey=t',
    );
    expect(authed.authorizationHeader()).toContain('Token="t"');
  });

  it('redacts secrets and tokens in error URLs and messages', async () => {
    const mock = createMockFetch()
      .on('GET', '/jf/QuickConnect/Connect', new Response('', { status: 500 }))
      .on('GET', '/jf/Gone', new Response('', { status: 401 }));
    const api = make(mock);
    const http = await api
      .get('/QuickConnect/Connect', { query: { secret: 's3cr3t', x: 1 } })
      .catch((e: unknown) => e);
    expect(http).toBeInstanceOf(HttpError);
    expect((http as HttpError).url).toBe(
      'http://srv:8096/jf/QuickConnect/Connect?secret=REDACTED&x=1',
    );
    expect((http as HttpError).message).not.toContain('s3cr3t');

    const unauthorized = await api
      .get('/Gone', { query: { api_key: 'k1', ApiKey: 'k2', Token: 'k3', SECRET: 'k4' } })
      .catch((e: unknown) => e);
    expect(unauthorized).toBeInstanceOf(UnauthorizedError);
    for (const value of ['k1', 'k2', 'k3', 'k4']) {
      expect((unauthorized as UnauthorizedError).url).not.toContain(value);
      expect((unauthorized as UnauthorizedError).message).not.toContain(value);
    }

    const failing = createApiClient({
      address: 'http://srv:8096',
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: () => Promise.reject(new TypeError('offline')),
    });
    const network = await failing
      .get('/QuickConnect/Connect', { query: { secret: 's3cr3t' } })
      .catch((e: unknown) => e);
    expect(network).toBeInstanceOf(NetworkError);
    expect((network as NetworkError).url).toBe(
      'http://srv:8096/QuickConnect/Connect?secret=REDACTED',
    );
    const slow = createApiClient({
      address: 'http://srv:8096',
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      timeoutMs: 5,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    });
    const timeout = await slow
      .get('/QuickConnect/Connect', { query: { secret: 's3cr3t' } })
      .catch((e: unknown) => e);
    expect(timeout).toBeInstanceOf(TimeoutError);
    expect((timeout as TimeoutError).url).not.toContain('s3cr3t');
  });

  it('calls onUnauthorized once per client for 401s of authenticated requests', async () => {
    const mock = createMockFetch()
      .on('GET', '/Users/Me', new Response('', { status: 401 }))
      .on('GET', '/Ok', { ok: true });
    const calls: UnauthorizedError[] = [];
    const anonymous = createApiClient({
      address: 'http://srv:8096',
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: mock.fetch,
      onUnauthorized: (error) => {
        calls.push(error);
      },
    });
    // Without a token (e.g. a wrong password): not a revoked session.
    await expect(anonymous.get('/Users/Me')).rejects.toBeInstanceOf(UnauthorizedError);
    expect(calls).toHaveLength(0);

    const authed = anonymous.withAccessToken('t');
    await expect(authed.get('/Ok')).resolves.toEqual({ ok: true });
    await expect(authed.get('/Users/Me')).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(authed.get('/Users/Me')).rejects.toBeInstanceOf(UnauthorizedError);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBeInstanceOf(UnauthorizedError);

    // A throwing callback does not replace the error.
    const throwing = createApiClient({
      address: 'http://srv:8096',
      accessToken: 't',
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: mock.fetch,
      onUnauthorized: () => {
        throw new Error('boom');
      },
    });
    await expect(throwing.get('/Users/Me')).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('reports status-less failures of authenticated requests (not timeouts, not aborts)', async () => {
    const calls: NetworkError[] = [];
    const failing: typeof fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    const make = (accessToken?: string, fetchFn: typeof fetch = failing, timeoutMs?: number) =>
      createApiClient({
        address: 'http://srv:8096',
        accessToken,
        device: TEST_DEVICE,
        client: TEST_CLIENT,
        fetch: fetchFn,
        timeoutMs,
        onNetworkError: (error) => {
          calls.push(error);
        },
      });
    await expect(make().get('/Users/Me')).rejects.toBeInstanceOf(NetworkError);
    expect(calls).toHaveLength(0); // no token: nothing to probe

    await expect(make('t').get('/Users/Me')).rejects.toBeInstanceOf(NetworkError);
    await expect(make('t').get('/Users/Me')).rejects.toBeInstanceOf(NetworkError);
    expect(calls).toHaveLength(2);

    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    await expect(make('t', hanging, 5).get('/Slow')).rejects.toBeInstanceOf(TimeoutError);
    const controller = new AbortController();
    const aborted = make('t', hanging).get('/Slow', { signal: controller.signal });
    controller.abort();
    await expect(aborted).rejects.toBeInstanceOf(AbortedError);
    expect(calls).toHaveLength(2);
  });
});
