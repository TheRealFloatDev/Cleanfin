import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserPlatform, probeBrowserCapabilities, type BrowserPlatform } from './browser';
import { fakeProbe, fakeWindow } from './test-utils';

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

function mouseMove(dx: number, dy: number): void {
  const event = new MouseEvent('mousemove', { bubbles: true });
  Object.defineProperty(event, 'movementX', { value: dx });
  Object.defineProperty(event, 'movementY', { value: dy });
  window.dispatchEvent(event);
}

describe('browser platform', () => {
  let platform: BrowserPlatform;
  let now = 0;

  beforeEach(() => {
    localStorage.clear();
    now = 1000;
    platform = createBrowserPlatform({ window, now: () => now });
  });

  afterEach(() => {
    platform.dispose();
    setVisibility('visible');
  });

  describe('pointerVisible', () => {
    it('turns on with mouse movement and off with a key press', () => {
      const seen: boolean[] = [];
      platform.pointerVisible.subscribe((v) => seen.push(v));
      expect(platform.pointerVisible.get()).toBe(false);
      mouseMove(3, 0);
      expect(platform.pointerVisible.get()).toBe(true);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      expect(platform.pointerVisible.get()).toBe(false);
      expect(seen).toEqual([true, false]);
    });

    it('ignores zero-movement (synthetic) mouse moves', () => {
      mouseMove(0, 0);
      expect(platform.pointerVisible.get()).toBe(false);
    });

    it('ignores mouse moves right after a key press (debounce)', () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      now += 100;
      mouseMove(5, 5);
      expect(platform.pointerVisible.get()).toBe(false);
      now += 300;
      mouseMove(5, 5);
      expect(platform.pointerVisible.get()).toBe(true);
    });

    it('ignores bare modifier key presses', () => {
      mouseMove(1, 1);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
      expect(platform.pointerVisible.get()).toBe(true);
    });

    it('stops listening after dispose', () => {
      platform.dispose();
      mouseMove(1, 1);
      expect(platform.pointerVisible.get()).toBe(false);
    });
  });

  it('reports visibility changes', () => {
    const seen: string[] = [];
    platform.visibility.subscribe((v) => seen.push(v));
    setVisibility('hidden');
    expect(platform.visibility.get()).toBe('hidden');
    setVisibility('visible');
    expect(seen).toEqual(['hidden', 'visible']);
  });

  it('a key press corrects a stuck "hidden" (input only reaches a foreground app)', () => {
    setVisibility('hidden');
    expect(platform.visibility.get()).toBe('hidden');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(platform.visibility.get()).toBe('visible');
    setVisibility('hidden'); // the next real change counts again
    expect(platform.visibility.get()).toBe('hidden');
    document.dispatchEvent(new MouseEvent('mousedown'));
    expect(platform.visibility.get()).toBe('visible');
    setVisibility('visible');
  });

  it('creates a stable, persisted device id and a UA-based name', async () => {
    const ua =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const a = await createBrowserPlatform({ window, userAgent: ua }).getDeviceInfo();
    const b = await createBrowserPlatform({ window, userAgent: ua }).getDeviceInfo();
    expect(a.deviceId).toMatch(/^cf-[0-9a-f]{32}$/);
    expect(b.deviceId).toBe(a.deviceId);
    expect(a.deviceName).toBe('Chrome on Linux');
    expect(localStorage.getItem('cleanfin:deviceId')).toBe(a.deviceId);
  });

  it('works without localStorage (memory fallback)', async () => {
    const win = fakeWindow({
      localStorage: {
        get() {
          throw new Error('SecurityError');
        },
      },
    });
    const p = createBrowserPlatform({ window: win, userAgent: 'x' });
    expect(p.storage.persistent).toBe(false);
    p.storage.set('a', 'b');
    expect(p.storage.get('a')).toBe('b');
    expect((await p.getDeviceInfo()).deviceId).toMatch(/^cf-/);
  });

  it('exit() closes the window best effort', () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    platform.exit();
    expect(close).toHaveBeenCalled();
    close.mockRestore();
  });

  describe('screensaver via Wake Lock', () => {
    it('is a silent no-op without the API (Chromium 79)', () => {
      expect(() => {
        platform.setScreensaverEnabled(false);
        platform.setScreensaverEnabled(true);
      }).not.toThrow();
    });

    it('requests and releases a screen wake lock and re-acquires after hiding', async () => {
      const release = vi.fn(() => Promise.resolve());
      const request = vi.fn(() => Promise.resolve({ release }));
      const win = fakeWindow({
        navigator: { value: { userAgent: 'x', wakeLock: { request } } },
      });
      const p = createBrowserPlatform({ window: win });
      p.setScreensaverEnabled(false);
      await Promise.resolve();
      expect(request).toHaveBeenCalledWith('screen');

      setVisibility('hidden'); // browser drops the lock
      setVisibility('visible');
      await Promise.resolve();
      expect(request).toHaveBeenCalledTimes(2);

      p.setScreensaverEnabled(true);
      expect(release).toHaveBeenCalledTimes(1);
      p.dispose();
    });

    it('never requests a wake lock after dispose()', async () => {
      const request = vi.fn(() => Promise.resolve({ release: () => Promise.resolve() }));
      const win = fakeWindow({ navigator: { value: { userAgent: 'x', wakeLock: { request } } } });
      const p = createBrowserPlatform({ window: win });
      p.dispose();
      p.setScreensaverEnabled(false);
      setVisibility('hidden');
      setVisibility('visible');
      await Promise.resolve();
      expect(request).not.toHaveBeenCalled();
    });

    it('releases a lock that is granted after dispose()', async () => {
      let grant: ((lock: { release: () => Promise<void> }) => void) | undefined;
      const request = vi.fn(
        () =>
          new Promise<{ release: () => Promise<void> }>((resolve) => {
            grant = resolve;
          }),
      );
      const release = vi.fn(() => Promise.resolve());
      const win = fakeWindow({ navigator: { value: { userAgent: 'x', wakeLock: { request } } } });
      const p = createBrowserPlatform({ window: win });
      p.setScreensaverEnabled(false);
      p.setScreensaverEnabled(false); // no second request while one is pending
      expect(request).toHaveBeenCalledTimes(1);
      p.dispose();
      grant?.({ release });
      await Promise.resolve();
      await Promise.resolve();
      expect(release).toHaveBeenCalledTimes(1);
    });

    it('re-acquires after the system released the lock (release event)', async () => {
      const sentinels: EventTarget[] = [];
      const request = vi.fn(() => {
        const sentinel = Object.assign(new EventTarget(), { release: () => Promise.resolve() });
        sentinels.push(sentinel);
        return Promise.resolve(sentinel);
      });
      const win = fakeWindow({ navigator: { value: { userAgent: 'x', wakeLock: { request } } } });
      const p = createBrowserPlatform({ window: win });
      p.setScreensaverEnabled(false);
      await Promise.resolve();
      await Promise.resolve();
      expect(request).toHaveBeenCalledTimes(1);
      sentinels[0]?.dispatchEvent(new Event('release'));
      p.setScreensaverEnabled(false);
      expect(request).toHaveBeenCalledTimes(2);
      p.dispose();
    });
  });
});

