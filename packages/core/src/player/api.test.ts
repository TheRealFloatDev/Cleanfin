import { describe, expect, it } from 'vitest';
import { HttpError, NetworkError, UnauthorizedError } from '../http/errors';
import { createUserSession } from '../session';
import { createMockFetch, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { createPlayerApi } from './api';

const PROFILE = {
  id: 'srv:u',
  server: { id: 'srv', name: 'S', address: 'http://jf', version: '10.11.0' },
  user: { id: 'u', name: 'U' },
  accessToken: 'tok',
  lastUsedAt: 0,
};

describe('createUserSession', () => {
  it('passes onUnauthorized to the API client', async () => {
    const mock = createMockFetch().on('GET', '/Items/x', new Response('', { status: 401 }));
    const seen: UnauthorizedError[] = [];
    const session = createUserSession(PROFILE, {
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: mock.fetch,
      onUnauthorized: (e) => seen.push(e),
    });
    await expect(session.api.get('/Items/x')).rejects.toBeInstanceOf(UnauthorizedError);
    expect(seen).toHaveLength(1);
  });
});

describe('createPlayerApi', () => {
  it('downloads subtitle text and maps failures', async () => {
    const mock = createMockFetch()
      .on('GET', '/sub.vtt', new Response('WEBVTT\n', { status: 200 }))
      .on('GET', '/missing.vtt', new Response('', { status: 404 }));
    const session = createUserSession(PROFILE, { device: TEST_DEVICE, client: TEST_CLIENT });
    const api = createPlayerApi(session, { fetch: mock.fetch });
    const signal = new AbortController().signal;
    expect(await api.fetchText('http://jf/sub.vtt?ApiKey=tok', signal)).toBe('WEBVTT\n');
    await expect(api.fetchText('http://jf/missing.vtt?ApiKey=tok', signal)).rejects.toBeInstanceOf(
      HttpError,
    );
    const failing = createPlayerApi(session, {
      fetch: () => Promise.reject(new TypeError('offline')),
    });
    const error: unknown = await failing
      .fetchText('http://jf/x.vtt?ApiKey=tok', signal)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).url).toBe('http://jf/x.vtt?ApiKey=REDACTED');
  });

  it('sends reports and stops transcodes through the session', async () => {
    const mock = createMockFetch()
      .on('POST', '/Sessions/Playing', new Response(null, { status: 204 }))
      .on('DELETE', '/Videos/ActiveEncodings', new Response(null, { status: 204 }));
    const session = createUserSession(PROFILE, {
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: mock.fetch,
    });
    const api = createPlayerApi(session);
    await api.reportStart({ itemId: 'i', method: 'directPlay', positionSeconds: 1 });
    await api.stopTranscoding('ps1');
    expect(mock.last('/Sessions/Playing')?.body).toMatchObject({ ItemId: 'i', PositionTicks: 1e7 });
    expect(mock.last('/Videos/ActiveEncodings')?.url.searchParams.get('playSessionId')).toBe('ps1');
  });
});
