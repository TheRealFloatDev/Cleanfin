import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLunaClient } from './luna';
import {
  fakeBridgeFactory,
  fakeProbe,
  fakeWindow,
  type DelayedLunaHandler,
  type LunaHandler,
} from './test-utils';
import type { WebosCapabilityOverrides } from './webos-capabilities';
import {
  createWebosPlatform,
  DEFAULT_STARTUP_TIMEOUT_MS,
  webosDeviceName,
  type WebosPlatform,
} from './webos';

const UA_WEBOS6 =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager';
const UA_WEBOS22 =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/87.0.4280.88 Safari/537.36 WebAppManager';

const AV1_MIME = 'video/mp4; codecs="av01.0.13M.10"';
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
  handlers: Record<string, LunaHandler | DelayedLunaHandler | 'hang'>,
  extra: {
    userAgent?: string;
    window?: Window;
    useHardwareId?: boolean;
    lunaTimeoutMs?: number;
    capabilityOverrides?: WebosCapabilityOverrides;
  } = {},
) {
  const fake = fakeBridgeFactory(handlers);
  const platform = createWebosPlatform({
    window: extra.window ?? window,
    userAgent: extra.userAgent ?? UA_WEBOS6,
    luna: createLunaClient({ createBridge: fake.factory, timeoutMs: extra.lunaTimeoutMs ?? 100 }),
    probe: fakeProbe(),
    ...(extra.useHardwareId === undefined ? {} : { useHardwareId: extra.useHardwareId }),
    ...(extra.capabilityOverrides ? { capabilityOverrides: extra.capabilityOverrides } : {}),
  });
  return { platform, fake };
}

