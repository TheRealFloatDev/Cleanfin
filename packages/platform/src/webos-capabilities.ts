/**
 * Data-driven media capability table for LG webOS TVs, one entry per webOS
 * version, refined at runtime by `canPlayType`/`MediaSource.isTypeSupported`.
 *
 * Every claim carries its evidence so it is clear what is documented and what
 * still has to be checked on a real TV:
 *
 * - `lg-av-spec`      LG developer site, "AV Format on webOS TV x.y"
 *                     (webostv.developer.lge.com/develop/specifications/video-audio-50/-60)
 * - `lg-product-spec` LG product spec sheet of the OLED55A19LA (HDR10 Pro, HLG,
 *                     Dolby Vision IQ, Dolby Atmos, eARC). Model-specific!
 * - `jellyfin-web`    behaviour of jellyfin-web `src/scripts/browserDeviceProfile.js`
 *                     (used as domain reference only, no code taken)
 * - `assumption`      plausible but undocumented; verify on the device
 *
 * Claims with `probe` are only kept if at least one MIME type passes a runtime
 * probe. Claims without `probe` are kept regardless, because `canPlayType` is
 * known to under-report on webOS (e.g. HEVC, Opus – see jellyfin-web).
 * Claims with `toggle` are switched on/off by {@link WebosCapabilityOverrides}
 * (DTS off by default; the passthrough, DV profile 8 and audio-track switching
 * assumptions on).
 *
 * To add a TV generation: append an entry to `WEBOS_CAPABILITY_TABLE` (usually
 * `derive(previous, {...})`) and, if needed, a Chromium version mapping.
 */
import { normalizeDolbyVision } from './capabilities';
import { probeAny, type MediaProbe } from './probe';
import type {
  AudioCodec,
  ContainerFormat,
  HdrFormat,
  MediaCapabilities,
  VideoCodec,
  VideoCodecSupport,
} from './types';

export type Evidence = 'lg-av-spec' | 'lg-product-spec' | 'jellyfin-web' | 'assumption';

/**
 * Switches for claims that cannot be verified at runtime. A failed direct play
 * costs more than an audio transcode, so only well-founded assumptions are on
 * by default. Meant to be set from the app's advanced settings.
 */
export interface WebosCapabilityOverrides {
  /**
   * Report DTS decoding. Default `false`: `canPlayType` is not trusted for
   * DTS and 2020–2022 models ship without it. Enable only if the TV/firmware
   * is known to decode DTS.
   */
  readonly dts?: boolean;
  /**
   * Report AC3/EAC3 bitstream passthrough (Atmos as E-AC-3 JOC). Default
   * `true` (product spec sheet); disable if the audio chain cannot take it.
   */
  readonly passthrough?: boolean;
  /**
   * Report Dolby Vision profile 8 without a positive probe, like jellyfin-web.
   * Default `true`; disable if DV P8 files show wrong colours.
   */
  readonly dolbyVisionProfile8?: boolean;
  /**
   * Report audio-track switching of direct-played files
   * (`HTMLMediaElement.audioTracks`) from webOS 4, like jellyfin-web.
   * Default `true`; disable if switching the audio track has no effect, so
   * the server picks the track and remuxes instead.
   */
  readonly canSwitchAudioTracks?: boolean;
}

/** Defaults for {@link WebosCapabilityOverrides}. */
export const DEFAULT_WEBOS_CAPABILITY_OVERRIDES: Readonly<Required<WebosCapabilityOverrides>> = {
  dts: false,
  passthrough: true,
  dolbyVisionProfile8: true,
  canSwitchAudioTracks: true,
};

export interface Claim<T> {
  readonly value: T;
  readonly evidence: readonly Evidence[];
  /** Runtime probe MIME types; claim is dropped unless one of them passes. */
  readonly probe?: readonly string[];
  /** Override switch that must be on for this claim to be kept. */
  readonly toggle?: keyof WebosCapabilityOverrides;
  /** Why / what to verify. */
  readonly note?: string;
}

