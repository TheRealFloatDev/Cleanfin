import { describe, expect, it, vi } from 'vitest';
import { createTizenPlatform, TIZEN_MEDIA_KEYS } from './tizen';
import { fakeWindow, keyEvent } from './test-utils';

function tizenRuntime(supported: readonly string[] = TIZEN_MEDIA_KEYS) {
  const registered: string[] = [];
  const unregistered: string[] = [];
  const exit = vi.fn();
  const tizen = {
    tvinputdevice: {
      getSupportedKeys: () => supported.map((name) => ({ name, code: 0 })),
      registerKey: (name: string) => {
        registered.push(name);
      },
      unregisterKey: (name: string) => unregistered.push(name),
    },
    application: { getCurrentApplication: () => ({ exit }) },
  };
  return { tizen, registered, unregistered, exit };
}

describe('createTizenPlatform', () => {
  it('registers the supported media keys and unregisters them on dispose', () => {
    const rt = tizenRuntime(['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop']);
    const platform = createTizenPlatform({ window: fakeWindow({ tizen: { value: rt.tizen } }) });
    expect(rt.registered).toEqual(['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop']);
    expect(platform.registeredKeys).toEqual(rt.registered);
    platform.dispose();
    expect(rt.unregistered).toEqual(rt.registered);
  });

  it('keeps going when registerKey throws for a key', () => {
    const rt = tizenRuntime();
    rt.tizen.tvinputdevice.getSupportedKeys = () => {
      throw new Error('boom');
    };
    const original = rt.tizen.tvinputdevice.registerKey;
    rt.tizen.tvinputdevice.registerKey = (name: string) => {
      if (name === 'MediaStop') throw new Error('unsupported');
      original(name);
    };
    const platform = createTizenPlatform({ window: fakeWindow({ tizen: { value: rt.tizen } }) });
    expect(platform.registeredKeys).not.toContain('MediaStop');
    expect(platform.registeredKeys).toHaveLength(TIZEN_MEDIA_KEYS.length - 1);
  });

  it('maps Tizen remote key codes', () => {
    const platform = createTizenPlatform({ window: fakeWindow() });
    expect(platform.id).toBe('tizen');
    expect(platform.mapKey(keyEvent({ keyCode: 10009 }))).toBe('back');
    expect(platform.mapKey(keyEvent({ keyCode: 10252 }))).toBe('playPause');
    expect(platform.mapKey(keyEvent({ keyCode: 415 }))).toBe('play');
    platform.dispose();
  });

  it('exits through tizen.application, falling back to window.close', () => {
    const rt = tizenRuntime();
    createTizenPlatform({ window: fakeWindow({ tizen: { value: rt.tizen } }) }).exit();
    expect(rt.exit).toHaveBeenCalledTimes(1);

    const close = vi.fn();
    createTizenPlatform({ window: fakeWindow({ close: { value: close } }) }).exit();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('switches the screensaver through webapis.appcommon', () => {
    const setScreenSaver = vi.fn();
    const webapis = {
      appcommon: {
        AppCommonScreenSaverState: { SCREEN_SAVER_OFF: 0, SCREEN_SAVER_ON: 1 },
        setScreenSaver,
      },
    };
    const platform = createTizenPlatform({ window: fakeWindow({ webapis: { value: webapis } }) });
    platform.setScreensaverEnabled(false);
    platform.setScreensaverEnabled(true);
    expect(setScreenSaver.mock.calls.map((call): unknown => call[0])).toEqual([0, 1]);
    platform.dispose();
  });

  it('works without the Tizen runtime', () => {
    const platform = createTizenPlatform({ window: fakeWindow() });
    expect(platform.registeredKeys).toEqual([]);
    expect(() => {
      platform.setScreensaverEnabled(false);
    }).not.toThrow();
    platform.dispose();
  });
});