describe('probeBrowserCapabilities', () => {
  it('reports only what the probes confirm', () => {
    const caps = probeBrowserCapabilities(
      fakeProbe([
        'video/mp4; codecs="avc1.640033"',
        'video/webm; codecs="vp9"',
        'video/webm; codecs="vp09.02.51.10"',
        'audio/mp4; codecs="mp4a.40.2"',
        'audio/webm; codecs="opus"',
      ]),
    );
    expect(caps.containers).toEqual(['mp4', 'webm']);
    expect(caps.video.map((v) => v.codec)).toEqual(['h264', 'vp9']);
    expect(caps.video[1]?.profiles).toEqual(['profile 0', 'profile 2']);
    expect(caps.audio).toEqual(['aac', 'opus']);
    expect(caps.audioPassthrough).toEqual([]);
    expect(caps.hdr).toEqual([]);
  });

  it('detects audio-track switching via HTMLVideoElement.prototype.audioTracks', () => {
    const probe = fakeProbe([]);
    expect(probeBrowserCapabilities(probe).canSwitchAudioTracks).toBe(false);
    expect(
      probeBrowserCapabilities(probe, { HTMLVideoElement: { prototype: {} } }).canSwitchAudioTracks,
    ).toBe(false);
    expect(
      probeBrowserCapabilities(probe, { HTMLVideoElement: { prototype: { audioTracks: null } } })
        .canSwitchAudioTracks,
    ).toBe(true);
  });

  it('adds HLS with MSE and HDR when the display reports high dynamic range', () => {
    const caps = probeBrowserCapabilities(
      {
        canPlayType: (m) => m.includes('hvc1') || m.includes('avc1'),
        isTypeSupported: (m) => m.includes('avc1'),
      },
      { matchMedia: () => ({ matches: true }) as MediaQueryList },
    );
    expect(caps.containers).toContain('hls');
    expect(caps.hdr).toEqual(['hdr10', 'hlg']);
    expect(caps.video.find((v) => v.codec === 'hevc')?.hdr).toEqual(['hdr10', 'hlg']);
    expect(caps.video.find((v) => v.codec === 'h264')?.hdr).toBeUndefined();
  });
});
