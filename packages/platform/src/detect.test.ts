import { describe, expect, it } from 'vitest';
import { createPlatform, detectPlatform } from './index';
import { fakeWindow } from './test-utils';

const UA_WEBOS6 =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager';
const UA_TIZEN = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36';
const UA_DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0';

describe('detectPlatform', () => {
  it('detects webOS', () => {
    expect(detectPlatform(UA_WEBOS6)).toBe('webos');
  });

  it('detects Tizen', () => {
    expect(detectPlatform(UA_TIZEN)).toBe('tizen');
  });

  it('falls back to browser', () => {
    expect(detectPlatform(UA_DESKTOP)).toBe('browser');
  });

  it('trusts runtime globals over the user agent', () => {
    expect(detectPlatform(UA_DESKTOP, { webOSSystem: {} })).toBe('webos');
    expect(detectPlatform(UA_DESKTOP, { PalmSystem: {} })).toBe('webos');
    expect(detectPlatform(UA_DESKTOP, { tizen: {} })).toBe('tizen');
    expect(detectPlatform(UA_DESKTOP, {})).toBe('browser');
  });

  it('uses navigator.userAgent by default', () => {
    expect(detectPlatform()).toBe('browser'); // jsdom
  });
});

describe('createPlatform', () => {
  it.each([
    [UA_WEBOS6, 'webos'],
    [UA_TIZEN, 'tizen'],
    [UA_DESKTOP, 'browser'],
  ] as const)('creates the adapter for %s', (userAgent, id) => {
    const platform = createPlatform({ window, userAgent });
    expect(platform.id).toBe(id);
    platform.dispose();
  });

  it('detects webOS from injected globals', () => {
    const win = fakeWindow({ webOSSystem: { value: {} } });
    const platform = createPlatform({ window: win, userAgent: UA_DESKTOP });
    expect(platform.id).toBe('webos');
    platform.dispose();
  });

  it('can be forced', () => {
    const platform = createPlatform({ window, userAgent: UA_DESKTOP, force: 'webos' });
    expect(platform.id).toBe('webos');
    platform.dispose();
  });
});
