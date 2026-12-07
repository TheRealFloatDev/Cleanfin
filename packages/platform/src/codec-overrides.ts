/**
 * User overrides for single codecs ("force on" / "force off"), applied on top
 * of what an adapter detected. Meant for the app's advanced settings when the
 * detection is wrong for a particular TV, receiver or firmware.
 */
import { normalizeDolbyVision } from './capabilities';
import type {
  AudioCodec,
  MediaCapabilities,
  Platform,
  VideoCodec,
  VideoCodecSupport,
} from './types';

/** `true`: report the codec as playable; `false`: never report it; absent: as detected. */
export interface CodecOverrides {
  readonly video?: Readonly<Partial<Record<VideoCodec, boolean>>>;
  readonly audio?: Readonly<Partial<Record<AudioCodec, boolean>>>;
}

/**
 * What a forced-on video codec is assumed to support when the adapter did
 * not report it: 4K, 10 bit, the formats Jellyfin names for it. The user
 * asserts this; nothing is probed.
 */
const FORCED_VIDEO: Readonly<Record<VideoCodec, VideoCodecSupport>> = {
  h264: {
    codec: 'h264',
    profiles: ['high', 'main', 'constrained baseline', 'baseline'],
    maxWidth: 3840,
    maxHeight: 2160,
    maxBitDepth: 8,
  },
  hevc: {
    codec: 'hevc',
    profiles: ['main', 'main 10'],
    maxWidth: 3840,
    maxHeight: 2160,
    maxBitDepth: 10,
  },
  vp9: {
    codec: 'vp9',
    profiles: ['profile 0'],
    maxWidth: 3840,
    maxHeight: 2160,
    maxBitDepth: 8,
  },
  av1: { codec: 'av1', profiles: ['main'], maxWidth: 3840, maxHeight: 2160, maxBitDepth: 10 },
};

/** Dolby Vision profiles carried by each codec (5/8 HEVC, 9 AVC, 10 AV1). */
const DV_PROFILE_CODEC: Readonly<Record<number, VideoCodec>> = {
  4: 'hevc',
  5: 'hevc',
  8: 'hevc',
  9: 'h264',
  10: 'av1',
};

function isEmpty(overrides: CodecOverrides): boolean {
  return (
    Object.keys(overrides.video ?? {}).length === 0 &&
    Object.keys(overrides.audio ?? {}).length === 0
  );
}

/**
 * Applies codec overrides to detected capabilities. Forcing a codec off also
 * removes it from passthrough (audio) and drops the Dolby Vision profiles it
 * carries (video); forcing it on adds it with conservative limits (4K,
 * HDR10/HLG where the device reports them). The result keeps the Dolby
 * Vision invariants of {@link normalizeDolbyVision}.
 */
export function applyCodecOverrides(
  caps: MediaCapabilities,
  overrides: CodecOverrides,
): MediaCapabilities {
  if (isEmpty(overrides)) return caps;
  const videoOverrides = overrides.video ?? {};
  const audioOverrides = overrides.audio ?? {};

  let video = caps.video.filter((support) => videoOverrides[support.codec] !== false);
  const plainHdr = caps.hdr.filter((format) => format !== 'dolbyVision');
  for (const [codec, on] of Object.entries(videoOverrides) as [VideoCodec, boolean][]) {
    if (!on || video.some((support) => support.codec === codec)) continue;
    const forced = FORCED_VIDEO[codec];
    const hdr = forced.maxBitDepth >= 10 ? plainHdr : [];
    video = [...video, hdr.length ? { ...forced, hdr } : forced];
  }

  const audio = caps.audio.filter((codec) => audioOverrides[codec] !== false);
  for (const [codec, on] of Object.entries(audioOverrides) as [AudioCodec, boolean][]) {
    if (on && !audio.includes(codec)) audio.push(codec);
  }
  const audioPassthrough = caps.audioPassthrough.filter((codec) => audioOverrides[codec] !== false);

  const dolbyVision = caps.dolbyVision && {
    ...caps.dolbyVision,
    profiles: caps.dolbyVision.profiles.filter((profile) => {
      const codec = DV_PROFILE_CODEC[profile];
      return codec === undefined || video.some((support) => support.codec === codec);
    }),
  };

  return normalizeDolbyVision({
    ...caps,
    video,
    audio,
    audioPassthrough,
    ...(dolbyVision ? { dolbyVision } : {}),
  });
}

/**
 * The same platform, but `getMediaCapabilities()` applies `overrides`. Every
 * other member is the adapter's own (prototype delegation, so getters and
 * adapter-specific methods such as `getSystemInfo` keep working).
 */
export function withCodecOverrides<P extends Platform>(platform: P, overrides: CodecOverrides): P {
  if (isEmpty(overrides)) return platform;
  const wrapped = Object.create(platform) as P;
  // Not cached here: the adapter caches, and may refine its answer (late Luna data).
  wrapped.getMediaCapabilities = () =>
    platform.getMediaCapabilities().then((caps) => applyCodecOverrides(caps, overrides));
  return wrapped;
}
