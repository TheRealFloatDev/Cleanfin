import { describe, expect, it } from 'vitest';
import { createApiClient, type FetchFn } from '../http/client';
import { createMockFetch, json, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { checkAccessToken } from './session-check';

const api = createApiClient({
  address: 'http://srv:8096',
  accessToken: 'tok',
  device: TEST_DEVICE,
  client: TEST_CLIENT,
});
const INFO = { Id: 'srv1', ServerName: 'Home', Version: '10.11.0' };

describe('checkAccessToken', () => {
  it('valid: the authenticated probe answers', async () => {
    const mock = createMockFetch()
      .on('GET', '/System/Info/Public', INFO)
      .on('GET', '/Users/Me', { Id: 'u1', Name: 'anna' });
    expect(await checkAccessToken(api, { fetch: mock.fetch })).toBe('valid');
    expect(mock.last('/Users/Me')?.headers.authorization).toContain('Token="tok"');
    expect(mock.last('/System/Info/Public')?.headers.authorization).not.toContain('Token=');
  });

  it('unauthorized: a real 401', async () => {
    const mock = createMockFetch()
      .on('GET', '/System/Info/Public', INFO)
      .on('GET', '/Users/Me', new Response('', { status: 401 }));
    expect(await checkAccessToken(api, { fetch: mock.fetch })).toBe('unauthorized');
  });

  it('suspect: server reachable, authenticated request fails without status (401 without CORS)', async () => {
    const fetchFn: FetchFn = (input) =>
      input.includes('/System/Info/Public')
        ? Promise.resolve(json(INFO))
        : Promise.reject(new TypeError('Failed to fetch'));
    expect(await checkAccessToken(api, { fetch: fetchFn })).toBe('suspect');
  });

  it('unreachable: the public probe fails too (offline)', async () => {
    const fetchFn: FetchFn = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await checkAccessToken(api, { fetch: fetchFn })).toBe('unreachable');
  });

  it('unknown: server errors prove nothing', async () => {
    const mock = createMockFetch()
      .on('GET', '/System/Info/Public', INFO)
      .on('GET', '/Users/Me', new Response('', { status: 503 }));
    expect(await checkAccessToken(api, { fetch: mock.fetch })).toBe('unknown');
  });
});
