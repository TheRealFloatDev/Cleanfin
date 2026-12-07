import { describe, expect, it } from 'vitest';
import { fakeProbe } from './test-utils';
import {
  capabilityEntryFor,
  detectWebosVersion,
  resolveWebosCapabilities,
  WEBOS_CAPABILITY_TABLE,
  webosVersionFromChromium,
  webosVersionFromPlatformMajor,
  type WebosCapabilityOverrides,
} from './webos-capabilities';

const AV1_MIME = 'video/mp4; codecs="av01.0.13M.10"';
const DV5_MIME = 'video/mp4; codecs="dvh1.05.06"';
const DTS_MIME = 'video/mp4; codecs="dts-"';
const VP9P2_MIME = 'video/mp4; codecs="vp09.02.51.10"';

function resolve(
  version: number,
  supported: string[] = [],
  uhd: boolean | null = true,
  overrides?: WebosCapabilityOverrides,
) {
  return resolveWebosCapabilities(capabilityEntryFor(version), {
    probe: fakeProbe(supported),
    uhd,
    ...(overrides ? { overrides } : {}),
  });
}

describe('webOS version mapping', () => {
  it.each([
    [53, 4],
    [68, 5],
    [79, 6],
    [87, 22],
    [94, 23],
    [108, 24],
    [120, 25],
    [130, 25],
    [38, 4],
  ])('Chromium %i → webOS %i', (chromium, version) => {
    expect(webosVersionFromChromium(chromium)).toBe(version);
  });

  it('maps internal platform majors to marketing versions', () => {
    expect(webosVersionFromPlatformMajor(6)).toBe(6);
    expect(webosVersionFromPlatformMajor(7)).toBe(22);
    expect(webosVersionFromPlatformMajor(8)).toBe(23);
    expect(webosVersionFromPlatformMajor(10)).toBe(25);
  });

  it('picks the newest entry not newer than the version', () => {
    expect(capabilityEntryFor(6).webosVersion).toBe(6);
    expect(capabilityEntryFor(4.5).webosVersion).toBe(4);
    expect(capabilityEntryFor(3).webosVersion).toBe(4);
    expect(capabilityEntryFor(99).webosVersion).toBe(25);
  });
});

describe('detectWebosVersion', () => {
  const none = { chromium: null, sdkMajor: null, platformMajor: null };

  it('prefers the user agent over sdkVersion and platformVersionMajor', () => {
    expect(detectWebosVersion({ chromium: 79, sdkMajor: 6, platformMajor: 3 }, 6)).toEqual({
      webosVersion: 6,
      source: 'userAgent',
    });
    expect(detectWebosVersion({ chromium: 87, sdkMajor: 6, platformMajor: 9 }, 6)).toEqual({
      webosVersion: 22,
      source: 'userAgent',
    });
  });

  it('LG A1: firmware major 3 does not pick the webOS 4 profile', () => {
    const { webosVersion } = detectWebosVersion({ ...none, chromium: 79, platformMajor: 3 }, 6);
    expect(capabilityEntryFor(webosVersion).webosVersion).toBe(6);
    expect(resolve(webosVersion, [AV1_MIME]).video.map((v) => v.codec)).toContain('av1');
  });

  it('uses a newer sdkVersion for a Chromium beyond the table', () => {
    expect(detectWebosVersion({ ...none, chromium: 130, sdkMajor: 11 }, 6)).toEqual({
      webosVersion: 26,
      source: 'sdkVersion',
    });
    // Without (or with an older) sdkVersion: nearest lower table entry.
    expect(detectWebosVersion({ ...none, chromium: 130 }, 6)).toEqual({
      webosVersion: 25,
      source: 'userAgent',
    });
    expect(detectWebosVersion({ ...none, chromium: 130, sdkMajor: 6 }, 6)).toEqual({
      webosVersion: 25,
      source: 'userAgent',
    });
  });

  it('ignores sdkVersion for a Chromium inside the table', () => {
    expect(detectWebosVersion({ ...none, chromium: 79, sdkMajor: 10 }, 6).source).toBe('userAgent');
  });

  it('falls back to sdkVersion, then a plausible platformVersionMajor', () => {
    expect(detectWebosVersion({ ...none, sdkMajor: 8, platformMajor: 3 }, 6)).toEqual({
      webosVersion: 23,
      source: 'sdkVersion',
    });
    expect(detectWebosVersion({ ...none, platformMajor: 7 }, 6)).toEqual({
      webosVersion: 22,
      source: 'deviceInfo',
    });
    expect(detectWebosVersion({ ...none, platformMajor: 3 }, 6)).toEqual({
      webosVersion: 6,
      source: 'fallback',
    });
    expect(detectWebosVersion({ ...none, platformMajor: 99 }, 6).source).toBe('fallback');
    expect(detectWebosVersion(none, 6)).toEqual({ webosVersion: 6, source: 'fallback' });
  });
});