export interface AudioClaim extends Claim<AudioCodec> {
  /** Decoded channel limit, if any. */
  readonly maxChannels?: number;
}

export interface WebosCapabilityEntry {
  /** Marketing version: 4, 5, 6, 22, 23, 24, 25 … */
  readonly webosVersion: number;
  /** Chromium major of the web engine of this version (from the user agent). */
  readonly chromium: number;
  /** Model year of the first TVs shipping this version. */
  readonly year: number;
  readonly containers: readonly Claim<ContainerFormat>[];
  readonly video: readonly Claim<VideoCodecSupport>[];
  readonly audio: readonly AudioClaim[];
  readonly audioPassthrough: readonly Claim<AudioCodec>[];
  readonly hdr: readonly Claim<HdrFormat>[];
  readonly dolbyVisionProfiles: readonly Claim<number>[];
  readonly dolbyVisionContainers: readonly Claim<ContainerFormat>[];
  /** `MediaCapabilities.canSwitchAudioTracks`; `true` only if the claim is kept. */
  readonly canSwitchAudioTracks: Claim<boolean>;
}

// ---------------------------------------------------------------------------
// Building blocks

const H264: Claim<VideoCodecSupport> = {
  value: {
    codec: 'h264',
    profiles: ['high', 'main', 'constrained baseline', 'baseline'],
    maxWidth: 3840,
    maxHeight: 2160,
    maxBitDepth: 8,
    maxLevel: 51,
  },
  evidence: ['lg-av-spec', 'jellyfin-web'],
  note: 'LG: 4K@30p up to 50 Mbps (4K@60p only on some UHD models). Level 5.1 and no High 10 as in jellyfin-web.',
};

const HEVC: Claim<VideoCodecSupport> = {
  value: {
    codec: 'hevc',
    profiles: ['main', 'main 10'],
    maxWidth: 3840,
    maxHeight: 2160,
    maxBitDepth: 10,
    maxLevel: 153,
    hdr: ['hdr10', 'hlg', 'dolbyVision'],
  },
  evidence: ['lg-av-spec'],
  note: 'LG: HEVC 2160p@60p up to 60 Mbps, Main10 listed. Level 5.1 (153) derived from 4K60; higher-bitrate remuxes are not guaranteed by LG – verify.',
};

const VP9_PROFILE_0: Claim<VideoCodecSupport> = {
  value: {
    codec: 'vp9',
    profiles: ['profile 0'],
    maxWidth: 3840,
    maxHeight: 2160,
    maxBitDepth: 8,
  },
  evidence: ['lg-av-spec'],
  note: 'LG: VP9 2160p@60p up to 50 Mbps (MKV/WebM).',
};

const VP9_PROFILE_2: Claim<VideoCodecSupport> = {
  value: {
    codec: 'vp9',
    profiles: ['profile 2'],
    maxWidth: 3840,
    maxHeight: 2160,
    maxBitDepth: 10,
    hdr: ['hdr10', 'hlg'],
  },
  evidence: ['assumption'],
  probe: ['video/mp4; codecs="vp09.02.51.10"', 'video/webm; codecs="vp09.02.51.10"'],
  note: 'Profile 2 (10-bit HDR) is not named by LG; kept only if the vp09.02 runtime probe agrees. Verify.',
};

const AV1: Claim<VideoCodecSupport> = {
  value: {
    codec: 'av1',
    profiles: ['main'],
    maxWidth: 3840,
    maxHeight: 2160,
    maxBitDepth: 10,
    maxLevel: 13,
    hdr: ['hdr10', 'hlg'],
  },
  evidence: ['lg-av-spec', 'jellyfin-web'],
  probe: [
    'video/mp4; codecs="av01.0.13M.10"',
    'video/mp4; codecs="av01.0.12M.10"',
    'video/mp4; codecs="av01.0.08M.08"',
  ],
  note: 'LG lists AV1 2160p@60p from webOS 5; jellyfin-web enables it from webOS 5. Kept only if the runtime probe agrees.',
};

