import type {
  CodecProfile,
  DeviceProfile,
  DirectPlayProfile,
  ProfileCondition,
  SubtitleProfile,
  TranscodingProfile,
  VideoRangeType,
} from '../api/dto';
import type {
  AudioCodec,
  ContainerFormat,
  HdrFormat,
  MediaCapabilities,
  VideoCodec,
  VideoCodecSupport,
} from './capabilities';

export type { DeviceProfile };

/** Default bitrate cap when neither options nor capabilities give one (120 Mbit/s). */
export const DEFAULT_MAX_STREAMING_BITRATE = 120_000_000;

export interface DeviceProfileOptions {
  /** Profile name shown in server logs. Default `Cleanfin`. */
  readonly name?: string;
  /** Bitrate cap in bit/s. Default: capabilities, else {@link DEFAULT_MAX_STREAMING_BITRATE}. */
  readonly maxStreamingBitrate?: number;
  /** Max channels for audio the device decodes itself (it downmixes). Default 6. */
  readonly maxAudioChannels?: number;
  /** Channels of transcoded audio. Default 6 with AC3/EAC3 passthrough, else 2. */
  readonly transcodingMaxAudioChannels?: number;
  /**
   * Whether the player can switch between audio tracks of a direct-played
   * file. If not (most browsers), a non-default track forces a remux.
   * Default `false`.
   */
  readonly canSwitchAudioTracks?: boolean;
  /** Segment container of HLS transcodes. Default `mp4` (fMP4); `ts` is offered as fallback. */
  readonly hlsSegmentContainer?: 'mp4' | 'ts';
  /** Allow HEVC as transcode target / copy in fMP4 HLS (if HEVC is supported). Default `true`. */
  readonly allowHevcInHls?: boolean;
  /** Allow AV1 as transcode target / copy in fMP4 HLS (if AV1 is supported). Default `false`. */
  readonly allowAv1InHls?: boolean;
  /** Maximum codec levels in Jellyfin notation (H.264 `51` = 5.1, HEVC `153` = 5.1). */
  readonly videoLevels?: Partial<Record<VideoCodec, number>>;
  /**
   * Containers in which Dolby Vision itself is rendered. Elsewhere, DV
   * streams are only allowed via their HDR10/HLG/SDR base layer.
   * Default: all direct-play containers.
   */
  readonly dolbyVisionContainers?: readonly ContainerFormat[];
  /**
   * Direct-play Dolby Vision streams that carry an HDR10/HLG/SDR-compatible
   * base layer (profiles 7, 8.x, 10.x) as that base format when the display
   * cannot do DV. Default `true`.
   */
  readonly dolbyVisionFallback?: boolean;
}

// Jellyfin's names for containers and codecs.
const CONTAINER_NAMES: Record<Exclude<ContainerFormat, 'hls'>, string> = {
  mp4: 'mp4,m4v,mov',
  mkv: 'mkv',
  webm: 'webm',
  ts: 'ts,mpegts,m2ts',
};

const AUDIO_CODEC_NAMES: Record<AudioCodec, readonly string[]> = {
  aac: ['aac'],
  mp3: ['mp3'],
  opus: ['opus'],
  vorbis: ['vorbis'],
  flac: ['flac'],
  alac: ['alac'],
  pcm: ['pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le'],
  ac3: ['ac3'],
  eac3: ['eac3'],
  dts: ['dts'],
  truehd: ['truehd'],
};

const VIDEO_IN_CONTAINER: Record<Exclude<ContainerFormat, 'hls'>, readonly VideoCodec[]> = {
  mp4: ['h264', 'hevc', 'av1', 'vp9'],
  mkv: ['h264', 'hevc', 'av1', 'vp9'],
  webm: ['vp9', 'av1'],
  ts: ['h264', 'hevc'],
};

const AUDIO_IN_CONTAINER: Record<Exclude<ContainerFormat, 'hls'>, readonly AudioCodec[]> = {
  mp4: ['aac', 'mp3', 'ac3', 'eac3', 'opus', 'flac', 'alac'],
  mkv: ['aac', 'mp3', 'ac3', 'eac3', 'opus', 'vorbis', 'flac', 'alac', 'pcm', 'dts', 'truehd'],
  webm: ['opus', 'vorbis'],
  ts: ['aac', 'mp3', 'ac3', 'eac3'],
};

