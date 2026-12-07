import { describe, expect, it } from 'vitest';
import { createBrowserPlatform } from './browser';
import { applyCodecOverrides, withCodecOverrides } from './codec-overrides';
import { fakeProbe } from './test-utils';
import type { MediaCapabilities } from './types';

const WEBOS_LIKE: MediaCapabilities = {
  containers: ['mp4', 'mkv', 'ts', 'hls'],
  video: [
    { codec: 'h264', profiles: ['high'], maxWidth: 3840, maxHeight: 2160, maxBitDepth: 8 },
    {
      codec: 'hevc',
      profiles: ['main', 'main 10'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
      hdr: ['hdr10', 'hlg', 'dolbyVision'],
    },
  ],
  audio: ['aac', 'mp3', 'ac3', 'eac3'],
  audioPassthrough: ['ac3', 'eac3'],
  hdr: ['hdr10', 'hlg', 'dolbyVision'],
  dolbyVision: { profiles: [5, 8], containers: ['mp4', 'ts'] },
};

describe('applyCodecOverrides', () => {
  it('returns the capabilities unchanged without overrides', () => {
    expect(applyCodecOverrides(WEBOS_LIKE, {})).toBe(WEBOS_LIKE);
  });

  it('forces audio codecs on (DTS, TrueHD) without touching passthrough', () => {
    const caps = applyCodecOverrides(WEBOS_LIKE, { audio: { dts: true, truehd: true } });
    expect(caps.audio).toEqual(['aac', 'mp3', 'ac3', 'eac3', 'dts', 'truehd']);
    expect(caps.audioPassthrough).toEqual(['ac3', 'eac3']);
  });

  it('forces audio codecs off, also as passthrough', () => {
    const caps = applyCodecOverrides(WEBOS_LIKE, { audio: { eac3: false, dts: false } });
    expect(caps.audio).toEqual(['aac', 'mp3', 'ac3']);
    expect(caps.audioPassthrough).toEqual(['ac3']);
  });

  it('forces HEVC off together with the Dolby Vision profiles it carries', () => {
    const caps = applyCodecOverrides(WEBOS_LIKE, { video: { hevc: false } });
    expect(caps.video.map((v) => v.codec)).toEqual(['h264']);
    expect(caps.hdr).toEqual(['hdr10', 'hlg']);
    expect(caps.dolbyVision).toBeUndefined();
  });

  it('forces a missing video codec on with conservative limits and plain HDR', () => {
    const caps = applyCodecOverrides(WEBOS_LIKE, { video: { av1: true } });
    const av1 = caps.video.find((v) => v.codec === 'av1');
    expect(av1).toMatchObject({ maxWidth: 3840, maxBitDepth: 10, hdr: ['hdr10', 'hlg'] });
    // Already reported codecs keep their detected limits.
    expect(applyCodecOverrides(WEBOS_LIKE, { video: { hevc: true } }).video).toEqual(
      WEBOS_LIKE.video,
    );
  });
});

describe('withCodecOverrides', () => {
  it('wraps getMediaCapabilities and keeps every other member', async () => {
    const base = createBrowserPlatform({
      probe: fakeProbe(['audio/mp4; codecs="mp4a.40.2"']),
    });
    const wrapped = withCodecOverrides(base, { audio: { truehd: true } });
    expect(wrapped.id).toBe('browser');
    expect(wrapped.storage).toBe(base.storage);
    expect(wrapped.visibility).toBe(base.visibility);
    expect((await wrapped.getMediaCapabilities()).audio).toContain('truehd');
    expect((await base.getMediaCapabilities()).audio).not.toContain('truehd');
    expect(withCodecOverrides(base, {})).toBe(base);
    base.dispose();
  });
});