const CONTAINERS: readonly Claim<ContainerFormat>[] = [
  { value: 'mp4', evidence: ['lg-av-spec'] },
  { value: 'mkv', evidence: ['lg-av-spec', 'jellyfin-web'] },
  { value: 'ts', evidence: ['lg-av-spec', 'jellyfin-web'] },
  {
    value: 'hls',
    evidence: ['lg-av-spec'],
    note: 'LG "Streaming Protocol and DRM": HLS supported. fMP4 HLS from webOS 3.5 per jellyfin-web.',
  },
  {
    value: 'webm',
    evidence: ['assumption'],
    probe: ['video/webm; codecs="vp9"', 'video/webm; codecs="vp09.00.51.08"'],
    note: 'Not listed by LG (VP9 only in MKV); kept only if the probe passes.',
  },
];

const AUDIO_BASE: readonly AudioClaim[] = [
  { value: 'aac', evidence: ['lg-av-spec'], note: 'AAC Main profile is not supported (LG).' },
  { value: 'mp3', evidence: ['lg-av-spec'] },
  { value: 'ac3', evidence: ['lg-av-spec', 'jellyfin-web'], note: 'Dolby Digital.' },
  { value: 'eac3', evidence: ['lg-av-spec', 'jellyfin-web'], note: 'Dolby Digital Plus.' },
  {
    value: 'opus',
    evidence: ['jellyfin-web'],
    note: 'Not listed by LG; jellyfin-web enables Opus from webOS 3.5 because canPlayType is unreliable.',
  },
  {
    value: 'vorbis',
    evidence: ['assumption'],
    probe: ['audio/webm; codecs="vorbis"', 'audio/ogg; codecs="vorbis"'],
    note: 'LG lists Vorbis only for standalone OGG files.',
  },
  {
    value: 'flac',
    evidence: ['lg-av-spec', 'jellyfin-web'],
    maxChannels: 2,
    note: 'LG: FLAC up to 96 kHz, 2 channels; jellyfin-web limits FLAC to 2 channels.',
  },
  {
    value: 'pcm',
    evidence: ['lg-av-spec', 'jellyfin-web'],
    note: 'PCM in MKV/TS (LG), s16le/s24le.',
  },
];

/**
 * DTS is never reported unless the user enables it (`overrides.dts`), on any
 * version. Not probed: a positive `canPlayType` is not trusted, and a failed
 * direct play costs more than an audio transcode.
 */
const DTS: AudioClaim = {
  value: 'dts',
  evidence: ['lg-av-spec', 'jellyfin-web'],
  toggle: 'dts',
  note: 'LG 6.0 AV page lists DTS in MKV, but 2020–2022 models shipped without DTS (jellyfin-web disables it for webOS 5–22, trusts canPlayType otherwise). Opt-in only.',
};

const AUDIO: readonly AudioClaim[] = [...AUDIO_BASE, DTS];

const PASSTHROUGH: readonly Claim<AudioCodec>[] = [
  {
    value: 'ac3',
    evidence: ['lg-product-spec', 'assumption'],
    toggle: 'passthrough',
    note: 'Bitstream to AVR/soundbar via (e)ARC when the TV audio output is set to Passthrough/Auto.',
  },
  {
    value: 'eac3',
    evidence: ['lg-product-spec', 'assumption'],
    toggle: 'passthrough',
    note: 'Dolby Atmos is carried as E-AC-3 JOC; requires eARC (HDMI 3 on the A1) and Passthrough/Auto.',
  },
];

