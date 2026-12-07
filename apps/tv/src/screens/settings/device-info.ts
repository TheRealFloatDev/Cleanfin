/**
 * Readable summaries of what the device reports (Settings → Advanced →
 * Device & App). Pure functions; codec names are product names, not
 * translated.
 */
import type { AudioCodec, MediaCapabilities, VideoCodec } from '@cleanfin/platform';

const VIDEO_NAMES: Readonly<Record<VideoCodec, string>> = {
  h264: 'H.264',
  hevc: 'HEVC',
  vp9: 'VP9',
  av1: 'AV1',
};

const AUDIO_NAMES: Readonly<Record<AudioCodec, string>> = {
  aac: 'AAC',
  mp3: 'MP3',
  opus: 'Opus',
  vorbis: 'Vorbis',
  flac: 'FLAC',
  alac: 'ALAC',
  pcm: 'PCM',
  ac3: 'Dolby Digital',
  eac3: 'Dolby Digital Plus',
  dts: 'DTS',
  truehd: 'Dolby TrueHD',
};

const HDR_NAMES = { hdr10: 'HDR10', hlg: 'HLG', dolbyVision: 'Dolby Vision' } as const;

const SEPARATOR = ' · ';

export interface CapabilitySummary {
  /** `H.264 · HEVC · AV1 · 2160p` */
  readonly video: string;
  /** `HDR10 · HLG · Dolby Vision (5, 8)`, `''` = none */
  readonly hdr: string;
  readonly audio: string;
  readonly passthrough: string;
  readonly containers: string;
}

/** Joins the reported capabilities into short lines (empty string = nothing reported). */
export function summarizeCapabilities(caps: MediaCapabilities): CapabilitySummary {
  const maxHeight = caps.video.reduce((max, v) => Math.max(max, v.maxHeight), 0);
  const video = caps.video.map((v) => VIDEO_NAMES[v.codec]);
  if (video.length > 0 && maxHeight > 0) video.push(`${String(maxHeight)}p`);
  const hdr = caps.hdr.map((format) =>
    format === 'dolbyVision' && caps.dolbyVision
      ? `${HDR_NAMES.dolbyVision} (${caps.dolbyVision.profiles.join(', ')})`
      : HDR_NAMES[format],
  );
  return {
    video: video.join(SEPARATOR),
    hdr: hdr.join(SEPARATOR),
    audio: caps.audio.map((codec) => AUDIO_NAMES[codec]).join(SEPARATOR),
    passthrough: caps.audioPassthrough.map((codec) => AUDIO_NAMES[codec]).join(SEPARATOR),
    containers: caps.containers.map((c) => c.toUpperCase()).join(SEPARATOR),
  };
}
