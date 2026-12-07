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

/**
 * Default bitrate cap when neither options nor capabilities give one
 * (400 Mbit/s). Jellyfin compares it with the container bitrate
 * (`ContainerBitrateExceedsLimit`) and, for HLS remuxes, derives `VideoBitrate`
 * from it, which must not be below the source's video bitrate or the server
 * refuses to copy the video (`EncodingHelper.CanStreamCopyVideo`). UHD Blu-ray
 * remuxes peak around 100–130 Mbit/s, so 400 Mbit/s never blocks them; the
 * server sends the value as Int32, so it must stay below 2^31. A transcode is
 * never encoded above the source bitrate, so a high cap costs nothing.
 */
export const DEFAULT_MAX_STREAMING_BITRATE = 400_000_000;

/**
 * What to do with Dolby Vision video in containers where the device does not
 * render DV (`MediaCapabilities.dolbyVision.containers`; webOS < 25: MKV).
 *
 * - `remux` (default, like jellyfin-web): no direct play of any DV stream from
 *   these containers. The server remuxes to HLS fMP4 copying the video, which
 *   keeps Dolby Vision (profile 5 needs this anyway). Falls back to
 *   `hdr10Fallback` when the codec cannot be copied into fMP4 HLS.
 * - `hdr10Fallback`: direct play DV streams with an HDR10/HLG/SDR base layer
 *   (profiles 7, 8.x); the TV shows the base layer without DV. Profile 5
 *   (`DOVI`) is still remuxed.
 * - `directPlay`: no container restriction; the TV gets the file as is
 *   (for comparing on the device; profile 5 in MKV may show wrong colours).
 */
export type DolbyVisionMkvStrategy = 'remux' | 'hdr10Fallback' | 'directPlay';