const HDR: readonly Claim<HdrFormat>[] = [
  { value: 'hdr10', evidence: ['lg-product-spec', 'jellyfin-web'] },
  { value: 'hlg', evidence: ['lg-product-spec', 'jellyfin-web'] },
  {
    value: 'dolbyVision',
    evidence: ['lg-product-spec'],
    note: 'A1 spec sheet: Dolby Vision IQ. Not every webOS model has DV; dropped if no DV profile survives.',
  },
];

const DV_PROFILES: readonly Claim<number>[] = [
  {
    value: 5,
    evidence: ['jellyfin-web'],
    probe: ['video/mp4; codecs="dvh1.05.06"', 'video/mp4; codecs="dvhe.05.06"'],
    note: 'Profile 5 (IPTPQc2, no HDR10 fallback). Detected via canPlayType like jellyfin-web.',
  },
  {
    value: 8,
    evidence: ['jellyfin-web', 'assumption'],
    toggle: 'dolbyVisionProfile8',
    note: 'jellyfin-web assumes profile 8 on webOS ≥ 4 even if canPlayType says no. Verify 8.1 (HDR10 base) and 8.4 (HLG base) separately.',
  },
];

const DV_CONTAINERS_MP4_TS: readonly Claim<ContainerFormat>[] = [
  { value: 'mp4', evidence: ['jellyfin-web'] },
  { value: 'ts', evidence: ['jellyfin-web'] },
];

/**
 * Audio-track switching via `HTMLMediaElement.audioTracks`. Desktop Chromium
 * keeps the API behind a flag; jellyfin-web relies on it being exposed by the
 * webOS web engine. Not documented by LG.
 */
const AUDIO_TRACK_SWITCHING: Claim<boolean> = {
  value: true,
  evidence: ['jellyfin-web', 'assumption'],
  toggle: 'canSwitchAudioTracks',
  note: 'jellyfin-web assumes working HTMLMediaElement.audioTracks on webOS ≥ 4 and switches audio tracks of direct-played files in the player. Not in LG docs – verify with a multi-audio MKV/MP4.',
};

// ---------------------------------------------------------------------------
// Table

function derive(
  base: WebosCapabilityEntry,
  patch: Partial<WebosCapabilityEntry> &
    Pick<WebosCapabilityEntry, 'webosVersion' | 'chromium' | 'year'>,
): WebosCapabilityEntry {
  return { ...base, ...patch };
}

const WEBOS_4: WebosCapabilityEntry = {
  webosVersion: 4,
  chromium: 53,
  year: 2018,
  containers: CONTAINERS,
  video: [H264, HEVC, VP9_PROFILE_0, VP9_PROFILE_2], // no AV1 before webOS 5
  audio: AUDIO,
  audioPassthrough: PASSTHROUGH,
  hdr: HDR,
  dolbyVisionProfiles: DV_PROFILES,
  dolbyVisionContainers: DV_CONTAINERS_MP4_TS,
  canSwitchAudioTracks: AUDIO_TRACK_SWITCHING,
};

/** webOS 5 (2020): AV1 added. (DTS removed from 2020 models; DTS is opt-in everywhere anyway.) */
const WEBOS_5 = derive(WEBOS_4, {
  webosVersion: 5,
  chromium: 68,
  year: 2020,
  video: [H264, HEVC, VP9_PROFILE_0, VP9_PROFILE_2, AV1],
});

/**
 * webOS 6 (2021, e.g. OLED55A19LA). Same decoder matrix as webOS 5 per LG.
 * Note: LG's AV-format page lists DTS for MKV, but 2020–2021 TVs shipped
 * without DTS decoding; jellyfin-web disables it. DTS is opt-in (`overrides.dts`).
 */
const WEBOS_6 = derive(WEBOS_5, { webosVersion: 6, chromium: 79, year: 2021 });

/** webOS 22 (2022): no documented change relevant here; DTS still off per jellyfin-web. */
const WEBOS_22 = derive(WEBOS_6, { webosVersion: 22, chromium: 87, year: 2022 });

