import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../settings';
import { playerSettingsFrom } from './settings';

describe('playerSettingsFrom', () => {
  it('maps the defaults', () => {
    expect(playerSettingsFrom(DEFAULT_SETTINGS, 'de')).toEqual({
      tracks: {
        audioLanguage: undefined,
        subtitleLanguage: 'de',
        subtitleMode: 'forcedOnly',
        autoSelectBurnIn: false,
      },
      autoplayNextEpisode: true,
      stillWatchingAfterEpisodes: 3,
      maxStreamingBitrate: undefined,
      deviceProfile: { dolbyVisionMkvStrategy: 'remux' },
      rebufferTargetSeconds: 0,
    });
  });

  it('passes every playback setting on to the controller', () => {
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      audioLanguage: 'eng',
      subtitleLanguage: 'fra',
      subtitleMode: 'on',
      autoplayNextEpisode: false,
      stillWatching: 0,
      maxBitrate: 10_000_000,
      advanced: {
        ...DEFAULT_SETTINGS.advanced,
        dolbyVisionMkv: 'hdr10Fallback',
        autoSelectBurnIn: true,
        rebufferSeconds: 20,
      },
    };
    expect(playerSettingsFrom(settings, 'en')).toEqual({
      tracks: {
        audioLanguage: 'eng',
        subtitleLanguage: 'fra',
        subtitleMode: 'always',
        autoSelectBurnIn: true,
      },
      autoplayNextEpisode: false,
      stillWatchingAfterEpisodes: 0,
      maxStreamingBitrate: 10_000_000,
      deviceProfile: { dolbyVisionMkvStrategy: 'hdr10Fallback' },
      rebufferTargetSeconds: 20,
    });
    expect(playerSettingsFrom({ ...settings, subtitleMode: 'off' }, 'en').tracks.subtitleMode).toBe(
      'off',
    );
  });
});
