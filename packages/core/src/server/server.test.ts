import { describe, expect, it } from 'vitest';
import { NotJellyfinServerError, ServerTooOldError } from '../http/errors';
import { createMockFetch, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { getServerAddressCandidates, isLocalNetworkHost, normalizeServerAddress } from './address';
import { connectToServer, InsecureServerError, ServerConnectionError } from './connect';
import { compareVersions, isSupportedServerVersion, parseVersion } from './version';

describe('normalizeServerAddress', () => {
  it.each([
    ['HTTP://NAS.Local:8096/', 'http://nas.local:8096'],
    ['https://media.example.com:443/jellyfin//', 'https://media.example.com/jellyfin'],
    ['https://demo.jellyfin.org/stable/web/index.html#/home', 'https://demo.jellyfin.org/stable'],
    ['http://host/web/', 'http://host'],
    ['http://[::1]:8096', 'http://[::1]:8096'],
    ['http://host:8096?x=1', 'http://host:8096'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeServerAddress(input)).toBe(expected);
  });

  it('rejects non-http URLs', () => {
    expect(normalizeServerAddress('ftp://host')).toBeNull();
    expect(normalizeServerAddress('not a url')).toBeNull();
  });
});

describe('getServerAddressCandidates', () => {
  it('tries LAN addresses on http:8096 first', () => {
    expect(getServerAddressCandidates('192.168.1.10')).toEqual([
      'http://192.168.1.10:8096',
      'http://192.168.1.10',
      'https://192.168.1.10:8920',
      'https://192.168.1.10',
    ]);
    expect(getServerAddressCandidates('nas')[0]).toBe('http://nas:8096');
    expect(getServerAddressCandidates('jellyfin.local')[0]).toBe('http://jellyfin.local:8096');
  });

  it('tries public hosts on https first and keeps the path prefix', () => {
    expect(getServerAddressCandidates(' media.example.com/jellyfin/ ')).toEqual([
      'https://media.example.com/jellyfin',
      'http://media.example.com/jellyfin',
      'http://media.example.com:8096/jellyfin',
      'https://media.example.com:8920/jellyfin',
    ]);
  });

  it('respects an explicit port', () => {
    expect(getServerAddressCandidates('10.0.0.2:8096')).toEqual([
      'http://10.0.0.2:8096',
      'https://10.0.0.2:8096',
    ]);
    expect(getServerAddressCandidates('example.com:8920')).toEqual([
      'https://example.com:8920',
      'http://example.com:8920',
    ]);
    expect(getServerAddressCandidates('[::1]:8096')[0]).toBe('http://[::1]:8096');
  });

  it('uses an explicit scheme as typed, then with the default port', () => {
    expect(getServerAddressCandidates('http://nas')).toEqual(['http://nas', 'http://nas:8096']);
    expect(getServerAddressCandidates('https://x.org/jf')).toEqual([
      'https://x.org/jf',
      'https://x.org:8920/jf',
    ]);
    expect(getServerAddressCandidates('http://nas:8096/')).toEqual(['http://nas:8096']);
  });

  it('rejects garbage', () => {
    expect(getServerAddressCandidates('')).toEqual([]);
    expect(getServerAddressCandidates('ftp://x')).toEqual([]);
    expect(getServerAddressCandidates('http://')).toEqual([]);
  });
});

describe('version comparison', () => {
  it('compares numerically, not lexically', () => {
    expect(compareVersions('10.9.0', '10.10.0')).toBe(-1);
    expect(compareVersions('10.11.0', '10.10.7')).toBe(1);
    expect(compareVersions('10.11', '10.11.0')).toBe(0);
    expect(compareVersions('10.11.0.0', '10.11.0')).toBe(0);
    expect(compareVersions('12.4.0', '10.11.0')).toBe(1);
  });

  it('orders pre-releases before releases', () => {
    expect(compareVersions('10.11.0-rc3', '10.11.0')).toBe(-1);
    expect(compareVersions('10.11.0-rc2', '10.11.0-rc10')).toBe(-1);
    expect(compareVersions('10.11.1-rc1', '10.11.0')).toBe(1);
    expect(parseVersion('v10.11.2')?.numbers).toEqual([10, 11, 2]);
  });

  it('checks the minimum version', () => {
    expect(isSupportedServerVersion('10.11.0')).toBe(true);
    expect(isSupportedServerVersion('10.11.11')).toBe(true);
    expect(isSupportedServerVersion('12.4.0')).toBe(true);
    expect(isSupportedServerVersion('10.10.7')).toBe(false);
    expect(isSupportedServerVersion('10.11.0-rc6')).toBe(false);
    expect(isSupportedServerVersion('garbage')).toBe(false);
  });
});

describe('connectToServer', () => {
  const info = (version: string) => ({
    Id: 'srv1',
    ServerName: 'Home',
    Version: version,
    ProductName: 'Jellyfin Server',
  });
  const opts = (mock: ReturnType<typeof createMockFetch>) => ({
    device: TEST_DEVICE,
    client: TEST_CLIENT,
    fetch: mock.fetch,
  });

  it('returns the most preferred reachable candidate', async () => {
    const mock = createMockFetch();
    const failing = mock.fetch;
    const fetchFn: typeof failing = (url, init) => {
      const u = new URL(url);
      if (u.port === '8096') return Promise.reject(new TypeError('refused'));
      return failing(url, init);
    };
    mock.on('GET', '/System/Info/Public', info('10.11.3'));
    const server = await connectToServer('192.168.1.10', { ...opts(mock), fetch: fetchFn });
    expect(server).toEqual({
      id: 'srv1',
      name: 'Home',
      address: 'http://192.168.1.10',
      version: '10.11.3',
    });
  });

  /** fetch that fails for https and answers http with the server info. */
  function httpOnly(version = '10.11.3') {
    const mock = createMockFetch().on('GET', /\/System\/Info\/Public$/, info(version));
    const fetchFn: typeof mock.fetch = (url, init) =>
      url.startsWith('https:')
        ? Promise.reject(new TypeError('TLS handshake failed'))
        : mock.fetch(url, init);
    return { ...opts(mock), fetch: fetchFn };
  }

  it('does not silently fall back to http for public host names', async () => {
    const error = await connectToServer('media.example.com', httpOnly()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InsecureServerError);
    expect((error as InsecureServerError).server).toEqual({
      id: 'srv1',
      name: 'Home',
      address: 'http://media.example.com',
      version: '10.11.3',
    });
    // Every https candidate was tried before giving up on https.
    expect((error as InsecureServerError).attempts.map((a) => a.address)).toEqual([
      'https://media.example.com',
      'https://media.example.com:8920',
    ]);
    const allowed = await connectToServer('media.example.com', {
      ...httpOnly(),
      allowInsecure: true,
    });
    expect(allowed.address).toBe('http://media.example.com');
    // Public IP literals count as public, too.
    await expect(connectToServer('203.0.113.7', httpOnly())).rejects.toBeInstanceOf(
      InsecureServerError,
    );
  });

  it('keeps plain http without asking for LAN hosts and explicit http:// input', async () => {
    for (const input of [
      '192.168.1.10',
      '10.0.0.2:8096',
      '172.20.1.1',
      '100.100.1.2',
      'nas',
      'jellyfin.local',
      '[fd00::1]:8096',
      'http://media.example.com',
    ]) {
      await expect(connectToServer(input, httpOnly()), input).resolves.toMatchObject({
        id: 'srv1',
      });
    }
    expect(isLocalNetworkHost('192.168.1.10')).toBe(true);
    expect(isLocalNetworkHost('172.32.0.1')).toBe(false);
    expect(isLocalNetworkHost('[2001:db8::1]')).toBe(false);
    expect(isLocalNetworkHost('[fe80::1]')).toBe(true);
    expect(isLocalNetworkHost('example.com')).toBe(false);
  });

  it('adopts the final URL after redirects as the canonical address', async () => {
    const mock = createMockFetch().on('GET', /\/System\/Info\/Public$/, info('10.11.3'));
    const redirecting: typeof mock.fetch = async (url, init) => {
      const response = await mock.fetch(url, init);
      const target = url.replace('https://media.example.com', 'https://media.example.com/jellyfin');
      Object.defineProperty(response, 'url', { value: target });
      Object.defineProperty(response, 'redirected', { value: target !== url });
      return response;
    };
    const server = await connectToServer('media.example.com', {
      ...opts(mock),
      fetch: redirecting,
    });
    expect(server.address).toBe('https://media.example.com/jellyfin');

    // A redirect from https to http on a public host is a downgrade, too.
    const downgrading: typeof mock.fetch = async (url, init) => {
      const response = await mock.fetch(url, init);
      Object.defineProperty(response, 'url', { value: url.replace('https:', 'http:') });
      return response;
    };
    const error = await connectToServer('https://media.example.com', {
      ...opts(mock),
      fetch: downgrading,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InsecureServerError);
    expect((error as InsecureServerError).server.address).toBe('http://media.example.com');
  });

  it('throws ServerTooOldError for old servers', async () => {
    const mock = createMockFetch().on('GET', '/System/Info/Public', info('10.10.7'));
    const error = await connectToServer('http://nas:8096', opts(mock)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerTooOldError);
    expect((error as ServerTooOldError).version).toBe('10.10.7');
  });

  it('throws NotJellyfinServerError when something else answers', async () => {
    const mock = createMockFetch().on('GET', '/System/Info/Public', { hello: 'world' });
    await expect(connectToServer('http://nas:8096', opts(mock))).rejects.toBeInstanceOf(
      NotJellyfinServerError,
    );
  });

  it('throws ServerConnectionError with all attempts when nothing answers', async () => {
    const error = await connectToServer('nas', {
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: () => Promise.reject(new TypeError('refused')),
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerConnectionError);
    expect((error as ServerConnectionError).attempts.map((a) => a.address)).toEqual(
      getServerAddressCandidates('nas'),
    );
  });
});
