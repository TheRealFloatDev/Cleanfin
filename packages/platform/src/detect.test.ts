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
    expect(detectPlatform(UA_DESKTOP, { webOSSystem: { deviceInfo: '{}' } })).toBe('webos');
    expect(detectPlatform(UA_DESKTOP, { PalmSystem: { launchParams: '{}' } })).toBe('webos');
    expect(detectPlatform(UA_DESKTOP, { tizen: { application: {} } })).toBe('tizen');
    expect(detectPlatform(UA_DESKTOP, {})).toBe('browser');
  });

  it('ignores DOM elements exposed as named window properties', () => {
    // Browsers expose `<div id="tizen">` as `window.tizen` (jsdom does not
    // implement named access, so the window-like object is built by hand).
    for (const id of ['tizen', 'webOSSystem', 'PalmSystem']) {
      const el = document.createElement('div');
      el.id = id;
      expect(detectPlatform(UA_DESKTOP, { [id]: el })).toBe('browser');
    }
    // Several elements with that id: `window.tizen` is an HTMLCollection.
    const parent = document.createElement('div');
    parent.innerHTML = '<p id="tizen"></p><p id="tizen"></p>';
    expect(detectPlatform(UA_DESKTOP, { tizen: parent.children })).toBe('browser');
    // A form whose controls happen to carry the expected member names.
    const form = document.createElement('form');
    form.innerHTML = '<input name="application"><input name="deviceInfo">';
    expect(detectPlatform(UA_DESKTOP, { tizen: form, webOSSystem: form })).toBe('browser');
  });

  it('ignores globals without the expected members', () => {
    expect(detectPlatform(UA_DESKTOP, { tizen: {}, webOSSystem: 'x', PalmSystem: 1 })).toBe(
      'browser',
    );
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
    const win = fakeWindow({ webOSSystem: { value: { deviceInfo: '{}' } } });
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
