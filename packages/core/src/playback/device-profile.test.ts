import { describe, expect, it } from 'vitest';
import type { CodecProfile, DeviceProfile, ProfileCondition } from '../api/dto';
import type { MediaCapabilities } from './capabilities';
import { buildDeviceProfile, getSupportedVideoRangeTypes } from './device-profile';

/** LG OLED A1-like: webOS 6, 4K HEVC Main10, DV/HDR10/HLG, AC3/EAC3 passthrough, no DTS/TrueHD. */
const WEBOS6: MediaCapabilities = {
  containers: ['mp4', 'mkv', 'ts', 'webm', 'hls'],
  video: [
    {
      codec: 'hevc',
      profiles: ['main', 'main 10'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
    },
    {
      codec: 'h264',
      profiles: ['high', 'main', 'baseline', 'constrained baseline'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 8,
    },
    {
      codec: 'vp9',
      profiles: ['profile 0', 'profile 2'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
    },
    { codec: 'av1', profiles: ['main'], maxWidth: 3840, maxHeight: 2160, maxBitDepth: 10 },
  ],
  audio: ['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm', 'ac3', 'eac3'],
  audioPassthrough: ['ac3', 'eac3'],
  hdr: ['hdr10', 'hlg', 'dolbyVision'],
  maxStreamingBitrate: 100_000_000,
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

const videoProfile = (profile: DeviceProfile, codec: string): CodecProfile | undefined =>
  profile.CodecProfiles?.find((p) => p.Type === 'Video' && p.Codec === codec && !p.Container);

const cond = (codecProfile: CodecProfile | undefined, property: ProfileCondition['Property']) =>
  codecProfile?.Conditions?.find((c) => c.Property === property);

const allAudioCodecs = (profile: DeviceProfile): string[] =>
  (profile.DirectPlayProfiles ?? [])
    .filter((p) => p.Type === 'Video')
    .flatMap((p) => (p.AudioCodec ?? '').split(','));

describe('buildDeviceProfile – webOS 6 TV', () => {
  const profile = buildDeviceProfile(WEBOS6, { canSwitchAudioTracks: true });

  it('direct-plays MKV/MP4/TS with HEVC, H.264, VP9 and AV1', () => {
    const mkv = profile.DirectPlayProfiles?.find((p) => p.Container === 'mkv');
    expect(mkv?.VideoCodec?.split(',').sort()).toEqual(['av1', 'h264', 'hevc', 'vp9']);
    expect(profile.DirectPlayProfiles?.find((p) => p.Container?.startsWith('mp4'))?.Container).toBe(
      'mp4,m4v,mov',
    );
    expect(profile.DirectPlayProfiles?.find((p) => p.Container?.startsWith('ts'))?.VideoCodec).toBe(
      'h264,hevc',
    );
    expect(profile.MaxStreamingBitrate).toBe(100_000_000);
  });

  it('never direct-plays DTS or TrueHD, but passes AC3/EAC3 through', () => {
    const audio = allAudioCodecs(profile);
    expect(audio).toContain('ac3');
    expect(audio).toContain('eac3');
    expect(audio).not.toContain('dts');
    expect(audio).not.toContain('truehd');
  });

  it('transcodes audio to AC3/EAC3 5.1 via fMP4 HLS while copying HEVC', () => {
    const [first, second] = profile.TranscodingProfiles ?? [];
    expect(first).toMatchObject({
      Type: 'Video',
      Container: 'mp4',
      Protocol: 'hls',
      Context: 'Streaming',
      VideoCodec: 'h264,hevc',
      MaxAudioChannels: '6',
    });
    expect(first?.AudioCodec?.split(',').slice(0, 3)).toEqual(['ac3', 'eac3', 'aac']);
    expect(second).toMatchObject({ Container: 'ts', VideoCodec: 'h264' });
  });

  it('limits HEVC to Main/Main10, 10 bit, 4K, level 5.1 and allows HDR10/HLG/DV', () => {
    const hevc = videoProfile(profile, 'hevc');
    expect(cond(hevc, 'VideoProfile')?.Value).toBe('main|main 10');
    expect(cond(hevc, 'VideoBitDepth')).toMatchObject({ Condition: 'LessThanEqual', Value: '10' });
    expect(cond(hevc, 'Width')?.Value).toBe('3840');
    expect(cond(hevc, 'Height')?.Value).toBe('2160');
    expect(cond(hevc, 'VideoLevel')?.Value).toBe('153');
    const ranges = cond(hevc, 'VideoRangeType')?.Value?.split('|');
    expect(ranges).toEqual(
      expect.arrayContaining([
        'SDR',
        'HDR10',
        'HDR10Plus',
        'HLG',
        'DOVI',
        'DOVIWithHDR10',
        'DOVIWithHLG',
        'DOVIWithSDR',
      ]),
    );
    expect(ranges).not.toContain('DOVIInvalid');
    expect(cond(hevc, 'VideoRangeType')?.IsRequired).toBe(false);
  });

  it('keeps Dolby Vision off H.264/VP9 and sets the H.264 level', () => {
    const h264 = videoProfile(profile, 'h264');
    expect(cond(h264, 'VideoRangeType')?.Value).toBe('SDR|HDR10|HDR10Plus|HLG');
    expect(cond(h264, 'VideoBitDepth')?.Value).toBe('8');
    expect(cond(h264, 'VideoLevel')?.Value).toBe('51');
    expect(cond(videoProfile(profile, 'vp9'), 'VideoRangeType')?.Value).not.toContain('DOVI');
    expect(cond(videoProfile(profile, 'av1'), 'VideoRangeType')?.Value).toContain('DOVI');
  });

  it('adds no channel limit for passthrough codecs and no secondary-audio restriction', () => {
    const audioProfiles = profile.CodecProfiles?.filter((p) => p.Type === 'VideoAudio') ?? [];
    expect(audioProfiles.map((p) => p.Codec)).not.toContain('ac3');
    expect(audioProfiles.map((p) => p.Codec)).toContain('aac');
    expect(
      audioProfiles.some((p) => p.Conditions?.some((c) => c.Property === 'IsSecondaryAudio')),
    ).toBe(false);
  });

  it('delivers text subtitles as external VTT and burns in ASS/PGS', () => {
    expect(profile.SubtitleProfiles).toContainEqual({ Format: 'vtt', Method: 'External' });
    for (const format of ['ass', 'ssa', 'pgssub', 'dvdsub']) {
      expect(profile.SubtitleProfiles).toContainEqual({ Format: format, Method: 'Encode' });
    }
    expect(profile.SubtitleProfiles?.filter((p) => p.Method === 'External')).toHaveLength(1);
  });

  it('restricts DV to configured containers, keeping base-layer fallbacks elsewhere', () => {
    const restricted = buildDeviceProfile(WEBOS6, { dolbyVisionContainers: ['mp4', 'ts'] });
    const mkvHevc = restricted.CodecProfiles?.find((p) => p.Codec === 'hevc' && p.Container);
    expect(mkvHevc?.Container).toBe('mkv,webm');
    const ranges = cond(mkvHevc, 'VideoRangeType')?.Value?.split('|');
    expect(ranges).not.toContain('DOVI');
    expect(ranges).toContain('DOVIWithHDR10');
    expect(ranges).toContain('HDR10');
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

  it('transcodes to H.264 + stereo AAC and uses the default bitrate', () => {
    expect(profile.TranscodingProfiles?.[0]).toMatchObject({
      Container: 'mp4',
      VideoCodec: 'h264',
      MaxAudioChannels: '2',
    });
    expect(profile.TranscodingProfiles?.[0]?.AudioCodec?.split(',')[0]).toBe('aac');
    expect(profile.MaxStreamingBitrate).toBe(120_000_000);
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
  it('falls back to base layers without DV support', () => {
    expect(getSupportedVideoRangeTypes('hevc', ['hdr10'])).toEqual([
      'SDR',
      'HDR10',
      'HDR10Plus',
      'DOVIWithSDR',
      'DOVIWithHDR10',
      'DOVIWithHDR10Plus',
      'DOVIWithEL',
      'DOVIWithELHDR10Plus',
    ]);
    expect(getSupportedVideoRangeTypes('hevc', ['hlg'])).toEqual([
      'SDR',
      'HLG',
      'DOVIWithSDR',
      'DOVIWithHLG',
    ]);
    expect(getSupportedVideoRangeTypes('hevc', ['hdr10'], false)).toEqual([
      'SDR',
      'HDR10',
      'HDR10Plus',
    ]);
  });

  it('never allows profile 5 (DOVI) without DV', () => {
    expect(getSupportedVideoRangeTypes('hevc', ['hdr10', 'hlg'])).not.toContain('DOVI');
    expect(getSupportedVideoRangeTypes('av1', [])).toEqual(['SDR', 'DOVIWithSDR']);
  });
});