const late = (delayMs: number, handler: LunaHandler): DelayedLunaHandler => ({ delayMs, handler });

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

  describe('startup with a slow or silent Luna bridge', () => {
    it('uses a 600 ms startup limit', () => {
      expect(DEFAULT_STARTUP_TIMEOUT_MS).toBe(600);
    });

    it('starts the Luna calls at construction', () => {
      const { platform: p, fake } = setup({ [SYSPROP]: 'hang', [DEVICE_ID]: 'hang' });
      platform = p;
      expect(fake.calls.map((c) => c.uri).sort()).toEqual([DEVICE_ID, SYSPROP].sort());
    });

    it('does not ask for the LGUDID when an id is already stored', () => {
      localStorage.setItem('cleanfin:deviceId', 'cf-0123456789abcdef');
      const { platform: p, fake } = setup({ [SYSPROP]: 'hang', [DEVICE_ID]: 'hang' });
      platform = p;
      expect(fake.calls.some((c) => c.uri === DEVICE_ID)).toBe(false);
    });

    it('resolves capabilities and device info from local data after 600 ms', async () => {
      vi.useFakeTimers();
      const win = fakeWindow({
        webOSSystem: { value: { deviceInfo: JSON.stringify({ modelName: '55UP75006LF' }) } },
      });
      ({ platform } = setup(
        { [SYSPROP]: 'hang', [DEVICE_ID]: 'hang' },
        { window: win, lunaTimeoutMs: 3000 },
      ));
      let caps: unknown;
      let info: { deviceId: string; deviceName: string } | undefined;
      void platform.getMediaCapabilities().then((c) => (caps = c));
      void platform.getDeviceInfo().then((i) => (info = i));
      await vi.advanceTimersByTimeAsync(599);
      expect(caps).toBeUndefined();
      expect(info).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(caps).toMatchObject({ containers: ['mp4', 'mkv', 'ts', 'hls'] });
      expect(info).toEqual({
        deviceName: 'LG 55UP75006LF',
        deviceId: expect.stringMatching(/^cf-/) as unknown,
      });
    });

    it('uses Luna results that arrive within the limit', async () => {
      vi.useFakeTimers();
      ({ platform } = setup(
        {
          [SYSPROP]: late(300, () => ({ ...A1_SYSTEM_INFO, UHD: 'false' })),
          [DEVICE_ID]: late(300, () => LGUDID_OK),
        },
        { lunaTimeoutMs: 3000 },
      ));
      const caps = platform.getMediaCapabilities();
      const info = platform.getDeviceInfo();
      await vi.advanceTimersByTimeAsync(300);
      expect((await caps).video.every((v) => v.maxWidth === 1920)).toBe(true);
      expect(await info).toMatchObject({ deviceName: 'LG OLED55A19LA' });
      expect((await info).deviceId).toMatch(/^lg-/);
    });

    it('keeps the first-run random id when the LGUDID arrives too late', async () => {
      vi.useFakeTimers();
      const handlers = {
        [SYSPROP]: late(2000, () => A1_SYSTEM_INFO),
        [DEVICE_ID]: late(2000, () => LGUDID_OK),
      };
      const first = setup(handlers, { lunaTimeoutMs: 3000 }).platform;
      const pending = first.getDeviceInfo();
      await vi.advanceTimersByTimeAsync(600);
      const { deviceId } = await pending;
      expect(deviceId).toMatch(/^cf-/);
      await vi.advanceTimersByTimeAsync(2000); // late LGUDID answer
      expect(localStorage.getItem('cleanfin:deviceId')).toBe(deviceId);
      const later = await first.getDeviceInfo();
      expect(later.deviceId).toBe(deviceId);
      // The name is refined once Luna answered; the id stays.
      expect(later.deviceName).toBe('LG OLED55A19LA');
      first.dispose();

      // Next start: the stored id wins although the LGUDID now answers at once.
      ({ platform } = setup({ [SYSPROP]: () => A1_SYSTEM_INFO, [DEVICE_ID]: () => LGUDID_OK }));
      expect((await platform.getDeviceInfo()).deviceId).toBe(deviceId);
    });

    it('waits for the LGUDID up to the Luna timeout when storage is not persistent', async () => {
      vi.useFakeTimers();
      const win = fakeWindow({
        localStorage: {
          get() {
            throw new Error('SecurityError');
          },
        },
      });
      ({ platform } = setup(
        { [SYSPROP]: 'hang', [DEVICE_ID]: late(1500, () => LGUDID_OK) },
        { window: win, lunaTimeoutMs: 3000 },
      ));
      const pending = platform.getDeviceInfo();
      await vi.advanceTimersByTimeAsync(1500);
      expect((await pending).deviceId).toMatch(/^lg-/);
    });

    it('passes capability overrides through (DTS off by default)', async () => {
      ({ platform } = setup({ [SYSPROP]: () => A1_SYSTEM_INFO }));
      expect((await platform.getMediaCapabilities()).audio).not.toContain('dts');
      platform.dispose();
      ({ platform } = setup(
        { [SYSPROP]: () => A1_SYSTEM_INFO },
        { capabilityOverrides: { dts: true, passthrough: false } },
      ));
      const caps = await platform.getMediaCapabilities();
      expect(caps.audio).toContain('dts');
      expect(caps.audioPassthrough).toEqual([]);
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

    it('prefers the Chromium major over platformVersionMajor', async () => {
      const win = fakeWindow({
        webOSSystem: { value: { deviceInfo: '{"platformVersionMajor":"7"}' } },
      });
      ({ platform } = setup({}, { window: win }));
      expect(await platform.getSystemInfo()).toMatchObject({
        webosVersion: 6,
        webosVersionSource: 'userAgent',
      });
    });

    it('detects the real LG A1 (firmware 03.xx as platformVersionMajor) as webOS 6', async () => {
      const win = fakeWindow({
        webOSSystem: {
          value: {
            deviceInfo: JSON.stringify({
              modelName: 'OLED55A19LA',
              platformVersion: '03.30.85',
              platformVersionMajor: 3,
            }),
          },
        },
      });
      const fake = fakeBridgeFactory({ [SYSPROP]: () => A1_SYSTEM_INFO });
      platform = createWebosPlatform({
        window: win,
        userAgent: UA_WEBOS6,
        luna: createLunaClient({ createBridge: fake.factory, timeoutMs: 100 }),
        probe: fakeProbe([AV1_MIME]),
      });
      expect(await platform.getSystemInfo()).toMatchObject({
        webosVersion: 6,
        webosVersionSource: 'userAgent',
        chromium: 79,
        firmwareVersion: '03.30.85',
      });
      // webOS 6 capability entry: AV1 (probe-gated) is offered, webOS 4 would drop it.
      const caps = await platform.getMediaCapabilities();
      expect(caps.video.map((v) => v.codec)).toContain('av1');
    });

    it('uses the same detection for start-critical paths without Luna', async () => {
      vi.useFakeTimers();
      const win = fakeWindow({
        webOSSystem: { value: { deviceInfo: '{"platformVersionMajor":3}' } },
      });
      const fake = fakeBridgeFactory({ [SYSPROP]: 'hang', [DEVICE_ID]: 'hang' });
      platform = createWebosPlatform({
        window: win,
        userAgent: UA_WEBOS6,
        luna: createLunaClient({ createBridge: fake.factory, timeoutMs: 3000 }),
        probe: fakeProbe([AV1_MIME]),
      });
      const pending = platform.getMediaCapabilities();
      await vi.advanceTimersByTimeAsync(DEFAULT_STARTUP_TIMEOUT_MS);
      expect((await pending).video.map((v) => v.codec)).toContain('av1');
    });

    it('uses the Luna sdkVersion without a Chromium in the user agent', async () => {
      const win = fakeWindow({
        webOSSystem: { value: { deviceInfo: '{"platformVersionMajor":"3"}' } },
      });
      ({ platform } = setup(
        { [SYSPROP]: () => ({ ...A1_SYSTEM_INFO, sdkVersion: '7.2.0' }) },
        { window: win, userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)' },
      ));
      expect(await platform.getSystemInfo()).toMatchObject({
        webosVersion: 22,
        webosVersionSource: 'sdkVersion',
      });
    });

    it('uses a plausible platformVersionMajor only as a last resort', async () => {
      const win = fakeWindow({
        webOSSystem: { value: { deviceInfo: '{"platformVersionMajor":"7"}' } },
      });
      ({ platform } = setup({}, { window: win, userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)' }));
      expect(await platform.getSystemInfo()).toMatchObject({
        webosVersion: 22,
        webosVersionSource: 'deviceInfo',
      });
    });

    it('ignores an implausible platformVersionMajor (firmware major)', async () => {
      const win = fakeWindow({
        webOSSystem: { value: { deviceInfo: '{"platformVersionMajor":"3"}' } },
      });
      ({ platform } = setup({}, { window: win, userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)' }));
      expect(await platform.getSystemInfo()).toMatchObject({
        webosVersion: 6,
        webosVersionSource: 'fallback',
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
