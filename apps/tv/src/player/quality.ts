import { DEFAULT_MAX_STREAMING_BITRATE, type MediaSource } from '@cleanfin/core';
import type { I18n } from '../i18n';
import { bitrateLabel } from './format';

/** Conventional resolution class of a stream (or of a bitrate step). */
export type ResolutionClass = '4K' | '1080p' | '720p' | '480p' | 'SD';

const RANK: Readonly<Record<ResolutionClass, number>> = {
  SD: 0,
  '480p': 1,
  '720p': 2,
  '1080p': 3,
  '4K': 4,
};

/**
 * Fixed steps of the player's quality tab, highest first. The resolution is
 * the usual class for that bitrate; Jellyfin picks the actual resolution.
 */
export const QUALITY_STEPS: readonly { bitrate: number; resolution: ResolutionClass }[] = [
  { bitrate: 80_000_000, resolution: '4K' },
  { bitrate: 60_000_000, resolution: '4K' },
  { bitrate: 40_000_000, resolution: '4K' },
  { bitrate: 20_000_000, resolution: '1080p' },
  { bitrate: 10_000_000, resolution: '1080p' },
  { bitrate: 8_000_000, resolution: '720p' },
  { bitrate: 4_000_000, resolution: '720p' },
  { bitrate: 3_000_000, resolution: '480p' },
  { bitrate: 1_500_000, resolution: '480p' },
];

/**
 * Limit for "Original" when the global setting is below the source bitrate:
 * the device profile's own maximum, i.e. no app-side limit.
 */
export const ORIGINAL_BITRATE = DEFAULT_MAX_STREAMING_BITRATE;

/** Resolution class from the frame size (width counts too: 1920×800 scope is 1080p). */
export function resolutionClass(
  width: number | undefined,
  height: number | undefined,
): ResolutionClass | undefined {
  const w = width ?? 0;
  const h = height ?? 0;
  if (!(w > 0) && !(h > 0)) return undefined;
  if (w >= 3200 || h >= 1800) return '4K';
  if (w >= 1600 || h >= 900) return '1080p';
  if (w >= 1100 || h >= 650) return '720p';
  if (w >= 700 || h >= 450) return '480p';
  return 'SD';
}

export interface QualitySource {
  /** Total bitrate of the media source (bit/s), if known. */
  readonly bitrate: number | undefined;
  readonly resolution: ResolutionClass | undefined;
}

export function qualitySource(
  source: Pick<MediaSource, 'bitrate' | 'streams'> | undefined,
): QualitySource {
  const video = source?.streams.find((s) => s.type === 'video');
  const bitrate = source?.bitrate;
  return {
    bitrate: bitrate !== undefined && bitrate > 0 ? bitrate : undefined,
    resolution: resolutionClass(video?.width, video?.height),
  };
}

export type QualityOption =
  /** No override: the global "Max. bitrate" setting applies. */
  | { readonly kind: 'auto'; readonly bitrate: undefined }
  /** Only when the global setting is below the source: lifts the limit for this playback. */
  | { readonly kind: 'original'; readonly bitrate: number }
  /** A fixed step (`resolution` undefined: an active override that is not one of the steps). */
  | {
      readonly kind: 'step';
      readonly bitrate: number;
      readonly resolution: ResolutionClass | undefined;
    };

/**
 * Entries of the quality tab: "Automatic", "Original" (only if a global
 * limit is set and below the source bitrate, or the source bitrate is
 * unknown), then the steps strictly below the
 * source bitrate and not above its resolution class. An active override
 * that is none of these (e.g. chosen for a previous episode) is kept in the
 * list so the check mark has a row.
 */
export function qualityOptions(
  source: QualitySource,
  globalLimit: number | null,
  override?: number,
): QualityOption[] {
  const options: QualityOption[] = [{ kind: 'auto', bitrate: undefined }];
  // An unknown source bitrate may be above the limit, too: offer to lift it.
  if (
    globalLimit !== null &&
    globalLimit < ORIGINAL_BITRATE &&
    (source.bitrate === undefined || globalLimit < source.bitrate)
  ) {
    options.push({ kind: 'original', bitrate: ORIGINAL_BITRATE });
  }
  const steps: QualityOption[] = [];
  for (const step of QUALITY_STEPS) {
    if (source.bitrate !== undefined && step.bitrate >= source.bitrate) continue;
    if (source.resolution !== undefined && RANK[step.resolution] > RANK[source.resolution]) {
      continue;
    }
    steps.push({ kind: 'step', bitrate: step.bitrate, resolution: step.resolution });
  }
  if (override !== undefined && !options.concat(steps).some((o) => o.bitrate === override)) {
    steps.push({ kind: 'step', bitrate: override, resolution: undefined });
    steps.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
  }
  return options.concat(steps);
}

/** Same entries (kind and bitrate): keeps the menu rows (and their focus) across restarts. */
export function sameQualityOptions(
  a: readonly QualityOption[],
  b: readonly QualityOption[],
): boolean {
  return (
    a.length === b.length && a.every((o, i) => o.kind === b[i]?.kind && o.bitrate === b[i].bitrate)
  );
}

type QualityI18n = Pick<I18n, 't' | 'has' | 'formatNumber'>;

const join = (parts: readonly (string | undefined)[]): string =>
  parts.filter((p): p is string => p !== undefined && p !== '').join(' · ');

/** Row label and detail of a quality entry. */
export function qualityOptionText(
  option: QualityOption,
  source: QualitySource,
  globalLimit: number | null,
  i18n: QualityI18n,
): { label: string; detail: string | undefined } {
  const sourceText = join([source.resolution, bitrateLabel(source.bitrate, i18n)]);
  switch (option.kind) {
    case 'auto': {
      const limited =
        globalLimit !== null && (source.bitrate === undefined || globalLimit < source.bitrate);
      return {
        label: i18n.t('player.quality.auto'),
        detail: limited
          ? i18n.t('player.quality.setting', { value: bitrateLabel(globalLimit, i18n) ?? '' })
          : join([i18n.t('player.quality.original'), sourceText]),
      };
    }
    case 'original':
      return { label: i18n.t('player.quality.original'), detail: sourceText || undefined };
    default:
      return {
        label: join([option.resolution, bitrateLabel(option.bitrate, i18n)]),
        detail: undefined,
      };
  }
}
