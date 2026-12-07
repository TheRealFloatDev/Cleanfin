import {
  describeAudioTrack,
  sensibleTrackTitle,
  type MediaItem,
  type MediaSource,
  type MediaStream,
} from '@cleanfin/core';

/**
 * Pure, UI-free helpers about items (progress, labels, quality badges). No
 * i18n inside: callers pass the formatted strings they need.
 */

/**
 * Playback progress 0…1 of a partially watched item; `undefined` if not
 * started or done. A watched item that is being watched again (Jellyfin keeps
 * `Played` and stores a new position) counts as started: the player resumes it.
 */
export function itemProgress(item: MediaItem): number | undefined {
  const data = item.userData;
  if (!data || (data.played && !(data.positionSeconds > 0))) return undefined;
  if (data.playedPercentage !== undefined && data.playedPercentage > 0) {
    return Math.min(1, data.playedPercentage / 100);
  }
  const duration = item.durationSeconds;
  if (duration && data.positionSeconds > 0) return Math.min(1, data.positionSeconds / duration);
  return undefined;
}

/** Resume position in seconds (0 = start from the beginning), also for a watched item seen again. */
export function resumePosition(item: MediaItem): number {
  const data = item.userData;
  if (!data) return 0;
  return data.positionSeconds > 0 ? data.positionSeconds : 0;
}

/** Seconds left of a started item; `undefined` without progress or runtime. */
export function remainingSeconds(item: MediaItem): number | undefined {
  const position = resumePosition(item);
  if (position <= 0 || !item.durationSeconds) return undefined;
  return Math.max(0, item.durationSeconds - position);
}

export function isFavorite(item: MediaItem): boolean {
  return item.userData?.isFavorite ?? false;
}

export function isPlayed(item: MediaItem): boolean {
  return item.userData?.played ?? false;
}

/** Episodes and movies (and anything else that is a single video) start the player directly. */
export function isEpisode(item: MediaItem): boolean {
  return item.kind === 'Episode';
}

export function isSeries(item: MediaItem): boolean {
  return item.kind === 'Series';
}

/** Season and episode number of an episode, if known. */
export function episodeNumbers(item: MediaItem): { season: number; episode: number } | undefined {
  if (item.kind !== 'Episode') return undefined;
  if (item.parentIndexNumber === undefined || item.indexNumber === undefined) return undefined;
  return { season: item.parentIndexNumber, episode: item.indexNumber };
}

// ---- Quality badges -----------------------------------------------------------

export type QualityBadge =
  '4K' | 'HD' | 'Dolby Vision' | 'HDR10+' | 'HDR' | 'HLG' | 'Atmos' | 'DTS:X';

function videoStream(source: MediaSource): MediaStream | undefined {
  return source.streams.find((s) => s.type === 'video');
}

/**
 * Badges from the first media source's streams: resolution (4K only – HD is
 * the norm and not worth a badge), dynamic range and spatial audio. Empty if
 * the item carries no stream info (list responses usually do not).
 */
export function qualityBadges(item: MediaItem): QualityBadge[] {
  const source = item.mediaSources[0];
  if (!source) return [];
  const badges: QualityBadge[] = [];
  const video = videoStream(source);
  if (video) {
    const width = video.width ?? 0;
    const height = video.height ?? 0;
    if (width >= 3200 || height >= 2000) badges.push('4K');
    const range = video.videoRangeType ?? '';
    if (range.startsWith('DOVI')) badges.push('Dolby Vision');
    else if (range === 'HDR10Plus') badges.push('HDR10+');
    else if (range === 'HLG') badges.push('HLG');
    else if (range === 'HDR10' || video.videoRange === 'HDR') badges.push('HDR');
  }
  const audio = source.streams.filter((s) => s.type === 'audio');
  if (audio.some((s) => s.spatialFormat === 'DolbyAtmos')) badges.push('Atmos');
  else if (audio.some((s) => s.spatialFormat === 'DTSX')) badges.push('DTS:X');
  return badges;
}

// ---- File info ------------------------------------------------------------------

export interface FileInfo {
  /** `3840 × 2160` */
  resolution?: string;
  /** `HEVC Main 10 · Dolby Vision` */
  video?: string;
  /** One line per audio track. */
  audio: string[];
  /** One line per subtitle track. */
  subtitles: string[];
  container?: string;
}

function upper(value: string | undefined): string | undefined {
  return value ? value.toUpperCase() : undefined;
}

const RANGE_LABEL: Record<string, string> = {
  SDR: 'SDR',
  HDR10: 'HDR10',
  HDR10Plus: 'HDR10+',
  HLG: 'HLG',
  DOVI: 'Dolby Vision',
  DOVIWithHDR10: 'Dolby Vision · HDR10',
  DOVIWithHLG: 'Dolby Vision · HLG',
  DOVIWithSDR: 'Dolby Vision · SDR',
  DOVIWithHDR10Plus: 'Dolby Vision · HDR10+',
  DOVIWithEL: 'Dolby Vision',
  DOVIWithELHDR10Plus: 'Dolby Vision · HDR10+',
  DOVIInvalid: 'HDR10',
};

/**
 * One audio line, built like the video line: `Language · Title · Codec ·
 * Channels · Atmos`. The server's `DisplayTitle` ("AAC - Stereo - Standard")
 * is not used; the stream's own title only when {@link sensibleTrackTitle}
 * keeps it. `languageName`: localised name of a normalised code (`undefined`
 * for undetermined).
 */
export function audioLine(
  stream: MediaStream,
  languageName: (code: string) => string | undefined = (code) => code.toUpperCase(),
): string {
  const track = describeAudioTrack(stream);
  const code = track.language?.toLowerCase();
  const language =
    code && code !== 'und' && code !== 'zxx' ? languageName(track.language ?? code) : undefined;
  const title = sensibleTrackTitle(track.title, [
    language,
    track.language,
    track.codec,
    track.channels,
  ]);
  return [
    language,
    title,
    track.codec,
    track.channels,
    track.atmos ? 'Atmos' : undefined,
    track.dtsX ? 'DTS:X' : undefined,
  ]
    .filter((p): p is string => typeof p === 'string' && p.length > 0)
    .join(' · ');
}

/** Technical summary of the first media source, for the detail page's file info. */
export function fileInfo(
  item: MediaItem,
  languageName?: (code: string) => string | undefined,
): FileInfo | undefined {
  const source = item.mediaSources[0];
  if (!source) return undefined;
  const video = videoStream(source);
  const range = video?.videoRangeType ? RANGE_LABEL[video.videoRangeType] : undefined;
  const videoParts = [upper(video?.codec), video?.profile, range].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  );
  return {
    resolution:
      video?.width && video.height ? `${String(video.width)} × ${String(video.height)}` : undefined,
    video: videoParts.length > 0 ? videoParts.join(' · ') : undefined,
    audio: source.streams
      .filter((s) => s.type === 'audio')
      .map((s) => audioLine(s, languageName))
      .filter((s) => s.length > 0),
    subtitles: source.streams
      .filter((s) => s.type === 'subtitle')
      .map((s) => s.displayTitle ?? s.language ?? upper(s.codec) ?? '')
      .filter((s) => s.length > 0),
    container: source.container?.split(',')[0]?.toUpperCase(),
  };
}