/**
 * webOS 23 (2023): DTS returned on some models (jellyfin-web relies on
 * canPlayType from 23); still opt-in here (`overrides.dts`).
 */
const WEBOS_23 = derive(WEBOS_22, { webosVersion: 23, chromium: 94, year: 2023 });

/** webOS 24 (2024): assumed equal to 23. Chromium 108 mapping is an assumption. */
const WEBOS_24 = derive(WEBOS_23, { webosVersion: 24, chromium: 108, year: 2024 });

/** webOS 25 (2025): DV also from MKV (jellyfin-web). Chromium 120 mapping is an assumption. */
const WEBOS_25 = derive(WEBOS_24, {
  webosVersion: 25,
  chromium: 120,
  year: 2025,
  dolbyVisionContainers: [...DV_CONTAINERS_MP4_TS, { value: 'mkv', evidence: ['jellyfin-web'] }],
});

/** Sorted ascending by `webosVersion` (and `chromium`). */
export const WEBOS_CAPABILITY_TABLE: readonly WebosCapabilityEntry[] = [
  WEBOS_4,
  WEBOS_5,
  WEBOS_6,
  WEBOS_22,
  WEBOS_23,
  WEBOS_24,
  WEBOS_25,
];

// ---------------------------------------------------------------------------
// Version detection

/** webOS version from the Chromium major in the user agent (68 → 5, 79 → 6, 87 → 22 …). */
export function webosVersionFromChromium(chromium: number): number {
  let version = WEBOS_CAPABILITY_TABLE[0]?.webosVersion ?? 4;
  for (const entry of WEBOS_CAPABILITY_TABLE) {
    if (chromium >= entry.chromium) version = entry.webosVersion;
  }
  return version;
}

/**
 * webOS marketing version from the platform's internal major version
 * (`webOSSystem.deviceInfo.platformVersionMajor`): 1–6 are identical,
 * 7 = webOS 22, 8 = 23, 9 = 24, 10 = 25 (pattern assumed to continue).
 */
export function webosVersionFromPlatformMajor(major: number): number {
  return major <= 6 ? major : major + 15;
}

/** Upper bound for a plausible marketing version (guards against garbage values). */
const MAX_PLAUSIBLE_WEBOS_VERSION = 40;

export interface WebosVersionHints {
  /** Chromium major from the user agent. */
  readonly chromium: number | null;
  /** Major of Luna `getSystemInfo.sdkVersion` (e.g. `6` from `6.4.0`, `7` on webOS 22). */
  readonly sdkMajor: number | null;
  /** `webOSSystem.deviceInfo.platformVersionMajor` (firmware major on some TVs!). */
  readonly platformMajor: number | null;
}

export interface WebosVersionDetection {
  readonly webosVersion: number;
  readonly source: 'userAgent' | 'sdkVersion' | 'deviceInfo' | 'fallback';
}

/**
 * Detects the webOS marketing version from the available hints.
 *
 * Priority:
 * 1. Chromium major from the user agent (one Chromium per webOS release, see
 *    the table). Only for a Chromium newer than the newest table entry the
 *    table result is merely a lower bound: then the Luna `sdkVersion` wins if
 *    it maps to a newer version (it names the real release, while the table
 *    can only say "at least the newest known"). The capability entry is the
 *    same either way (newest entry ≤ version), only the displayed version differs.
 * 2. Luna `sdkVersion` major (same internal numbering as `platformVersionMajor`).
 * 3. `platformVersionMajor` from `webOSSystem.deviceInfo` – last resort and
 *    only if plausible (≥ the oldest table entry): on real TVs this field can
 *    carry the firmware major (LG A1 on webOS 6 reports 3 for firmware 03.xx),
 *    which would pick a too old capability profile.
 * 4. {@link fallback} (the project baseline).
 */