describe('capability table', () => {
  it('is sorted and every claim has evidence', () => {
    let previous = 0;
    for (const entry of WEBOS_CAPABILITY_TABLE) {
      expect(entry.webosVersion).toBeGreaterThan(previous);
      previous = entry.webosVersion;
      const claims = [
        ...entry.containers,
        ...entry.video,
        ...entry.audio,
        ...entry.audioPassthrough,
        ...entry.hdr,
        ...entry.dolbyVisionProfiles,
        ...entry.dolbyVisionContainers,
        entry.canSwitchAudioTracks,
      ];
      for (const claim of claims) expect(claim.evidence.length).toBeGreaterThan(0);
    }
  });
});

describe('webOS 6 (OLED55A19LA)', () => {
  const caps = resolve(6, [DV5_MIME, VP9P2_MIME]);

  it('direct-plays mp4/mkv/ts/hls but not webm without probe', () => {
    expect(caps.containers).toEqual(['mp4', 'mkv', 'ts', 'hls']);
  });

  it('decodes H.264 High L5.1, HEVC Main10 L5.1 4K and VP9 0/2', () => {
    const byCodec = Object.fromEntries(caps.video.map((v) => [v.codec, v]));
    expect(byCodec.h264).toMatchObject({ maxLevel: 51, maxWidth: 3840, maxBitDepth: 8 });
    expect(byCodec.h264?.profiles).toContain('high');
    expect(byCodec.hevc).toMatchObject({
      profiles: ['main', 'main 10'],
      maxLevel: 153,
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
      hdr: ['hdr10', 'hlg', 'dolbyVision'],
    });
    expect(byCodec.vp9).toMatchObject({ profiles: ['profile 0', 'profile 2'], maxBitDepth: 10 });
    expect(byCodec.av1).toBeUndefined();
  });

  it('enables AV1 only when the runtime probe agrees', () => {
    const withAv1 = resolve(6, [AV1_MIME]);
    expect(withAv1.video.find((v) => v.codec === 'av1')).toMatchObject({
      maxBitDepth: 10,
      maxLevel: 13,
    });
  });

  it('reports VP9 profile 2 (10-bit HDR) only when vp09.02 probes positive', () => {
    const noProbe = resolve(6, [DV5_MIME]).video.find((v) => v.codec === 'vp9');
    expect(noProbe).toMatchObject({ profiles: ['profile 0'], maxBitDepth: 8 });
    expect(noProbe?.hdr).toBeUndefined();
    const probed = caps.video.find((v) => v.codec === 'vp9');
    expect(probed).toMatchObject({ maxBitDepth: 10, hdr: ['hdr10', 'hlg'] });
  });

  it('decodes the documented audio codecs, never DTS or TrueHD', () => {
    expect(caps.audio).toEqual(['aac', 'mp3', 'ac3', 'eac3', 'opus', 'flac', 'pcm']);
    expect(resolve(6, [DTS_MIME]).audio).not.toContain('dts');
    expect(caps.audio).not.toContain('truehd');
    expect(caps.audioMaxChannels).toEqual({ flac: 2 });
  });

  it('passes through AC3/EAC3 (Atmos via EAC3-JOC)', () => {
    expect(caps.audioPassthrough).toEqual(['ac3', 'eac3']);
  });

  it('reports HDR10, HLG and Dolby Vision profiles 5/8 in MP4/TS only', () => {
    expect(caps.hdr).toEqual(['hdr10', 'hlg', 'dolbyVision']);
    expect(caps.dolbyVision).toEqual({ profiles: [5, 8], containers: ['mp4', 'ts'] });
  });

  it('keeps profile 8 even if canPlayType denies DV (jellyfin-web behaviour)', () => {
    expect(resolve(6).dolbyVision?.profiles).toEqual([8]);
  });

  it('adds Vorbis and WebM only after a positive probe', () => {
    const probed = resolve(6, ['audio/webm; codecs="vorbis"', 'video/webm; codecs="vp9"']);
    expect(probed.audio).toContain('vorbis');
    expect(probed.containers).toContain('webm');
  });
});

