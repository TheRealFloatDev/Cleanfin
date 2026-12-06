import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLunaClient } from './luna';
import { fakeBridgeFactory, fakeProbe, fakeWindow, type LunaHandler } from './test-utils';
import { createWebosPlatform, webosDeviceName, type WebosPlatform } from './webos';

const UA_WEBOS6 =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager';
const UA_WEBOS22 =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/87.0.4280.88 Safari/537.36 WebAppManager';

const SYSPROP = 'luna://com.webos.service.tv.systemproperty/getSystemInfo';
const DEVICE_ID = 'luna://com.webos.service.sm/deviceid/getIDs';

const A1_SYSTEM_INFO = {
  returnValue: true,
  modelName: 'OLED55A19LA',
  firmwareVersion: '03.30.85',
  sdkVersion: '6.4.0',
  UHD: 'true',
};

const LGUDID_OK = {
  returnValue: true,
  idList: [{ idType: 'LGUDID', idValue: '095f142a-1234-5678-9abc-def012345678' }],
};

function setup(
  handlers: Record<string, LunaHandler | 'hang'>,
  extra: { userAgent?: string; window?: Window; useHardwareId?: boolean } = {},
) {
  const fake = fakeBridgeFactory(handlers);
  const platform = createWebosPlatform({
    window: extra.window ?? window,
    userAgent: extra.userAgent ?? UA_WEBOS6,
    luna: createLunaClient({ createBridge: fake.factory, timeoutMs: 100 }),
    probe: fakeProbe(),
    ...(extra.useHardwareId === undefined ? {} : { useHardwareId: extra.useHardwareId }),
  });
  return { platform, fake };
}

