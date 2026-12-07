import { createPlatform, type MediaCapabilities, type Platform } from '@cleanfin/platform';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrap, codecOverridesFrom } from './bootstrap';

const CAPS: MediaCapabilities = {
  containers: ['mp4', 'mkv'],
  video: [{ codec: 'h264', profiles: ['high'], maxWidth: 1920, maxHeight: 1080, maxBitDepth: 8 }],
  audio: ['aac', 'ac3'],
  audioPassthrough: ['ac3'],
  hdr: [],
};

function fakePlatform(): Platform {
  const base = createPlatform({ window });
  return Object.assign(Object.create(base) as Platform, {
    getMediaCapabilities: () => Promise.resolve(CAPS),
  });
}

afterEach(() => {
  localStorage.clear();
});

describe('bootstrap: codec overrides', () => {
  it('splits the per-codec settings into video and audio overrides', () => {
    expect(
      codecOverridesFrom({
        dts: true,
        passthrough: false,
        codecs: { hevc: true, dts: true, ac3: false },
      }),
    ).toEqual({ video: { hevc: true }, audio: { dts: true, ac3: false } });
  });

  it('applies the stored overrides to the capabilities the player sees', async () => {
    localStorage.setItem(
      'cleanfin:cleanfin.settings',
      JSON.stringify({
        version: 2,
        settings: { advanced: { codecs: { ac3: 'off', hevc: 'on', dts: 'on' } } },
      }),
    );
    const services = await bootstrap({ window, platform: fakePlatform() });
    expect(services.capabilityOverrides.codecs).toEqual({ ac3: false, hevc: true, dts: true });
    const caps = await services.platform.getMediaCapabilities();
    expect(caps.audio).toEqual(expect.arrayContaining(['aac', 'dts']));
    expect(caps.audio).not.toContain('ac3');
    expect(caps.audioPassthrough).not.toContain('ac3');
    expect(caps.video.map((v) => v.codec)).toEqual(['h264', 'hevc']);
  });

  it('leaves the platform untouched without overrides', async () => {
    const platform = fakePlatform();
    const services = await bootstrap({ window, platform });
    expect(services.platform).toBe(platform);
    expect(await services.platform.getMediaCapabilities()).toBe(CAPS);
  });
});