describe('other webOS versions', () => {
  it('webOS 4 has no AV1 even if probed', () => {
    expect(resolve(4, [AV1_MIME]).video.some((v) => v.codec === 'av1')).toBe(false);
  });

  it.each([4, 5, 6, 22, 23, 24, 25])(
    'webOS %i never reports DTS by default, even if probed',
    (v) => {
      expect(resolve(v, [DTS_MIME, 'video/mp4; codecs="dts+"']).audio).not.toContain('dts');
    },
  );

  it('webOS 5 and 22 equal webOS 6', () => {
    expect(resolve(5, [AV1_MIME])).toEqual(resolve(6, [AV1_MIME]));
    expect(resolve(22, [AV1_MIME])).toEqual(resolve(6, [AV1_MIME]));
  });

  it('webOS 25 allows Dolby Vision from MKV', () => {
    expect(resolve(25).dolbyVision?.containers).toEqual(['mp4', 'ts', 'mkv']);
  });

  it('unknown UHD keeps the table', () => {
    expect(resolve(6, [], null).video.find((v) => v.codec === 'hevc')?.maxWidth).toBe(3840);
  });

  it('FHD models get 1080p levels and no HDR', () => {
    const fhd = resolve(6, [AV1_MIME, DV5_MIME], false);
    const hevc = fhd.video.find((v) => v.codec === 'hevc');
    expect(hevc).toMatchObject({ maxWidth: 1920, maxHeight: 1080, maxLevel: 123 });
    expect(hevc?.hdr).toBeUndefined();
    expect(fhd.video.find((v) => v.codec === 'h264')?.maxLevel).toBe(42);
    expect(fhd.hdr).toEqual([]);
    expect(fhd.dolbyVision).toBeUndefined();
  });
});

describe('capability overrides', () => {
  it('reports DTS only when explicitly enabled', () => {
    expect(resolve(6, [], true, { dts: true }).audio).toContain('dts');
    expect(resolve(23, [], true, { dts: true }).audio).toContain('dts');
    expect(resolve(23, [DTS_MIME], true, { dts: false }).audio).not.toContain('dts');
  });

  it('can switch off the AC3/EAC3 passthrough assumption', () => {
    expect(resolve(6, [], true, { passthrough: false }).audioPassthrough).toEqual([]);
    expect(resolve(6, [], true, { passthrough: true }).audioPassthrough).toEqual(['ac3', 'eac3']);
  });

  it('can switch off the Dolby Vision profile 8 assumption', () => {
    const withoutP8 = resolve(6, [DV5_MIME], true, { dolbyVisionProfile8: false });
    expect(withoutP8.dolbyVision?.profiles).toEqual([5]);
    const noDv = resolve(6, [], true, { dolbyVisionProfile8: false });
    expect(noDv.dolbyVision).toBeUndefined();
    expect(noDv.hdr).toEqual(['hdr10', 'hlg']);
    expect(noDv.video.find((v) => v.codec === 'hevc')?.hdr).toEqual(['hdr10', 'hlg']);
  });

  it('reports audio-track switching on every version unless switched off', () => {
    for (const entry of WEBOS_CAPABILITY_TABLE) {
      expect(resolve(entry.webosVersion).canSwitchAudioTracks).toBe(true);
      expect(resolve(entry.webosVersion, [], true, { canSwitchAudioTracks: false })).toMatchObject({
        canSwitchAudioTracks: false,
      });
    }
    expect(capabilityEntryFor(4).canSwitchAudioTracks.evidence).toContain('assumption');
  });

  it('leaves the defaults unchanged for an empty override object', () => {
    expect(resolve(6, [DV5_MIME], true, {})).toEqual(resolve(6, [DV5_MIME]));
  });
});
