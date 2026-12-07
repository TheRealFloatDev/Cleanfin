import { describe, expect, it } from 'vitest';
import type { CodecProfile, DeviceProfile, ProfileCondition, VideoRangeType } from '../api/dto';
import type { MediaCapabilities, VideoCodecSupport } from './capabilities';
import {
  buildDeviceProfile,
  DEFAULT_MAX_STREAMING_BITRATE,
  getSupportedVideoRangeTypes,
} from './device-profile';

/** Copy of `value` without `key` (as if the optional field was never set). */
function omit<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== key)) as Omit<T, K>;
}

const HEVC: VideoCodecSupport = {
  codec: 'hevc',
  profiles: ['main', 'main 10'],
  maxWidth: 3840,
  maxHeight: 2160,
  maxBitDepth: 10,
  maxLevel: 153,
  hdr: ['hdr10', 'hlg', 'dolbyVision'],
};

/**
 * LG OLED A1-like (webOS 6) as `@cleanfin/platform` resolves it: 4K HEVC
 * Main10 with HDR10/HLG/DV (profiles 5 + 8, DV only in MP4/TS), AV1/VP9 with
 * HDR10/HLG, AC3/EAC3 passthrough, FLAC limited to 2 channels.
 */
const WEBOS6: MediaCapabilities = {
  containers: ['mp4', 'mkv', 'ts', 'hls', 'webm'],
  video: [
    {
      codec: 'h264',
      profiles: ['high', 'main', 'constrained baseline', 'baseline'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 8,
      maxLevel: 51,
    },
    HEVC,
    {
      codec: 'vp9',
      profiles: ['profile 0', 'profile 2'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
      hdr: ['hdr10', 'hlg'],
    },
    {
      codec: 'av1',
      profiles: ['main'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
      maxLevel: 13,
      hdr: ['hdr10', 'hlg'],
    },
  ],
  audio: ['aac', 'mp3', 'ac3', 'eac3', 'opus', 'flac', 'pcm'],
  audioPassthrough: ['ac3', 'eac3'],
  hdr: ['hdr10', 'hlg', 'dolbyVision'],
  audioMaxChannels: { flac: 2 },
  dolbyVision: { profiles: [5, 8], containers: ['mp4', 'ts'] },
};

/** Desktop Chrome-like: no MKV, H.264/VP9 1080p SDR, stereo decode, no passthrough. */
const BROWSER: MediaCapabilities = {
  containers: ['mp4', 'webm', 'hls'],
  video: [
    {
      codec: 'h264',
      profiles: ['high', 'main', 'baseline', 'constrained baseline'],
      maxWidth: 1920,
      maxHeight: 1080,
      maxBitDepth: 8,
    },
    { codec: 'vp9', profiles: ['profile 0'], maxWidth: 1920, maxHeight: 1080, maxBitDepth: 8 },
  ],
  audio: ['aac', 'mp3', 'opus', 'vorbis', 'flac'],
  audioPassthrough: [],
  hdr: [],
};

// ---------------------------------------------------------------------------
// Minimal model of how Jellyfin 10.11 (StreamBuilder / CodecProfile /
// ContainerHelper) matches codec profiles, used to check the profile against
// the server's logic rather than against its literal shape.

/** `ContainerHelper.ContainsContainer`: empty = all, leading `-` = negative list. */
function containsContainer(profileList: string | null | undefined, input: string): boolean {
  if (!profileList) return true;
  const negative = profileList.startsWith('-');
  const list = (negative ? profileList.slice(1) : profileList).split(',');
  const hit = input.split(',').some((c) => list.some((p) => p.toLowerCase() === c.toLowerCase()));
  return negative ? !hit : hit;
}

/** Video codec profiles that apply to `codec` in `container` (direct play or transcode target). */
function applicable(profile: DeviceProfile, codec: string, container: string): CodecProfile[] {
  return (profile.CodecProfiles ?? []).filter(
    (p) =>
      p.Type === 'Video' &&
      containsContainer(p.Container, container) &&
      containsContainer(p.Codec, codec),
  );
}

/** All applicable `VideoRangeType EqualsAny` conditions accept `range` (IsVideoConditionSatisfied). */
function rangeAllowed(
  profile: DeviceProfile,
  codec: string,
  container: string,
  range: VideoRangeType,
): boolean {
  return applicable(profile, codec, container).every((p) =>
    (p.Conditions ?? [])
      .filter((c) => c.Property === 'VideoRangeType')
      .every((c) => (c.Value ?? '').split('|').includes(range)),
  );
}

/** Whether the HLS transcoding profile for `container` lists `codec` (copy candidate). */
function hlsCopies(profile: DeviceProfile, container: 'mp4' | 'ts', codec: string): boolean {
  const hls = profile.TranscodingProfiles?.find(
    (p) => p.Protocol === 'hls' && p.Container === container,
  );
  return (hls?.VideoCodec ?? '').split(',').includes(codec);
}

const videoProfile = (profile: DeviceProfile, codec: string): CodecProfile | undefined =>
  profile.CodecProfiles?.find((p) => p.Type === 'Video' && p.Codec === codec && !p.Container);

const cond = (codecProfile: CodecProfile | undefined, property: ProfileCondition['Property']) =>
  codecProfile?.Conditions?.find((c) => c.Property === property);

const ranges = (profile: DeviceProfile, codec: string): string[] =>
  cond(videoProfile(profile, codec), 'VideoRangeType')?.Value?.split('|') ?? [];

const allAudioCodecs = (profile: DeviceProfile): string[] =>
  (profile.DirectPlayProfiles ?? [])
    .filter((p) => p.Type === 'Video')
    .flatMap((p) => (p.AudioCodec ?? '').split(','));

const audioChannelLimit = (profile: DeviceProfile, codec: string): string | undefined =>
  profile.CodecProfiles?.find(
    (p) => p.Type === 'VideoAudio' && p.Codec === codec,
  )?.Conditions?.find((c) => c.Property === 'AudioChannels')?.Value ?? undefined;

describe('buildDeviceProfile – webOS 6 TV', () => {
  const profile = buildDeviceProfile(WEBOS6);

  it('direct-plays MKV/MP4/TS with HEVC, H.264, VP9 and AV1', () => {
    const mkv = profile.DirectPlayProfiles?.find((p) => p.Container === 'mkv');
    expect(mkv?.VideoCodec?.split(',').sort()).toEqual(['av1', 'h264', 'hevc', 'vp9']);
    expect(profile.DirectPlayProfiles?.find((p) => p.Container?.startsWith('mp4'))?.Container).toBe(
      'mp4,m4v,mov',
    );
    expect(profile.DirectPlayProfiles?.find((p) => p.Container?.startsWith('ts'))?.VideoCodec).toBe(
      'h264,hevc',
    );
  });

  it('never direct-plays DTS or TrueHD, but passes AC3/EAC3 through', () => {
    const audio = allAudioCodecs(profile);
    expect(audio).toContain('ac3');
    expect(audio).toContain('eac3');
    expect(audio).not.toContain('dts');
    expect(audio).not.toContain('truehd');
  });

  it('remuxes to fMP4 HLS (HEVC copyable) and offers HEVC in MPEG-TS HLS too', () => {
    const [first, second] = profile.TranscodingProfiles ?? [];
    expect(first).toMatchObject({
      Type: 'Video',
      Container: 'mp4',
      Protocol: 'hls',
      Context: 'Streaming',
      VideoCodec: 'h264,hevc',
    });
    expect(first?.AudioCodec?.split(',').slice(0, 3)).toEqual(['ac3', 'eac3', 'aac']);
    expect(second).toMatchObject({ Container: 'ts', VideoCodec: 'h264,hevc' });
    const browser = buildDeviceProfile(BROWSER);
    expect(browser.TranscodingProfiles?.find((p) => p.Container === 'ts')?.VideoCodec).toBe('h264');
    expect(
      buildDeviceProfile(WEBOS6, { allowHevcInHls: false }).TranscodingProfiles?.find(
        (p) => p.Container === 'ts',
      )?.VideoCodec,
    ).toBe('h264');
  });

  it('copies 7.1 EAC3/Atmos in HLS remuxes when EAC3 is passed through', () => {
    for (const p of profile.TranscodingProfiles?.filter((t) => t.Type === 'Video') ?? []) {
      expect(p.MaxAudioChannels).toBe('8');
    }
    // StreamBuilder: channels > TranscodingMaxAudioChannels forces an AC3 5.1 transcode.
    const eac3Atmos = { codec: 'eac3', channels: 8 };
    const fmp4 = profile.TranscodingProfiles?.[0];
    expect(fmp4?.AudioCodec?.split(',')).toContain(eac3Atmos.codec);
    expect(eac3Atmos.channels).toBeLessThanOrEqual(Number(fmp4?.MaxAudioChannels));
    expect(audioChannelLimit(profile, 'eac3')).toBeUndefined();

    const ac3Only = buildDeviceProfile({ ...WEBOS6, audioPassthrough: ['ac3'] });
    expect(ac3Only.TranscodingProfiles?.[0]?.MaxAudioChannels).toBe('6');
    expect(
      buildDeviceProfile(WEBOS6, { transcodingMaxAudioChannels: 2 }).TranscodingProfiles?.[0]
        ?.MaxAudioChannels,
    ).toBe('2');
  });

  it('uses the reported codec levels, including AV1', () => {
    expect(cond(videoProfile(profile, 'hevc'), 'VideoLevel')?.Value).toBe('153');
    expect(cond(videoProfile(profile, 'h264'), 'VideoLevel')?.Value).toBe('51');
    expect(cond(videoProfile(profile, 'av1'), 'VideoLevel')?.Value).toBe('13');
    const fhdHevc = buildDeviceProfile({
      ...WEBOS6,
      video: [{ ...HEVC, maxLevel: 123 }],
    });
    expect(cond(videoProfile(fhdHevc, 'hevc'), 'VideoLevel')?.Value).toBe('123');
    // Without maxLevel: estimated from the resolution; options override both.
    const estimated = buildDeviceProfile({
      ...WEBOS6,
      video: WEBOS6.video.map((v) => omit(v, 'maxLevel')),
    });
    expect(cond(videoProfile(estimated, 'hevc'), 'VideoLevel')?.Value).toBe('153');
    expect(cond(videoProfile(estimated, 'av1'), 'VideoLevel')?.Value).toBe('13');
    const overridden = buildDeviceProfile(WEBOS6, { videoLevels: { hevc: 156 } });
    expect(cond(videoProfile(overridden, 'hevc'), 'VideoLevel')?.Value).toBe('156');
  });

  it('limits HEVC to Main/Main10, 10 bit, 4K', () => {
    const hevc = videoProfile(profile, 'hevc');
    expect(cond(hevc, 'VideoProfile')?.Value).toBe('main|main 10');
    expect(cond(hevc, 'VideoBitDepth')).toMatchObject({ Condition: 'LessThanEqual', Value: '10' });
    expect(cond(hevc, 'Width')?.Value).toBe('3840');
    expect(cond(hevc, 'Height')?.Value).toBe('2160');
    expect(cond(hevc, 'VideoRangeType')?.IsRequired).toBe(false);
  });

  it('takes HDR formats per codec (absent = SDR only)', () => {
    expect(ranges(profile, 'h264')).toEqual(['SDR']);
    expect(ranges(profile, 'vp9')).toEqual(['SDR', 'HDR10', 'HDR10Plus', 'HLG']);
    expect(ranges(profile, 'av1')).toEqual(['SDR', 'HDR10', 'HDR10Plus', 'HLG']);
    expect(ranges(profile, 'hevc')).toEqual(
      expect.arrayContaining(['SDR', 'HDR10', 'HDR10Plus', 'HLG']),
    );
    const noCodecHdr = buildDeviceProfile({
      ...WEBOS6,
      video: WEBOS6.video.map((v) => omit(v, 'hdr')),
    });
    for (const codec of ['h264', 'hevc', 'vp9', 'av1']) {
      expect(ranges(noCodecHdr, codec)).toEqual(['SDR']);
    }
    // A codec claiming HDR the display lacks stays SDR.
    const sdrDisplay = buildDeviceProfile({ ...WEBOS6, hdr: [] });
    expect(ranges(sdrDisplay, 'vp9')).toEqual(['SDR']);
  });

  it('allows DOVI only for profile 5 and the base-layer DV types only for profile 8', () => {
    expect(ranges(profile, 'hevc')).toEqual(
      expect.arrayContaining([
        'DOVI',
        'DOVIWithHDR10',
        'DOVIWithHLG',
        'DOVIWithSDR',
        'DOVIWithHDR10Plus',
      ]),
    );
    const p8 = buildDeviceProfile({
      ...WEBOS6,
      dolbyVision: { profiles: [8], containers: ['mp4', 'ts'] },
    });
    expect(ranges(p8, 'hevc')).not.toContain('DOVI');
    expect(ranges(p8, 'hevc')).toEqual(
      expect.arrayContaining(['DOVIWithHDR10', 'DOVIWithHLG', 'DOVIWithSDR', 'DOVIWithHDR10Plus']),
    );
    const p5 = buildDeviceProfile({
      ...WEBOS6,
      dolbyVision: { profiles: [5], containers: ['mp4', 'ts'] },
    });
    expect(ranges(p5, 'hevc')).toContain('DOVI');
    for (const r of ['DOVIWithHDR10', 'DOVIWithHLG', 'DOVIWithSDR', 'DOVIWithHDR10Plus']) {
      expect(ranges(p5, 'hevc')).not.toContain(r);
    }
    // DV display without profile details: treated like a non-DV display
    // (base-layer fallback only, never profile 5).
    const noDetails = omit(WEBOS6, 'dolbyVision');
    const unknown = buildDeviceProfile(noDetails);
    expect(ranges(unknown, 'hevc')).not.toContain('DOVI');
    expect(ranges(unknown, 'hevc')).toContain('DOVIWithHDR10');
    expect(unknown.CodecProfiles?.filter((p) => p.Container)).toEqual([]);
    // AV1: only with DV profile 10.
    expect(ranges(profile, 'av1').some((r) => r.startsWith('DOVI'))).toBe(false);
    const av1Dv = buildDeviceProfile({
      ...WEBOS6,
      video: WEBOS6.video.map((v) =>
        v.codec === 'av1' ? { ...v, hdr: ['hdr10', 'hlg', 'dolbyVision'] as const } : v,
      ),
      dolbyVision: { profiles: [5, 8, 10], containers: ['mp4', 'ts'] },
    });
    expect(ranges(av1Dv, 'av1')).toEqual(expect.arrayContaining(['DOVI', 'DOVIWithHDR10']));
  });

  it('accepts DOVIWithEL/DOVIWithELHDR10Plus/DOVIInvalid on HDR10-capable HEVC', () => {
    for (const r of ['DOVIWithEL', 'DOVIWithELHDR10Plus', 'DOVIInvalid']) {
      expect(ranges(profile, 'hevc')).toContain(r);
    }
    const sdrHevc = buildDeviceProfile({
      ...WEBOS6,
      video: [{ ...HEVC, hdr: ['hlg'] }],
      dolbyVision: undefined,
      hdr: ['hlg'],
    });
    expect(ranges(sdrHevc, 'hevc')).not.toContain('DOVIInvalid');
  });

  it('adds no channel limit for passthrough codecs and per-codec limits for decoded ones', () => {
    const audioProfiles = profile.CodecProfiles?.filter((p) => p.Type === 'VideoAudio') ?? [];
    expect(audioProfiles.map((p) => p.Codec)).not.toContain('ac3');
    expect(audioChannelLimit(profile, 'aac')).toBe('6');
    expect(audioChannelLimit(profile, 'flac')).toBe('2');
    const stereo = buildDeviceProfile(WEBOS6, { maxAudioChannels: 2 });
    expect(audioChannelLimit(stereo, 'flac')).toBe('2');
    expect(audioChannelLimit(stereo, 'aac')).toBe('2');
  });

  it('takes audio-track switching from the capabilities (default false)', () => {
    const hasSecondaryRestriction = (p: DeviceProfile) =>
      p.CodecProfiles?.some((c) => c.Conditions?.some((x) => x.Property === 'IsSecondaryAudio'));
    expect(hasSecondaryRestriction(profile)).toBe(true);
    expect(
      hasSecondaryRestriction(buildDeviceProfile({ ...WEBOS6, canSwitchAudioTracks: true })),
    ).toBe(false);
    expect(
      hasSecondaryRestriction(
        buildDeviceProfile(
          { ...WEBOS6, canSwitchAudioTracks: true },
          { canSwitchAudioTracks: false },
        ),
      ),
    ).toBe(true);
  });

  it('delivers text subtitles as external VTT and burns in ASS/PGS', () => {
    expect(profile.SubtitleProfiles).toContainEqual({ Format: 'vtt', Method: 'External' });
    for (const format of ['ass', 'ssa', 'pgssub', 'dvdsub']) {
      expect(profile.SubtitleProfiles).toContainEqual({ Format: format, Method: 'Encode' });
    }
    expect(profile.SubtitleProfiles?.filter((p) => p.Method === 'External')).toHaveLength(1);
  });

  it('uses a bitrate cap that does not force transcodes of UHD remuxes', () => {
    expect(profile.MaxStreamingBitrate).toBe(DEFAULT_MAX_STREAMING_BITRATE);
    expect(DEFAULT_MAX_STREAMING_BITRATE).toBeGreaterThanOrEqual(200_000_000);
    // Jellyfin deserialises the value as Int32.
    expect(DEFAULT_MAX_STREAMING_BITRATE).toBeLessThan(2 ** 31);
    expect(
      buildDeviceProfile({ ...WEBOS6, maxStreamingBitrate: 50_000_000 }).MaxStreamingBitrate,
    ).toBe(50_000_000);
    expect(buildDeviceProfile(WEBOS6, { maxStreamingBitrate: 20_000_000 }).MaxStaticBitrate).toBe(
      20_000_000,
    );
  });
});

describe('buildDeviceProfile – Dolby Vision outside DV containers (MKV)', () => {
  const DV_TYPES: VideoRangeType[] = [
    'DOVI',
    'DOVIWithHDR10',
    'DOVIWithHLG',
    'DOVIWithSDR',
    'DOVIWithHDR10Plus',
    'DOVIWithEL',
    'DOVIWithELHDR10Plus',
    'DOVIInvalid',
  ];

  it("'remux' (default): no DV direct play from MKV, HLS fMP4 copies HEVC and keeps DV", () => {
    const profile = buildDeviceProfile(WEBOS6);
    for (const range of DV_TYPES) {
      expect(rangeAllowed(profile, 'hevc', 'mkv', range)).toBe(false);
    }
    expect(rangeAllowed(profile, 'hevc', 'mkv', 'HDR10')).toBe(true);
    expect(rangeAllowed(profile, 'hevc', 'mkv', 'SDR')).toBe(true);
    // Direct play in MP4/TS keeps DV.
    expect(rangeAllowed(profile, 'hevc', 'mp4', 'DOVIWithHDR10')).toBe(true);
    expect(rangeAllowed(profile, 'hevc', 'ts', 'DOVI')).toBe(true);
    // Transcode target: StreamBuilder applies codec profiles with the HLS
    // segment container ("mp4"), so the MKV restriction does not apply and the
    // video stays copyable; `hevc-rangetype` then contains DOVI, which makes
    // the server tag the copied stream as dvh1 (DynamicHlsController).
    expect(hlsCopies(profile, 'mp4', 'hevc')).toBe(true);
    expect(rangeAllowed(profile, 'hevc', 'mp4', 'DOVIWithHDR10')).toBe(true);
    expect(rangeAllowed(profile, 'hevc', 'mp4', 'DOVI')).toBe(true);
    // The conditions applied to the HLS target (→ `hevc-rangetype`) list DOVI.
    const hlsRanges = applicable(profile, 'hevc', 'mp4')
      .flatMap((p) => p.Conditions ?? [])
      .filter((c) => c.Property === 'VideoRangeType')
      .map((c) => c.Value ?? '');
    expect(hlsRanges).toHaveLength(1);
    expect(hlsRanges[0]?.split('|')).toContain('DOVI');
    // Non-DV codecs are unaffected.
    expect(applicable(profile, 'h264', 'mkv')).toHaveLength(1);
  });

  it("'hdr10Fallback': MKV direct-plays the base layer, never profile 5", () => {
    const profile = buildDeviceProfile(WEBOS6, { dolbyVisionMkvStrategy: 'hdr10Fallback' });
    expect(rangeAllowed(profile, 'hevc', 'mkv', 'DOVI')).toBe(false);
    for (const range of ['DOVIWithHDR10', 'DOVIWithHLG', 'DOVIWithSDR', 'DOVIWithEL'] as const) {
      expect(rangeAllowed(profile, 'hevc', 'mkv', range)).toBe(true);
    }
    expect(rangeAllowed(profile, 'hevc', 'mp4', 'DOVI')).toBe(true);
  });

  it("'directPlay': no container restriction", () => {
    const profile = buildDeviceProfile(WEBOS6, { dolbyVisionMkvStrategy: 'directPlay' });
    expect(rangeAllowed(profile, 'hevc', 'mkv', 'DOVI')).toBe(true);
    expect(rangeAllowed(profile, 'hevc', 'mkv', 'DOVIWithHDR10')).toBe(true);
    expect(profile.CodecProfiles?.filter((p) => p.Container)).toEqual([]);
  });

  it("'remux' degrades to the base-layer fallback when HEVC cannot be copied into HLS", () => {
    const profile = buildDeviceProfile(WEBOS6, { allowHevcInHls: false });
    expect(hlsCopies(profile, 'mp4', 'hevc')).toBe(false);
    expect(rangeAllowed(profile, 'hevc', 'mkv', 'DOVIWithHDR10')).toBe(true);
    expect(rangeAllowed(profile, 'hevc', 'mkv', 'DOVI')).toBe(false);
  });

  it('takes the DV containers from the capabilities, overridable by option', () => {
    const allContainers = buildDeviceProfile({
      ...WEBOS6,
      dolbyVision: { profiles: [5, 8], containers: ['mp4', 'ts', 'mkv'] },
    });
    expect(rangeAllowed(allContainers, 'hevc', 'mkv', 'DOVI')).toBe(true);
    const overridden = buildDeviceProfile(WEBOS6, { dolbyVisionContainers: ['mp4'] });
    expect(rangeAllowed(overridden, 'hevc', 'ts', 'DOVIWithHDR10')).toBe(false);
    expect(rangeAllowed(overridden, 'hevc', 'mp4', 'DOVIWithHDR10')).toBe(true);
  });

  it('treats empty DV profile or container lists like "no Dolby Vision"', () => {
    const none = buildDeviceProfile(omit(WEBOS6, 'dolbyVision'));
    for (const dolbyVision of [
      { profiles: [], containers: ['mp4', 'ts'] as const },
      { profiles: [5, 8], containers: [] },
      { profiles: [5, 8], containers: ['hls'] as const },
    ]) {
      expect(buildDeviceProfile({ ...WEBOS6, dolbyVision })).toEqual(none);
    }
    expect(getSupportedVideoRangeTypes('hevc', ['hdr10', 'dolbyVision'], { profiles: [] })).toEqual(
      getSupportedVideoRangeTypes('hevc', ['hdr10', 'dolbyVision']),
    );
  });

  it("ignores 'hls' in the DV containers", () => {
    const withHls = buildDeviceProfile({
      ...WEBOS6,
      dolbyVision: { profiles: [5, 8], containers: ['mp4', 'ts', 'hls'] },
    });
    expect(withHls).toEqual(buildDeviceProfile(WEBOS6));
  });
});

describe('buildDeviceProfile – browser', () => {
  const profile = buildDeviceProfile(BROWSER);

  it('direct-plays only MP4/WebM with H.264/VP9', () => {
    expect(
      profile.DirectPlayProfiles?.filter((p) => p.Type === 'Video').map((p) => p.Container),
    ).toEqual(['mp4,m4v,mov', 'webm']);
    expect(profile.DirectPlayProfiles?.find((p) => p.Container === 'webm')).toMatchObject({
      VideoCodec: 'vp9',
      AudioCodec: 'opus,vorbis',
    });
    const audio = allAudioCodecs(profile);
    for (const codec of ['ac3', 'eac3', 'dts', 'truehd']) expect(audio).not.toContain(codec);
  });

  it('transcodes to H.264 + stereo AAC', () => {
    expect(profile.TranscodingProfiles?.[0]).toMatchObject({
      Container: 'mp4',
      VideoCodec: 'h264',
      MaxAudioChannels: '2',
    });
    expect(profile.TranscodingProfiles?.[0]?.AudioCodec?.split(',')[0]).toBe('aac');
  });

  it('allows only SDR, 1080p, level 4.2 and restricts secondary audio', () => {
    const h264 = videoProfile(profile, 'h264');
    expect(cond(h264, 'VideoRangeType')?.Value).toBe('SDR');
    expect(cond(h264, 'Height')?.Value).toBe('1080');
    expect(cond(h264, 'VideoLevel')?.Value).toBe('42');
    expect(profile.CodecProfiles).toContainEqual({
      Type: 'VideoAudio',
      Conditions: [
        { Condition: 'Equals', Property: 'IsSecondaryAudio', Value: 'false', IsRequired: false },
      ],
    });
  });

  it('can prefer MPEG-TS segments', () => {
    const ts = buildDeviceProfile(BROWSER, { hlsSegmentContainer: 'ts' });
    expect(ts.TranscodingProfiles?.[0]?.Container).toBe('ts');
  });
});

describe('getSupportedVideoRangeTypes', () => {
  it('falls back to base layers when the display cannot do DV', () => {
    expect(getSupportedVideoRangeTypes('hevc', ['hdr10'])).toEqual([
      'SDR',
      'HDR10',
      'HDR10Plus',
      'DOVIWithSDR',
      'DOVIWithHDR10',
      'DOVIWithHDR10Plus',
      'DOVIWithEL',
      'DOVIWithELHDR10Plus',
      'DOVIInvalid',
    ]);
    expect(getSupportedVideoRangeTypes('hevc', ['hlg'])).toEqual([
      'SDR',
      'HLG',
      'DOVIWithSDR',
      'DOVIWithHLG',
    ]);
    expect(getSupportedVideoRangeTypes('hevc', ['hdr10'], { fallback: false })).toEqual([
      'SDR',
      'HDR10',
      'HDR10Plus',
    ]);
  });

  it('never allows profile 5 (DOVI) without DV profile 5', () => {
    expect(getSupportedVideoRangeTypes('hevc', ['hdr10', 'hlg'])).not.toContain('DOVI');
    expect(
      getSupportedVideoRangeTypes('hevc', ['hdr10', 'dolbyVision'], { profiles: [8] }),
    ).not.toContain('DOVI');
    expect(
      getSupportedVideoRangeTypes('hevc', ['hdr10', 'dolbyVision'], { profiles: [5] }),
    ).toContain('DOVI');
    expect(getSupportedVideoRangeTypes('av1', [])).toEqual(['SDR', 'DOVIWithSDR']);
    expect(
      getSupportedVideoRangeTypes('h264', ['hdr10', 'dolbyVision'], { profiles: [5, 8] }),
    ).toEqual(['SDR', 'HDR10', 'HDR10Plus']);
  });
});