describe('webOS platform', () => {
  let platform: WebosPlatform | undefined;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    platform?.dispose();
    platform = undefined;
    vi.useRealTimers();
  });

  describe('pointer (cursorStateChange)', () => {
    it('follows event.detail.visibility', () => {
      ({ platform } = setup({}));
      const seen: boolean[] = [];
      platform.pointerVisible.subscribe((v) => seen.push(v));
      document.dispatchEvent(
        new CustomEvent('cursorStateChange', { detail: { visibility: true } }),
      );
      expect(platform.pointerVisible.get()).toBe(true);
      document.dispatchEvent(
        new CustomEvent('cursorStateChange', { detail: { visibility: false } }),
      );
      expect(platform.pointerVisible.get()).toBe(false);
      expect(seen).toEqual([true, false]);
    });

    it('ignores events without a usable detail', () => {
      ({ platform } = setup({}));
      document.dispatchEvent(new CustomEvent('cursorStateChange'));
      expect(platform.pointerVisible.get()).toBe(false);
    });

    it('starts from webOSSystem.cursor.visibility', () => {
      const win = fakeWindow({ webOSSystem: { value: { cursor: { visibility: true } } } });
      ({ platform } = setup({}, { window: win }));
      expect(platform.pointerVisible.get()).toBe(true);
    });

    it('does not react to plain mouse moves (cursor events are authoritative)', () => {
      ({ platform } = setup({}));
      window.dispatchEvent(new MouseEvent('mousemove'));
      expect(platform.pointerVisible.get()).toBe(false);
    });
  });

  describe('visibility', () => {
    afterEach(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    });

    it('goes hidden on visibilitychange and visible on webOSRelaunch', () => {
      ({ platform } = setup({}));
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(platform.visibility.get()).toBe('hidden');
      document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: {} }));
      expect(platform.visibility.get()).toBe('visible');
    });
  });

  describe('device info', () => {
    it('uses the Luna model name and a hashed LGUDID', async () => {
      const { platform: p, fake } = setup({
        [SYSPROP]: () => A1_SYSTEM_INFO,
        [DEVICE_ID]: () => LGUDID_OK,
      });
      platform = p;
      const info = await p.getDeviceInfo();
      expect(info.deviceName).toBe('LG OLED55A19LA');
      expect(info.deviceId).toMatch(/^lg-[0-9a-f]{16}$/);
      expect(info.deviceId).not.toContain('095f142a');
      expect(fake.calls.find((c) => c.uri === DEVICE_ID)?.params).toEqual({ idType: ['LGUDID'] });
      expect(fake.calls.find((c) => c.uri === SYSPROP)?.params).toEqual({
        keys: ['modelName', 'firmwareVersion', 'sdkVersion', 'UHD'],
      });
    });

    it('derives the same id after a reinstall (storage wiped)', async () => {
      const handlers = { [SYSPROP]: () => A1_SYSTEM_INFO, [DEVICE_ID]: () => LGUDID_OK };
      const first = await setup(handlers).platform.getDeviceInfo();
      localStorage.clear();
      const second = await setup(handlers).platform.getDeviceInfo();
      expect(second.deviceId).toBe(first.deviceId);
    });

    it('keeps a stored id even if the LGUDID becomes available later', async () => {
      const first = await setup({}).platform.getDeviceInfo();
      expect(first.deviceId).toMatch(/^cf-/);
      const second = await setup({ [DEVICE_ID]: () => LGUDID_OK }).platform.getDeviceInfo();
      expect(second.deviceId).toBe(first.deviceId);
    });

    it('falls back to a generated id when getIDs fails', async () => {
      ({ platform } = setup({
        [SYSPROP]: () => A1_SYSTEM_INFO,
        [DEVICE_ID]: () => ({ returnValue: false, errorCode: 'ERR.002', errorText: 'internal' }),
      }));
      expect((await platform.getDeviceInfo()).deviceId).toMatch(/^cf-[0-9a-f]{32}$/);
    });

    it('does not ask for the LGUDID when disabled', async () => {
      const { platform: p, fake } = setup(
        { [DEVICE_ID]: () => LGUDID_OK },
        { useHardwareId: false },
      );
      platform = p;
      expect((await p.getDeviceInfo()).deviceId).toMatch(/^cf-/);
      expect(fake.calls.some((c) => c.uri === DEVICE_ID)).toBe(false);
    });

    it('falls back to webOSSystem.deviceInfo when Luna times out', async () => {
      vi.useFakeTimers();
      const win = fakeWindow({
        webOSSystem: { value: { deviceInfo: JSON.stringify({ modelName: '55UP75006LF' }) } },
      });
      ({ platform } = setup({ [SYSPROP]: 'hang', [DEVICE_ID]: 'hang' }, { window: win }));
      const pending = platform.getDeviceInfo();
      await vi.advanceTimersByTimeAsync(100);
      const info = await pending;
      expect(info.deviceName).toBe('LG 55UP75006LF');
      expect(info.deviceId).toMatch(/^cf-/);
    });

    it('works without any webOS globals', async () => {
      ({ platform } = setup({}));
      const info = await platform.getDeviceInfo();
      expect(info.deviceName).toBe('LG webOS TV');
    });

    it('caches the result', async () => {
      const { platform: p, fake } = setup({ [SYSPROP]: () => A1_SYSTEM_INFO });
      platform = p;
      await p.getDeviceInfo();
      await p.getDeviceInfo();
      await p.getMediaCapabilities();
      expect(fake.calls.filter((c) => c.uri === SYSPROP)).toHaveLength(1);
    });
  });

  describe('system info / version detection', () => {
    it('detects webOS 6 from Chromium 79', async () => {
      ({ platform } = setup({ [SYSPROP]: () => A1_SYSTEM_INFO }));
      expect(await platform.getSystemInfo()).toMatchObject({
        webosVersion: 6,
        webosVersionSource: 'userAgent',
        chromium: 79,
        modelName: 'OLED55A19LA',
        uhd: true,
      });
    });

    it('detects webOS 22 from Chromium 87', async () => {
      ({ platform } = setup({}, { userAgent: UA_WEBOS22 }));
      expect((await platform.getSystemInfo()).webosVersion).toBe(22);
    });

    it('prefers platformVersionMajor from webOSSystem.deviceInfo', async () => {
      const win = fakeWindow({
        webOSSystem: { value: { deviceInfo: '{"platformVersionMajor":"7"}' } },
      });
      ({ platform } = setup({}, { window: win }));
      expect(await platform.getSystemInfo()).toMatchObject({
        webosVersion: 22,
        webosVersionSource: 'deviceInfo',
      });
    });

    it('falls back to webOS 6 without any hint', async () => {
      ({ platform } = setup({}, { userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)' }));
      expect(await platform.getSystemInfo()).toMatchObject({
        webosVersion: 6,
        webosVersionSource: 'fallback',
      });
    });
  });

  it('caps capabilities to FHD on non-UHD models', async () => {
    ({ platform } = setup({ [SYSPROP]: () => ({ ...A1_SYSTEM_INFO, UHD: 'false' }) }));
    const caps = await platform.getMediaCapabilities();
    expect(caps.video.every((v) => v.maxWidth === 1920 && v.maxHeight === 1080)).toBe(true);
    expect(caps.hdr).toEqual([]);
    expect(caps.dolbyVision).toBeUndefined();
  });

  it('exit() calls window.close()', () => {
    const close = vi.fn();
    ({ platform } = setup({}, { window: fakeWindow({ close: { value: close } }) }));
    platform.exit();
    expect(close).toHaveBeenCalledOnce();
  });

  it('setScreensaverEnabled is a documented no-op', () => {
    ({ platform } = setup({}));
    expect(() => {
      platform?.setScreensaverEnabled(false);
    }).not.toThrow();
  });
});

describe('webosDeviceName', () => {
  it('prefixes LG once', () => {
    expect(webosDeviceName('OLED55A19LA')).toBe('LG OLED55A19LA');
    expect(webosDeviceName('LG Signature')).toBe('LG Signature');
    expect(webosDeviceName(null)).toBe('LG webOS TV');
  });
});