export function detectWebosVersion(
  hints: WebosVersionHints,
  fallback: number,
): WebosVersionDetection {
  const oldest = WEBOS_CAPABILITY_TABLE[0]?.webosVersion ?? 4;
  const newest = WEBOS_CAPABILITY_TABLE[WEBOS_CAPABILITY_TABLE.length - 1];
  const plausible = (version: number): boolean =>
    version >= oldest && version <= MAX_PLAUSIBLE_WEBOS_VERSION;
  const sdkVersion = hints.sdkMajor === null ? null : webosVersionFromPlatformMajor(hints.sdkMajor);

  if (hints.chromium !== null) {
    const fromChromium = webosVersionFromChromium(hints.chromium);
    const beyondTable = newest !== undefined && hints.chromium > newest.chromium;
    if (beyondTable && sdkVersion !== null && plausible(sdkVersion) && sdkVersion > fromChromium) {
      return { webosVersion: sdkVersion, source: 'sdkVersion' };
    }
    return { webosVersion: fromChromium, source: 'userAgent' };
  }
  if (sdkVersion !== null && plausible(sdkVersion)) {
    return { webosVersion: sdkVersion, source: 'sdkVersion' };
  }
  if (hints.platformMajor !== null) {
    const fromPlatform = webosVersionFromPlatformMajor(hints.platformMajor);
    if (plausible(fromPlatform)) return { webosVersion: fromPlatform, source: 'deviceInfo' };
  }
  return { webosVersion: fallback, source: 'fallback' };
}

/** Table entry for a webOS version: the newest entry not newer than it, else the oldest. */
export function capabilityEntryFor(webosVersion: number): WebosCapabilityEntry {
  const [oldest] = WEBOS_CAPABILITY_TABLE;
  if (!oldest) throw new Error('WEBOS_CAPABILITY_TABLE is empty');
  let match = oldest;
  for (const entry of WEBOS_CAPABILITY_TABLE) {
    if (webosVersion >= entry.webosVersion) match = entry;
  }
  return match;
}

// ---------------------------------------------------------------------------
// Resolution

export interface ResolveOptions {
  readonly probe: MediaProbe;
  /**
   * Result of Luna `getSystemInfo` key `UHD`. `false` caps video to 1080p and
   * drops HDR (FHD webOS models). `null`/absent = unknown, keep the table.
   */
  readonly uhd?: boolean | null;
  /** Switches for unverifiable claims; missing fields use the defaults. */
  readonly overrides?: WebosCapabilityOverrides;
}

/** Missing override fields filled with {@link DEFAULT_WEBOS_CAPABILITY_OVERRIDES}. */
export function resolveOverrides(
  overrides: WebosCapabilityOverrides = {},
): Required<WebosCapabilityOverrides> {
  return {
    dts: overrides.dts ?? DEFAULT_WEBOS_CAPABILITY_OVERRIDES.dts,
    passthrough: overrides.passthrough ?? DEFAULT_WEBOS_CAPABILITY_OVERRIDES.passthrough,
    dolbyVisionProfile8:
      overrides.dolbyVisionProfile8 ?? DEFAULT_WEBOS_CAPABILITY_OVERRIDES.dolbyVisionProfile8,
    canSwitchAudioTracks:
      overrides.canSwitchAudioTracks ?? DEFAULT_WEBOS_CAPABILITY_OVERRIDES.canSwitchAudioTracks,
  };
}

function unique<T>(values: readonly T[]): T[] {
  return Array.from(new Set(values));
}

