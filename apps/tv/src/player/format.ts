import {
  formatTrackLabel,
  type MediaItem,
  type MediaSegmentType,
  type TrackOption,
} from '@cleanfin/core';
import type { I18n, MessageKey } from '../i18n';

type T = Pick<I18n, 't' | 'has'>;

/** Title lines of the OSD: episodes show the series above "S2 · E4 – Title". */
export function itemTitles(
  item: Pick<MediaItem, 'kind' | 'name' | 'seriesName' | 'indexNumber' | 'parentIndexNumber'>,
  i18n: T,
): { title: string; eyebrow: string | undefined } {
  if (item.kind === 'Episode') {
    return { eyebrow: item.seriesName, title: episodeLabel(item, i18n) };
  }
  return { eyebrow: undefined, title: item.name };
}

/** `S2 · E4 – Title`, or just the title when numbers are missing. */
export function episodeLabel(
  item: Pick<MediaItem, 'name' | 'indexNumber' | 'parentIndexNumber'>,
  i18n: T,
): string {
  if (item.indexNumber === undefined || item.parentIndexNumber === undefined) return item.name;
  return i18n.t('player.episodeTitle', {
    season: item.parentIndexNumber,
    episode: item.indexNumber,
    title: item.name,
  });
}

/** Localised language name of an ISO 639-2/T code (fallback: the code in capitals). */
export function languageName(code: string, i18n: T): string {
  const lower = code.toLowerCase();
  // ISO 639-2 "undetermined" / "no linguistic content".
  if (lower === 'und' || lower === 'zxx' || lower === '') return i18n.t('player.unknownLanguage');
  const key = `player.languages.${lower}`;
  return i18n.has(key) ? i18n.t(key as MessageKey as 'player.languages.deu') : code.toUpperCase();
}

/** ISO 639-2 "undetermined" / "no linguistic content" / missing. */
function isUnknownLanguage(code: string | undefined): boolean {
  const lower = code?.toLowerCase() ?? '';
  return lower === '' || lower === 'und' || lower === 'zxx';
}

/**
 * Menu label of an audio/subtitle track in the UI language. A track without
 * a known language shows its title, else "Track N" (`position`: 1-based
 * number in the menu) instead of a row of identical "Unknown" entries.
 */
export function trackLabel(track: TrackOption, i18n: T, position?: number): string {
  const unknown = isUnknownLanguage(track.language);
  return formatTrackLabel(unknown ? { ...track, language: undefined } : track, {
    languageName: (code) => languageName(code, i18n),
    unknownLanguage:
      unknown && position !== undefined
        ? i18n.t('player.trackNumber', { number: position })
        : i18n.t('player.unknownLanguage'),
    forced: i18n.t('player.forced'),
    sdh: i18n.t('player.sdh'),
    transcode: i18n.t('player.transcode'),
    burnIn: i18n.t('player.burnedIn'),
  });
}

/** Text of the skip button for a segment type. */
export function skipLabelKey(type: MediaSegmentType): MessageKey {
  switch (type) {
    case 'Intro':
      return 'player.skipIntro';
    case 'Recap':
      return 'player.skipRecap';
    case 'Outro':
      return 'player.skipCredits';
    case 'Preview':
      return 'player.skipPreview';
    case 'Commercial':
      return 'player.skipCommercial';
    default:
      return 'player.skipSegment';
  }
}

/** Playback speeds of the panel. */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/** `1,5×` / `1.5×`, `Normal` for 1. */
export function rateLabel(rate: number, i18n: T & Pick<I18n, 'formatNumber'>): string {
  if (rate === 1) return i18n.t('player.speedNormal');
  return i18n.t('player.speedValue', { value: i18n.formatNumber(rate) });
}

/** `12.4 Mbit/s` / `640 kbit/s`. */
export function bitrateLabel(
  bitsPerSecond: number | undefined,
  i18n: T & Pick<I18n, 'formatNumber'>,
): string | undefined {
  if (bitsPerSecond === undefined || !(bitsPerSecond > 0)) return undefined;
  if (bitsPerSecond >= 1_000_000) {
    return i18n.t('player.stats.mbps', {
      value: i18n.formatNumber(bitsPerSecond / 1_000_000, { maximumFractionDigits: 1 }),
    });
  }
  return i18n.t('player.stats.kbps', { value: Math.round(bitsPerSecond / 1000) });
}