export interface DeviceProfileOptions {
  /** Profile name shown in server logs. Default `Cleanfin`. */
  readonly name?: string;
  /** Bitrate cap in bit/s. Default: capabilities, else {@link DEFAULT_MAX_STREAMING_BITRATE}. */
  readonly maxStreamingBitrate?: number;
  /**
   * Max channels for audio the device decodes itself (it downmixes). Default 6.
   * Per-codec limits from `MediaCapabilities.audioMaxChannels` lower it further.
   */
  readonly maxAudioChannels?: number;
  /**
   * Channel limit of the HLS transcoding profiles. Audio with more channels is
   * re-encoded instead of copied. Default 8 with EAC3 passthrough (7.1 EAC3 /
   * Atmos is copied; re-encodes are capped at 5.1 by the server's AC3/EAC3
   * encoders anyway), 6 with AC3 passthrough only, else 2.
   */
  readonly transcodingMaxAudioChannels?: number;
  /**
   * Whether the player can switch between audio tracks of a direct-played
   * file. If not, a non-default track forces a remux.
   * Default: `MediaCapabilities.canSwitchAudioTracks`, else `false`.
   */
  readonly canSwitchAudioTracks?: boolean;
  /** Segment container of HLS transcodes. Default `mp4` (fMP4); `ts` is offered as fallback. */
  readonly hlsSegmentContainer?: 'mp4' | 'ts';
  /**
   * Allow HEVC as copy target in HLS (fMP4, and MPEG-TS where the device plays
   * HEVC in TS), if HEVC is supported. Default `true`.
   */
  readonly allowHevcInHls?: boolean;
  /** Allow AV1 as transcode target / copy in fMP4 HLS (if AV1 is supported). Default `false`. */
  readonly allowAv1InHls?: boolean;
  /**
   * Maximum codec levels in Jellyfin notation (H.264 `51` = 5.1, HEVC `153` = 5.1,
   * AV1 `13` = 5.1). Default: `VideoCodecSupport.maxLevel`, else estimated
   * from the resolution.
   */
  readonly videoLevels?: Partial<Record<VideoCodec, number>>;
  /**
   * Containers in which Dolby Vision itself is rendered.
   * Default: `MediaCapabilities.dolbyVision.containers`, else all direct-play containers.
   */
  readonly dolbyVisionContainers?: readonly ContainerFormat[];
  /**
   * Direct-play Dolby Vision streams that carry an HDR10/HLG/SDR-compatible
   * base layer (profiles 7, 8.x, 10.x) as that base format when the display
   * cannot do DV. Default `true`.
   */
  readonly dolbyVisionFallback?: boolean;
  /** See {@link DolbyVisionMkvStrategy}. Default `remux`. */
  readonly dolbyVisionMkvStrategy?: DolbyVisionMkvStrategy;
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

export interface VideoRangeTypeOptions {
  /**
   * Dolby Vision profiles the device renders as DV (`MediaCapabilities.dolbyVision.profiles`).
   * Without it, `'dolbyVision'` in `hdr` is ignored (treated as a non-DV display).
   */
  readonly profiles?: readonly number[];
  /** Allow DV streams with a compatible base layer on non-DV displays. Default `true`. */
  readonly fallback?: boolean;
}

/**
 * The `VideoRangeType`s a codec may direct-play with the given HDR support.
 *
 * Jellyfin matches these literally, so the Dolby Vision variants must be
 * listed explicitly:
 * - DV display: `DOVI` (profile 5, no fallback) only with DV profile 5;
 *   `DOVIWithHDR10/HLG/SDR/HDR10Plus` (profile 8.x) only with profile 8
 *   (AV1: both with profile 10).
 * - Non-DV display (with `fallback`): the base layer of 8.1/8.4/8.2/10.x is
 *   played as HDR10/HLG/SDR.
 * - HEVC with HDR10 (DV display or fallback): `DOVIWithEL`,
 *   `DOVIWithELHDR10Plus` (profile 7, the TV plays the HDR10 base layer) and
 *   `DOVIInvalid` (broken DV config, HDR10-compatible), as jellyfin-web does
 *   on webOS, to avoid 4K video transcodes.
 */
export function getSupportedVideoRangeTypes(
  codec: VideoCodec,
  hdr: readonly HdrFormat[],
  options: VideoRangeTypeOptions = {},
): VideoRangeType[] {
  const hdr10 = hdr.includes('hdr10');
  const hlg = hdr.includes('hlg');
  const ranges: VideoRangeType[] = ['SDR'];
  if (hdr10) ranges.push('HDR10', 'HDR10Plus');
  if (hlg) ranges.push('HLG');
  if (!DOLBY_VISION_CODECS.includes(codec)) return ranges;

  // An empty profile list is treated like an unknown one (no DV rendering).
  const dvProfiles =
    hdr.includes('dolbyVision') && options.profiles && options.profiles.length > 0
      ? options.profiles
      : undefined;
  const dvDisplay = dvProfiles !== undefined;
  const fallback = !dvDisplay && (options.fallback ?? true);
  const has = (profile: number) => dvProfiles?.includes(profile) ?? false;
  const noFallbackProfile = codec === 'hevc' ? has(5) : has(10);
  const baseLayerProfile = codec === 'hevc' ? has(8) : has(10);

  if (noFallbackProfile) ranges.push('DOVI');
  if (baseLayerProfile) {
    ranges.push('DOVIWithHDR10', 'DOVIWithHLG', 'DOVIWithSDR', 'DOVIWithHDR10Plus');
  } else if (fallback) {
    ranges.push('DOVIWithSDR');
    if (hdr10) ranges.push('DOVIWithHDR10', 'DOVIWithHDR10Plus');
    if (hlg) ranges.push('DOVIWithHLG');
  }
  if (codec === 'hevc' && hdr10 && (dvDisplay || fallback)) {
    ranges.push('DOVIWithEL', 'DOVIWithELHDR10Plus', 'DOVIInvalid');
  }
  return ranges;
}

function estimatedLevel(support: VideoCodecSupport): number | undefined {
  const uhd = support.maxHeight >= 2160 || support.maxWidth >= 3840;
  switch (support.codec) {
    case 'h264':
      return uhd ? 51 : 42;
    case 'hevc':
      return uhd ? 153 : 123;
    case 'av1':
      // seq_level_idx: 13 = 5.1 (2160p60), 9 = 4.1 (1080p60)
      return uhd ? 13 : 9;
    default:
      return undefined;
  }
}

type DirectContainer = Exclude<ContainerFormat, 'hls'>;

function directContainers(caps: MediaCapabilities): DirectContainer[] {
  return caps.containers.filter((c): c is DirectContainer => c !== 'hls');
}

/** HDR formats of one codec: its own list, limited to what the display handles. */
function codecHdr(caps: MediaCapabilities, support: VideoCodecSupport): HdrFormat[] {
  return (support.hdr ?? []).filter((format) => caps.hdr.includes(format));
}

/** Video codecs copyable into each HLS segment container. */
function hlsVideoCodecs(
  caps: MediaCapabilities,
  options: DeviceProfileOptions,
): Record<'mp4' | 'ts', VideoCodec[]> {
  const supported = caps.video.map((v) => v.codec);
  const hevc = supported.includes('hevc') && (options.allowHevcInHls ?? true);
  // H.264 first: it is the encode target; the others are only copied (remux).
  const mp4: VideoCodec[] = ['h264'];
  if (hevc) mp4.push('hevc');
  if (supported.includes('av1') && (options.allowAv1InHls ?? false)) mp4.push('av1');
  const ts: VideoCodec[] = ['h264'];
  if (hevc && caps.containers.includes('ts') && VIDEO_IN_CONTAINER.ts.includes('hevc')) {
    ts.push('hevc');
  }
  return { mp4, ts };
}

function videoCodecProfiles(
  caps: MediaCapabilities,
  options: DeviceProfileOptions,
): CodecProfile[] {
  const profiles: CodecProfile[] = [];
  const fallback = options.dolbyVisionFallback ?? true;
  const direct = directContainers(caps);
  const dvContainers = (
    options.dolbyVisionContainers ??
    caps.dolbyVision?.containers ??
    direct
  ).filter((c): c is DirectContainer => c !== 'hls');
  const dvProfiles = caps.dolbyVision?.profiles;
  const hls = hlsVideoCodecs(caps, options);
  const hlsContainer = options.hlsSegmentContainer ?? 'mp4';

  for (const support of caps.video) {
    const hdr = codecHdr(caps, support);
    const conditions: ProfileCondition[] = [];
    if (support.profiles.length > 0) {
      conditions.push(condition('VideoProfile', 'EqualsAny', support.profiles.join('|')));
    }
    conditions.push(
      condition('VideoBitDepth', 'LessThanEqual', String(support.maxBitDepth)),
      condition('Width', 'LessThanEqual', String(support.maxWidth)),
      condition('Height', 'LessThanEqual', String(support.maxHeight)),
    );
    const level =
      options.videoLevels?.[support.codec] ?? support.maxLevel ?? estimatedLevel(support);
    if (level !== undefined)
      conditions.push(condition('VideoLevel', 'LessThanEqual', String(level)));
    // A DV display whose pipeline cannot decode DV for this codec might still
    // switch into DV mode on the RPU; only fall back on non-DV displays (as
    // jellyfin-web does).
    const dvDisplayOnly =
      caps.hdr.includes('dolbyVision') && dvProfiles !== undefined && !hdr.includes('dolbyVision');
    const rangeOptions = { profiles: dvProfiles, fallback: fallback && !dvDisplayOnly };
    const ranges = getSupportedVideoRangeTypes(support.codec, hdr, rangeOptions);
    conditions.push(condition('VideoRangeType', 'EqualsAny', ranges.join('|')));
    profiles.push({ Type: 'Video', Codec: support.codec, Conditions: conditions });

    // Containers in which DV is not rendered as DV. All matching codec
    // profiles must pass, so this narrows the list above for those
    // containers only. A negative container list (as jellyfin-web uses) keeps
    // the restriction off the DV containers, including the HLS segment
    // container StreamBuilder checks for transcodes.
    const rendersDv =
      hdr.includes('dolbyVision') &&
      dvProfiles !== undefined &&
      ranges.some((r) => r.startsWith('DOVI'));
    const restricted = direct.filter((c) => !dvContainers.includes(c));
    let strategy = options.dolbyVisionMkvStrategy ?? 'remux';
    if (
      strategy === 'remux' &&
      !(hls[hlsContainer].includes(support.codec) && dvContainers.includes(hlsContainer))
    ) {
      // Without a DV-preserving remux target, removing DV would mean a full transcode.
      strategy = 'hdr10Fallback';
    }
    if (!rendersDv || restricted.length === 0 || strategy === 'directPlay') continue;
    const allowed =
      strategy === 'remux'
        ? ranges.filter((r) => !r.startsWith('DOVI'))
        : getSupportedVideoRangeTypes(
            support.codec,
            hdr.filter((h) => h !== 'dolbyVision'),
            { fallback: true },
          );
    profiles.push({
      Type: 'Video',
      Codec: support.codec,
      ...(dvContainers.length > 0
        ? { Container: `-${dvContainers.map((c) => CONTAINER_NAMES[c]).join(',')}` }
        : {}),
      Conditions: [condition('VideoRangeType', 'EqualsAny', allowed.join('|'))],
    });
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
    const codecLimit = caps.audioMaxChannels?.[codec];
    const limit = codecLimit === undefined ? maxChannels : Math.min(codecLimit, maxChannels);
    profiles.push({
      Type: 'VideoAudio',
      Codec: AUDIO_CODEC_NAMES[codec].join(','),
      Conditions: [condition('AudioChannels', 'LessThanEqual', String(limit))],
    });
  }
  if (!(options.canSwitchAudioTracks ?? caps.canSwitchAudioTracks ?? false)) {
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
  const defaultChannels = caps.audioPassthrough.includes('eac3')
    ? 8
    : caps.audioPassthrough.includes('ac3')
      ? 6
      : 2;
  const channels = options.transcodingMaxAudioChannels ?? defaultChannels;
  const hls = hlsVideoCodecs(caps, options);

  const fmp4 = hlsProfile('mp4', hls.mp4, transcodeAudioCodecs(caps, 'mp4'), channels);
  const ts = hlsProfile('ts', hls.ts, transcodeAudioCodecs(caps, 'ts'), channels);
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
 * Normalises `dolbyVision`: `'hls'` in `containers` is ignored (HLS is a
 * delivery protocol; the segment container decides), and an empty `profiles`
 * or `containers` list means "no Dolby Vision" (as if `dolbyVision` were absent).
 */
function normalizeDolbyVision(caps: MediaCapabilities): MediaCapabilities {
  const dv = caps.dolbyVision;
  if (!dv) return caps;
  const containers = dv.containers.filter((c) => c !== 'hls');
  const usable = dv.profiles.length > 0 && containers.length > 0;
  const result: { -readonly [K in keyof MediaCapabilities]: MediaCapabilities[K] } = { ...caps };
  if (usable) result.dolbyVision = { profiles: dv.profiles, containers };
  else delete result.dolbyVision;
  return result;
}

/**
 * Builds the Jellyfin `DeviceProfile` for a device's capabilities.
 *
 * - DirectPlay: every supported container × video codec, with only the audio
 *   codecs the device decodes or passes through.
 * - Transcoding: HLS fMP4 (default) and MPEG-TS; H.264 encode target, HEVC
 *   (both) / AV1 (fMP4) copyable; audio target AC3/EAC3 when passed through,
 *   else AAC; 7.1 EAC3 is copied with EAC3 passthrough.
 * - CodecProfiles: profile, bit depth, resolution, level and VideoRangeType
 *   (per-codec HDR, Dolby Vision by profile incl. base-layer fallbacks and the
 *   {@link DolbyVisionMkvStrategy} for non-DV containers); per-codec audio
 *   channel limits; secondary-audio restriction.
 * - Subtitles: text as external VTT, ASS/PGS/VobSub burned in.
 */
export function buildDeviceProfile(
  capabilities: MediaCapabilities,
  options: DeviceProfileOptions = {},
): DeviceProfile {
  const caps = normalizeDolbyVision(capabilities);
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