function mergeVideo(claims: readonly VideoCodecSupport[]): VideoCodecSupport[] {
  const byCodec = new Map<VideoCodec, VideoCodecSupport>();
  for (const next of claims) {
    const prev = byCodec.get(next.codec);
    if (!prev) {
      byCodec.set(next.codec, next);
      continue;
    }
    const maxLevel =
      prev.maxLevel === undefined || next.maxLevel === undefined
        ? (prev.maxLevel ?? next.maxLevel)
        : Math.max(prev.maxLevel, next.maxLevel);
    const hdr = unique([...(prev.hdr ?? []), ...(next.hdr ?? [])]);
    byCodec.set(next.codec, {
      codec: next.codec,
      profiles: unique([...prev.profiles, ...next.profiles]),
      maxWidth: Math.max(prev.maxWidth, next.maxWidth),
      maxHeight: Math.max(prev.maxHeight, next.maxHeight),
      maxBitDepth: Math.max(prev.maxBitDepth, next.maxBitDepth) as 8 | 10 | 12,
      ...(maxLevel === undefined ? {} : { maxLevel }),
      ...(hdr.length ? { hdr } : {}),
    });
  }
  return Array.from(byCodec.values());
}

/** FHD caps: H.264 4.2 and HEVC 4.1 cover 1080p60. */
const FHD_LEVEL: Partial<Record<VideoCodec, number>> = { h264: 42, hevc: 123, av1: 9 };

function withoutHdr(codec: VideoCodecSupport, allowed: readonly HdrFormat[]): VideoCodecSupport {
  const { hdr, ...rest } = codec;
  const filtered = (hdr ?? []).filter((format) => allowed.includes(format));
  return filtered.length ? { ...rest, hdr: filtered } : rest;
}

/**
 * Turns a table entry into `MediaCapabilities`, applying runtime probes and
 * overrides. The result satisfies the Dolby Vision invariants of
 * {@link normalizeDolbyVision}.
 */
export function resolveWebosCapabilities(
  entry: WebosCapabilityEntry,
  options: ResolveOptions,
): MediaCapabilities {
  const { probe } = options;
  const switches = resolveOverrides(options.overrides);
  const keep = <T extends Claim<unknown>>(claims: readonly T[]): T[] =>
    claims.filter(
      (claim) =>
        (claim.toggle === undefined || switches[claim.toggle]) &&
        (!claim.probe || probeAny(probe, claim.probe)),
    );
  const fhdOnly = options.uhd === false;

  let video = mergeVideo(keep(entry.video).map((claim) => claim.value));
  let hdr = fhdOnly ? [] : unique(keep(entry.hdr).map((claim) => claim.value));
  const dvProfiles = keep(entry.dolbyVisionProfiles).map((claim) => claim.value);
  if (!dvProfiles.length) hdr = hdr.filter((format) => format !== 'dolbyVision');

  video = video.map((codec) => {
    const capped: VideoCodecSupport = fhdOnly
      ? {
          ...codec,
          maxWidth: Math.min(codec.maxWidth, 1920),
          maxHeight: Math.min(codec.maxHeight, 1080),
          ...(codec.maxLevel !== undefined && FHD_LEVEL[codec.codec] !== undefined
            ? { maxLevel: Math.min(codec.maxLevel, FHD_LEVEL[codec.codec] ?? codec.maxLevel) }
            : {}),
        }
      : codec;
    return withoutHdr(capped, hdr);
  });

  const audioClaims = keep(entry.audio);
  const audioMaxChannels: Partial<Record<AudioCodec, number>> = {};
  for (const claim of audioClaims) {
    if (claim.maxChannels !== undefined) audioMaxChannels[claim.value] = claim.maxChannels;
  }

  const result: MediaCapabilities = {
    containers: unique(keep(entry.containers).map((claim) => claim.value)),
    video,
    audio: unique(audioClaims.map((claim) => claim.value)),
    audioPassthrough: unique(keep(entry.audioPassthrough).map((claim) => claim.value)),
    hdr,
    audioMaxChannels,
    canSwitchAudioTracks: keep([entry.canSwitchAudioTracks]).some((claim) => claim.value),
    ...(hdr.includes('dolbyVision')
      ? {
          dolbyVision: {
            profiles: unique(dvProfiles).sort((a, b) => a - b),
            containers: unique(keep(entry.dolbyVisionContainers).map((c) => c.value)),
          },
        }
      : {}),
  };
  return normalizeDolbyVision(result);
}
