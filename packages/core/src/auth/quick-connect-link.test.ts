import { describe, expect, it } from 'vitest';
import { quickConnectApprovalUrl } from './quick-connect-link';

const server = (address: string, version = '10.11.2') => ({ address, version });

describe('quickConnectApprovalUrl', () => {
  it.each([['10.11.0'], ['10.11.11'], ['12.4.0'], ['13.0.0'], ['10.9.0'], ['v12.0-rc7']])(
    'links the pre-filled Quick Connect page on %s',
    (version) => {
      expect(quickConnectApprovalUrl(server('http://192.168.1.10:8096', version), '123456')).toBe(
        'http://192.168.1.10:8096/web/#/quickconnect?code=123456',
      );
    },
  );

  it('omits the code for servers whose page cannot pre-fill it', () => {
    expect(quickConnectApprovalUrl(server('http://nas:8096', '10.8.13'), '123456')).toBe(
      'http://nas:8096/web/#/quickconnect',
    );
  });

  it('treats an unparseable version as current', () => {
    expect(quickConnectApprovalUrl(server('http://nas:8096', 'unknown'), '123456')).toBe(
      'http://nas:8096/web/#/quickconnect?code=123456',
    );
  });

  it('keeps a sub-path and tidies trailing and double slashes', () => {
    const expected = 'https://media.example.com/jellyfin/web/#/quickconnect?code=654321';
    expect(quickConnectApprovalUrl(server('https://media.example.com/jellyfin'), '654321')).toBe(
      expected,
    );
    expect(quickConnectApprovalUrl(server('https://media.example.com/jellyfin/'), '654321')).toBe(
      expected,
    );
    expect(
      quickConnectApprovalUrl(server('https://media.example.com//jellyfin///'), '654321'),
    ).toBe(expected);
    expect(quickConnectApprovalUrl(server('https://media.example.com/'), '654321')).toBe(
      'https://media.example.com/web/#/quickconnect?code=654321',
    );
    expect(quickConnectApprovalUrl(server('https://demo.jellyfin.org/stable'), '000123')).toBe(
      'https://demo.jellyfin.org/stable/web/#/quickconnect?code=000123',
    );
  });

  it('keeps the port and drops anything after the base path', () => {
    expect(quickConnectApprovalUrl(server('https://host.example:8920/jf?x=1#frag'), '111111')).toBe(
      'https://host.example:8920/jf/web/#/quickconnect?code=111111',
    );
  });

  it('strips spaces from a grouped code', () => {
    expect(quickConnectApprovalUrl(server('http://nas:8096'), '123 456')).toBe(
      'http://nas:8096/web/#/quickconnect?code=123456',
    );
  });

  it('carries nothing but the address and the code', () => {
    const url =
      quickConnectApprovalUrl(server('https://media.example.com/jellyfin'), '123456') ?? '';
    const query = url.slice(url.indexOf('?') + 1);
    expect(query).toBe('code=123456');
    expect(url).not.toMatch(/token|api_key|secret|userId/i);
  });

  it('returns null for addresses a phone cannot open', () => {
    expect(quickConnectApprovalUrl(server('http://localhost:8096'), '123456')).toBeNull();
    expect(quickConnectApprovalUrl(server('http://127.0.0.1:8096'), '123456')).toBeNull();
    expect(quickConnectApprovalUrl(server('http://[::1]:8096'), '123456')).toBeNull();
    expect(quickConnectApprovalUrl(server('not a url'), '123456')).toBeNull();
    expect(quickConnectApprovalUrl(server('ftp://nas'), '123456')).toBeNull();
  });

  it('accepts LAN and IPv6 addresses (same network as the TV)', () => {
    expect(quickConnectApprovalUrl(server('http://[fd00::10]:8096'), '123456')).toBe(
      'http://[fd00::10]:8096/web/#/quickconnect?code=123456',
    );
    expect(quickConnectApprovalUrl(server('http://jellyfin.local:8096'), '123456')).toBe(
      'http://jellyfin.local:8096/web/#/quickconnect?code=123456',
    );
  });
});
