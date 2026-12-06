// Input types of the device-profile builder. Structurally identical to the
// types of the same names in `@cleanfin/platform` (core must not import it);
// every field the platform reports must exist here as well.

export type ContainerFormat = 'mp4' | 'mkv' | 'webm' | 'ts' | 'hls';
export type VideoCodec = 'h264' | 'hevc' | 'vp9' | 'av1';
export type AudioCodec =
  'aac' | 'mp3' | 'opus' | 'vorbis' | 'flac' | 'alac' | 'pcm' | 'ac3' | 'eac3' | 'dts' | 'truehd';
export type HdrFormat = 'hdr10' | 'hlg' | 'dolbyVision';

/** Decoding limits for one video codec. */
export interface VideoCodecSupport {
  readonly codec: VideoCodec;
  /** Codec profiles as Jellyfin names them, e.g. `['main', 'main 10']` for HEVC. */
  readonly profiles: readonly string[];
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly maxBitDepth: 8 | 10 | 12;
  /**
   * Highest codec level, in Jellyfin's numbering: H.264 `level * 10` (5.1 → 51),
   * HEVC `level * 30` (5.1 → 153), AV1 `seq_level_idx` (5.1 → 13). Absent = unknown
   * (the builder then estimates one from the resolution).
   */
  readonly maxLevel?: number;
  /** Dynamic-range formats this codec can carry on this device. Absent = SDR only. */
  readonly hdr?: readonly HdrFormat[];
}

/**
 * Dolby Vision details; only present when `hdr` contains `'dolbyVision'`.
 * An empty `profiles` or `containers` list is treated as "no Dolby Vision";
 * `'hls'` in `containers` is ignored (the HLS segment container, `mp4`/`ts`,
 * decides).
 */
export interface DolbyVisionSupport {
  /**
   * Supported DV profiles, e.g. `[5, 8]` (HEVC) or `[10]` (AV1). Profile 7
   * (dual layer) is never listed.
   */
  readonly profiles: readonly number[];
  /** Containers in which DV is decoded as DV (others fall back to the base layer). */
  readonly containers: readonly ContainerFormat[];
}

/** What the device can play natively. */
export interface MediaCapabilities {
  /** Containers that can be direct-played. */
  readonly containers: readonly ContainerFormat[];
  readonly video: readonly VideoCodecSupport[];
  /** Audio codecs the device decodes itself. */
  readonly audio: readonly AudioCodec[];
  /** Audio codecs passed through as bitstream (e.g. AC3/EAC3 incl. Atmos via eARC). */
  readonly audioPassthrough: readonly AudioCodec[];
  /** Dynamic-range formats the display/pipeline handles. */
  readonly hdr: readonly HdrFormat[];
  /** Upper bound in bits/s for direct streaming, if known. */
  readonly maxStreamingBitrate?: number;
  /** Dolby Vision profile/container limits. Absent when DV is unsupported. */
  readonly dolbyVision?: DolbyVisionSupport;
  /** Per-codec channel limits for decoded audio, e.g. `{ flac: 2 }`. */
  readonly audioMaxChannels?: Readonly<Partial<Record<AudioCodec, number>>>;
  /**
   * Whether the player can switch between the audio tracks of a direct-played
   * file (HTML5 `video.audioTracks`). Absent = unknown, treated as `false`.
   */
  readonly canSwitchAudioTracks?: boolean;
}
