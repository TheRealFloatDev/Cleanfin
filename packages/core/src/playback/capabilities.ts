// Input types of the device-profile builder. Structurally identical to the
// types of the same names in `@cleanfin/platform` (core must not import it).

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
}