/** Audio-only direct play: container names per codec. */
const AUDIO_FILE_CONTAINERS: Partial<Record<AudioCodec, string>> = {
  mp3: 'mp3',
  aac: 'aac,m4a,m4b',
  flac: 'flac',
  opus: 'ogg,opus,webm',
  vorbis: 'ogg,webm',
  alac: 'm4a',
};

/** Codecs that can carry Dolby Vision (HEVC: profiles 5/7/8, AV1: profile 10). */
const DOLBY_VISION_CODECS: readonly VideoCodec[] = ['hevc', 'av1'];

function condition(
  Property: ProfileCondition['Property'],
  Condition: ProfileCondition['Condition'],
  Value: string,
): ProfileCondition {
  // Not required: streams with unknown values are not rejected.
  return { Condition, Property, Value, IsRequired: false };
}

function unique<T>(values: readonly T[]): T[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

/**
 * The `VideoRangeType`s a codec may direct-play with the given HDR support.
 *
 * Jellyfin matches these literally (only HDR10+ counts as HDR10), so the
 * Dolby Vision variants with a compatible base layer must be listed explicitly:
 * profile 8.1 → `DOVIWithHDR10`, 8.4 → `DOVIWithHLG`, 8.2/10.2 → `DOVIWithSDR`,
 * 7 → `DOVIWithEL`, profile 5 → `DOVI` (no fallback, DV displays only).
 */
export function getSupportedVideoRangeTypes(
  codec: VideoCodec,
  hdr: readonly HdrFormat[],
  dolbyVisionFallback = true,
): VideoRangeType[] {
  const hdr10 = hdr.includes('hdr10');
  const hlg = hdr.includes('hlg');
  const ranges: VideoRangeType[] = ['SDR'];
  if (hdr10) ranges.push('HDR10', 'HDR10Plus');
  if (hlg) ranges.push('HLG');
  if (!DOLBY_VISION_CODECS.includes(codec)) return ranges;

  if (hdr.includes('dolbyVision')) {
    ranges.push('DOVI', 'DOVIWithHDR10', 'DOVIWithHDR10Plus', 'DOVIWithHLG', 'DOVIWithSDR');
    // Profile 7 (dual layer): the TV renders the base layer; the EL is ignored.
    if (hdr10) ranges.push('DOVIWithEL', 'DOVIWithELHDR10Plus');
  } else if (dolbyVisionFallback) {
    ranges.push('DOVIWithSDR');
    if (hdr10)
      ranges.push('DOVIWithHDR10', 'DOVIWithHDR10Plus', 'DOVIWithEL', 'DOVIWithELHDR10Plus');
    if (hlg) ranges.push('DOVIWithHLG');
  }
  return ranges;
}

function defaultLevel(support: VideoCodecSupport): number | undefined {
  const uhd = support.maxHeight >= 2160 || support.maxWidth >= 3840;
  switch (support.codec) {
    case 'h264':
      return uhd ? 51 : 42;
    case 'hevc':
      return uhd ? 153 : 123;
    default:
      return undefined;
  }
}

function videoCodecProfiles(
  caps: MediaCapabilities,
  options: DeviceProfileOptions,
): CodecProfile[] {
  const profiles: CodecProfile[] = [];
  const fallback = options.dolbyVisionFallback ?? true;
  const directContainers = caps.containers.filter(
    (c): c is Exclude<ContainerFormat, 'hls'> => c !== 'hls',
  );
  const dvContainers = options.dolbyVisionContainers;
  const nonDvContainers = dvContainers
    ? directContainers.filter((c) => !dvContainers.includes(c))
    : [];

  for (const support of caps.video) {
    const conditions: ProfileCondition[] = [];
    if (support.profiles.length > 0) {
      conditions.push(condition('VideoProfile', 'EqualsAny', support.profiles.join('|')));
    }
    conditions.push(
      condition('VideoBitDepth', 'LessThanEqual', String(support.maxBitDepth)),
      condition('Width', 'LessThanEqual', String(support.maxWidth)),
      condition('Height', 'LessThanEqual', String(support.maxHeight)),
    );
    const level = options.videoLevels?.[support.codec] ?? defaultLevel(support);
    if (level !== undefined)
      conditions.push(condition('VideoLevel', 'LessThanEqual', String(level)));
    conditions.push(
      condition(
        'VideoRangeType',
        'EqualsAny',
        getSupportedVideoRangeTypes(support.codec, caps.hdr, fallback).join('|'),
      ),
    );
    profiles.push({ Type: 'Video', Codec: support.codec, Conditions: conditions });

    // Containers without DV rendering: only the base-layer formats. All
    // matching codec profiles must pass, so this narrows the list above.
    if (
      caps.hdr.includes('dolbyVision') &&
      DOLBY_VISION_CODECS.includes(support.codec) &&
      nonDvContainers.length > 0
    ) {
      const withoutDv = caps.hdr.filter((h) => h !== 'dolbyVision');
      profiles.push({
        Type: 'Video',
        Codec: support.codec,
        Container: nonDvContainers.map((c) => CONTAINER_NAMES[c]).join(','),
        Conditions: [
          condition(
            'VideoRangeType',
            'EqualsAny',
            getSupportedVideoRangeTypes(support.codec, withoutDv, fallback).join('|'),
          ),
        ],
      });
    }
  }
  return profiles;
}

function audioCodecProfiles(
  caps: MediaCapabilities,
  options: DeviceProfileOptions,
): CodecProfile[] {
  const profiles: CodecProfile[] = [];
  const maxChannels = options.maxAudioChannels ?? 6;
  // Passthrough codecs go to the receiver untouched: no channel limit.
  for (const codec of caps.audio) {
    if (caps.audioPassthrough.includes(codec)) continue;
    profiles.push({
      Type: 'VideoAudio',
      Codec: AUDIO_CODEC_NAMES[codec].join(','),
      Conditions: [condition('AudioChannels', 'LessThanEqual', String(maxChannels))],
    });
  }
  if (!options.canSwitchAudioTracks) {
    profiles.push({
      Type: 'VideoAudio',
      Conditions: [condition('IsSecondaryAudio', 'Equals', 'false')],
    });
  }
  return profiles;
}

function directPlayProfiles(caps: MediaCapabilities): DirectPlayProfile[] {
  const playableAudio = unique([...caps.audio, ...caps.audioPassthrough]);
  const videoCodecs = caps.video.map((v) => v.codec);
  const profiles: DirectPlayProfile[] = [];

  for (const container of caps.containers) {
    if (container === 'hls') continue;
    const video = VIDEO_IN_CONTAINER[container].filter((c) => videoCodecs.includes(c));
    // Audio the device can neither decode nor pass through (e.g. DTS, TrueHD)
    // is left out, so the server transcodes only the audio.
    const audio = AUDIO_IN_CONTAINER[container].filter((c) => playableAudio.includes(c));
    if (video.length === 0) continue;
    profiles.push({
      Type: 'Video',
      Container: CONTAINER_NAMES[container],
      VideoCodec: video.join(','),
      AudioCodec: audio.flatMap((c) => AUDIO_CODEC_NAMES[c]).join(','),
    });
  }

  for (const codec of caps.audio) {
    const container = AUDIO_FILE_CONTAINERS[codec];
    if (container) {
      profiles.push({
        Type: 'Audio',
        Container: container,
        AudioCodec: AUDIO_CODEC_NAMES[codec].join(','),
      });
    }
  }
  return profiles;
}

/** Audio codecs for transcodes: passthrough formats first (encode target = first entry). */
function transcodeAudioCodecs(caps: MediaCapabilities, container: 'mp4' | 'ts'): string[] {
  const codecs: string[] = [];
  if (caps.audioPassthrough.includes('ac3') || caps.audio.includes('ac3')) codecs.push('ac3');
  if (caps.audioPassthrough.includes('eac3') || caps.audio.includes('eac3')) codecs.push('eac3');
  codecs.push('aac');
  if (caps.audio.includes('mp3')) codecs.push('mp3');
  if (container === 'mp4') {
    // Copyable in fMP4 when the device decodes them.
    for (const c of ['opus', 'flac', 'alac'] as const) if (caps.audio.includes(c)) codecs.push(c);
  }
  return codecs;
}

function hlsProfile(
  container: 'mp4' | 'ts',
  videoCodecs: string[],
  audioCodecs: string[],
  maxAudioChannels: number,
): TranscodingProfile {
  return {
    Type: 'Video',
    Container: container,
    Protocol: 'hls',
    Context: 'Streaming',
    VideoCodec: videoCodecs.join(','),
    AudioCodec: audioCodecs.join(','),
    MaxAudioChannels: String(maxAudioChannels),
    MinSegments: 1,
    SegmentLength: 0,
    BreakOnNonKeyFrames: false,
    CopyTimestamps: false,
    EnableAudioVbrEncoding: true,
    EnableMpegtsM2TsMode: false,
    EnableSubtitlesInManifest: false,
    EstimateContentLength: false,
    TranscodeSeekInfo: 'Auto',
  };
}

function transcodingProfiles(
  caps: MediaCapabilities,
  options: DeviceProfileOptions,
): TranscodingProfile[] {
  const supported = caps.video.map((v) => v.codec);
  const passthroughSurround =
    caps.audioPassthrough.includes('ac3') || caps.audioPassthrough.includes('eac3');
  const channels = options.transcodingMaxAudioChannels ?? (passthroughSurround ? 6 : 2);

  // H.264 first: it is the encode target; the others are only copied (remux).
  const fmp4Video = ['h264'];
  if (supported.includes('hevc') && (options.allowHevcInHls ?? true)) fmp4Video.push('hevc');
  if (supported.includes('av1') && (options.allowAv1InHls ?? false)) fmp4Video.push('av1');

  const fmp4 = hlsProfile('mp4', fmp4Video, transcodeAudioCodecs(caps, 'mp4'), channels);
  const ts = hlsProfile('ts', ['h264'], transcodeAudioCodecs(caps, 'ts'), channels);
  const video = (options.hlsSegmentContainer ?? 'mp4') === 'mp4' ? [fmp4, ts] : [ts, fmp4];

  const audioCodec = caps.audio.includes('mp3') ? 'mp3' : 'aac';
  const audio: TranscodingProfile = {
    Type: 'Audio',
    Container: audioCodec,
    AudioCodec: audioCodec,
    Protocol: 'http',
    Context: 'Streaming',
    MaxAudioChannels: '2',
    MinSegments: 0,
    SegmentLength: 0,
    BreakOnNonKeyFrames: false,
    CopyTimestamps: false,
    EnableAudioVbrEncoding: true,
    EnableMpegtsM2TsMode: false,
    EnableSubtitlesInManifest: false,
    EstimateContentLength: false,
    TranscodeSeekInfo: 'Auto',
  };
  return [...video, audio];
}

/**
 * Subtitles: every convertible text format (SRT, VTT, mov_text, …) is
 * delivered externally as WebVTT for Cleanfin's own renderer. ASS/SSA cannot be
 * converted by Jellyfin and image formats (PGS, VobSub, DVB) cannot be
 * delivered as text, so the server burns them in (`Encode`, its fallback).
 */
function subtitleProfiles(): SubtitleProfile[] {
  return [
    { Format: 'vtt', Method: 'External' },
    ...['ass', 'ssa', 'pgssub', 'dvdsub', 'dvbsub'].map((Format): SubtitleProfile => ({
      Format,
      Method: 'Encode',
    })),
  ];
}

/**
 * Builds the Jellyfin `DeviceProfile` for a device's capabilities.
 *
 * - DirectPlay: every supported container × video codec, with only the audio
 *   codecs the device decodes or passes through.
 * - Transcoding: HLS fMP4 (default) and MPEG-TS; H.264 encode target, HEVC/AV1
 *   copyable; audio target AC3/EAC3 when passed through, else AAC.
 * - CodecProfiles: profile, bit depth, resolution, level and VideoRangeType
 *   (HDR10, HLG, Dolby Vision incl. base-layer fallbacks) per codec; audio
 *   channel limits; secondary-audio restriction.
 * - Subtitles: text as external VTT, ASS/PGS/VobSub burned in.
 */
export function buildDeviceProfile(
  caps: MediaCapabilities,
  options: DeviceProfileOptions = {},
): DeviceProfile {
  const bitrate =
    options.maxStreamingBitrate ?? caps.maxStreamingBitrate ?? DEFAULT_MAX_STREAMING_BITRATE;
  return {
    Name: options.name ?? 'Cleanfin',
    MaxStreamingBitrate: bitrate,
    MaxStaticBitrate: bitrate,
    MusicStreamingTranscodingBitrate: 384_000,
    DirectPlayProfiles: directPlayProfiles(caps),
    TranscodingProfiles: transcodingProfiles(caps, options),
    ContainerProfiles: [],
    CodecProfiles: [...videoCodecProfiles(caps, options), ...audioCodecProfiles(caps, options)],
    SubtitleProfiles: subtitleProfiles(),
  };
}
