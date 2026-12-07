import type { PlayerSettings, SubtitleMode as CoreSubtitleMode } from '@cleanfin/core';
import type { Locale } from '../i18n';
import type { Settings, SubtitleMode } from '../settings';

const SUBTITLE_MODES: Readonly<Record<SubtitleMode, CoreSubtitleMode>> = {
  off: 'off',
  on: 'always',
  forcedOnly: 'forcedOnly',
};

/**
 * App settings → core `PlayerSettings` (read by the controller at each use).
 * A missing subtitle language means "the UI language".
 */
export function playerSettingsFrom(settings: Settings, locale: Locale): PlayerSettings {
  return {
    tracks: {
      audioLanguage: settings.audioLanguage ?? undefined,
      subtitleLanguage: settings.subtitleLanguage ?? locale,
      subtitleMode: SUBTITLE_MODES[settings.subtitleMode],
      autoSelectBurnIn: settings.advanced.autoSelectBurnIn,
    },
    autoplayNextEpisode: settings.autoplayNextEpisode,
    stillWatchingAfterEpisodes: settings.stillWatching,
    maxStreamingBitrate: settings.maxBitrate ?? undefined,
    deviceProfile: { dolbyVisionMkvStrategy: settings.advanced.dolbyVisionMkv },
    rebufferTargetSeconds: settings.advanced.rebufferSeconds,
  };
}
