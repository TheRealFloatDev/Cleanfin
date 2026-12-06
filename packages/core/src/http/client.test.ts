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
      'http://srv:8096/jf/Items?a=1&api_key=t',
    );
    expect(authed.authorizationHeader()).toContain('Token="t"');
  });
});
