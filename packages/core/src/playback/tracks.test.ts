import { describe, expect, it } from 'vitest';
import type { MediaSource, MediaStream } from '../library/types';
import { defined } from '../testing/player-fakes';
import { normalizeLanguage, sameLanguage } from './languages';
import {
  channelLabel,
  describeAudioTrack,
  describeSubtitleTrack,
  formatTrackLabel,
  listAudioTracks,
  listSubtitleTracks,
  selectAudioStream,
  selectDefaultTracks,
  selectSubtitleStream,
  sensibleTrackTitle,
  type TrackPreferences,
} from './tracks';

function stream(partial: Partial<MediaStream> & Pick<MediaStream, 'index' | 'type'>): MediaStream {
  return { isDefault: false, isForced: false, isExternal: false, ...partial };
}

const audio = (index: number, language: string | undefined, extra: Partial<MediaStream> = {}) =>
  stream({ index, type: 'audio', language, codec: 'ac3', channels: 6, ...extra });
const sub = (index: number, language: string | undefined, extra: Partial<MediaStream> = {}) =>
  stream({ index, type: 'subtitle', language, codec: 'subrip', isTextSubtitle: true, ...extra });

function source(streams: MediaStream[], extra: Partial<MediaSource> = {}): MediaSource {
  return {
    id: 'src',
    isRemote: false,
    supportsDirectPlay: true,
    supportsDirectStream: true,
    supportsTranscoding: true,
    streams,
    ...extra,
  };
}

const MOVIE = source(
  [
    stream({ index: 0, type: 'video', codec: 'hevc' }),
    audio(1, 'eng', { isDefault: true, codec: 'truehd', channels: 8, profile: 'TrueHD + Atmos' }),
    audio(2, 'ger', { codec: 'eac3' }),
    audio(3, 'eng', { title: 'Director Commentary', codec: 'aac', channels: 2 }),
    sub(4, 'eng'),
    sub(5, 'eng', { title: 'English SDH', isHearingImpaired: true }),
    sub(6, 'ger', { isForced: true }),
    sub(7, 'ger'),
    sub(8, 'eng', { isForced: true, codec: 'pgssub', isTextSubtitle: false }),
  ],
  { defaultAudioStreamIndex: 1 },
);

const prefs = (p: Partial<TrackPreferences>): TrackPreferences => ({
  subtitleMode: 'foreignAudio',
  ...p,
});

describe('languages', () => {
  it('normalises ISO 639-1/2B/2T and BCP 47 codes', () => {
    expect(normalizeLanguage('de')).toBe('deu');
    expect(normalizeLanguage('de-AT')).toBe('deu');
    expect(normalizeLanguage('ger')).toBe('deu');
    expect(normalizeLanguage('DEU')).toBe('deu');
    expect(normalizeLanguage('und')).toBeUndefined();
    expect(normalizeLanguage('')).toBeUndefined();
    expect(normalizeLanguage('xyz')).toBe('xyz');
    expect(sameLanguage('fre', 'fr')).toBe(true);
    expect(sameLanguage('und', 'und')).toBe(false);
  });
});

describe('audio selection', () => {
  it('prefers the preferred language, avoiding commentary', () => {
    expect(selectAudioStream(MOVIE, { audioLanguage: 'de' })?.index).toBe(2);
    expect(selectAudioStream(MOVIE, { audioLanguage: 'en' })?.index).toBe(1);
    const commentaryFirst = source([audio(3, 'eng', { title: 'Commentary' }), audio(4, 'eng')]);
    expect(selectAudioStream(commentaryFirst, { audioLanguage: 'en' })?.index).toBe(4);
  });

  it('falls back to the server default, the default flag, then the first track', () => {
    expect(selectAudioStream(MOVIE, { audioLanguage: 'fr' })?.index).toBe(1);
    expect(selectAudioStream(MOVIE, {})?.index).toBe(1);
    const flagged = source([audio(1, 'eng'), audio(2, 'ger', { isDefault: true })]);
    expect(selectAudioStream(flagged, {})?.index).toBe(2);
    expect(selectAudioStream(source([audio(5, undefined)]), {})?.index).toBe(5);
    expect(selectAudioStream(source([]), {})).toBeUndefined();
  });
});

describe('subtitle selection', () => {
  const eng = MOVIE.streams[1];
  const ger = MOVIE.streams[2];

  it('off: never', () => {
    expect(selectSubtitleStream(MOVIE, prefs({ subtitleMode: 'off' }), eng)).toBeUndefined();
  });

  it('always: preferred language (plain before SDH), else the server default', () => {
    expect(
      selectSubtitleStream(MOVIE, prefs({ subtitleMode: 'always', subtitleLanguage: 'en' }), eng)
        ?.index,
    ).toBe(4);
    expect(
      selectSubtitleStream(
        MOVIE,
        prefs({ subtitleMode: 'always', subtitleLanguage: 'en', preferSdh: true }),
        eng,
      )?.index,
    ).toBe(5);
    expect(
      selectSubtitleStream(MOVIE, prefs({ subtitleMode: 'always', subtitleLanguage: 'de' }), eng)
        ?.index,
    ).toBe(7);
    const withDefault = { ...MOVIE, defaultSubtitleStreamIndex: 5 };
    expect(
      selectSubtitleStream(
        withDefault,
        prefs({ subtitleMode: 'always', subtitleLanguage: 'fr' }),
        eng,
      )?.index,
    ).toBe(5);
    expect(
      selectSubtitleStream(MOVIE, prefs({ subtitleMode: 'always', subtitleLanguage: 'fr' }), eng),
    ).toBeUndefined();
    // No language preference: first plain subtitle.
    expect(selectSubtitleStream(MOVIE, prefs({ subtitleMode: 'always' }), eng)?.index).toBe(4);
  });

  it('forcedOnly: forced subtitles matching the audio language', () => {
    expect(selectSubtitleStream(MOVIE, prefs({ subtitleMode: 'forcedOnly' }), ger)?.index).toBe(6);
    expect(selectSubtitleStream(MOVIE, prefs({ subtitleMode: 'forcedOnly' }), eng)?.index).toBe(8);
    const none = source([audio(1, 'fra'), sub(2, 'eng')]);
    expect(
      selectSubtitleStream(none, prefs({ subtitleMode: 'forcedOnly' }), none.streams[0]),
    ).toBeUndefined();
    // Untagged forced track belongs to the main audio.
    const untagged = source([audio(1, 'eng'), sub(2, undefined, { isForced: true })]);
    expect(
      selectSubtitleStream(untagged, prefs({ subtitleMode: 'forcedOnly' }), untagged.streams[0])
        ?.index,
    ).toBe(2);
  });

  it('foreignAudio: full subtitles only when the audio is foreign', () => {
    const p = prefs({ subtitleMode: 'foreignAudio', audioLanguage: 'de', subtitleLanguage: 'de' });
    expect(selectSubtitleStream(MOVIE, p, eng)?.index).toBe(7);
    // Audio in the preferred language: only forced ones.
    expect(selectSubtitleStream(MOVIE, p, ger)?.index).toBe(6);
    // Unknown audio language is not "foreign": forced ones in the subtitle language.
    expect(selectSubtitleStream(MOVIE, p, audio(9, undefined))?.index).toBe(6);
    // Without a subtitle language, the audio preference is the reference.
    expect(
      selectSubtitleStream(MOVIE, prefs({ subtitleMode: 'foreignAudio', audioLanguage: 'de' }), eng)
        ?.index,
    ).toBe(7);
  });

  it('selectDefaultTracks combines both', () => {
    expect(
      selectDefaultTracks(MOVIE, {
        subtitleMode: 'foreignAudio',
        audioLanguage: 'en',
        subtitleLanguage: 'de',
      }),
    ).toEqual({ audioStreamIndex: 1, subtitleStreamIndex: 7 });
    expect(selectDefaultTracks(source([]), { subtitleMode: 'always' })).toEqual({
      audioStreamIndex: undefined,
      subtitleStreamIndex: -1,
    });
  });
});

describe('track labels', () => {
  it('describes audio tracks (codec, channels, Atmos, transcode)', () => {
    const atmos = describeAudioTrack(defined(MOVIE.streams[1]), {
      capabilities: { audio: ['aac', 'ac3', 'eac3'], audioPassthrough: ['ac3', 'eac3'] },
    });
    expect(atmos).toMatchObject({
      language: 'eng',
      codec: 'Dolby TrueHD',
      channels: '7.1',
      atmos: true,
      requiresTranscode: true,
    });
    expect(atmos.label).toBe('ENG · Dolby TrueHD · 7.1 · Atmos · Transcode');
    const ddp = describeAudioTrack(
      audio(2, 'ger', { codec: 'eac3', spatialFormat: 'DolbyAtmos', channelLayout: '5.1(side)' }),
    );
    expect(ddp.label).toBe('DEU · Dolby Digital+ · 5.1 · Atmos');
    expect(describeAudioTrack(audio(3, 'eng', { codec: 'dts', profile: 'DTS-HD MA' })).codec).toBe(
      'DTS-HD MA',
    );
    expect(describeAudioTrack(audio(3, 'eng', { codec: 'dts', spatialFormat: 'DTSX' })).dtsX).toBe(
      true,
    );
    expect(describeAudioTrack(audio(3, undefined, { codec: 'pcm_s24le', channels: 2 })).label).toBe(
      'Unknown · PCM · Stereo',
    );
  });

  it('describes subtitles (forced, SDH, burn-in)', () => {
    const tracks = listSubtitleTracks(MOVIE, { burnInSubtitleIndexes: [8] });
    expect(tracks.map((t) => t.label)).toEqual([
      'ENG · SRT',
      'ENG · English SDH · SRT · SDH',
      'DEU · SRT · Forced',
      'DEU · SRT',
      'ENG · PGS · Forced · Burn-in',
    ]);
    expect(tracks[4]).toMatchObject({ requiresTranscode: true, isText: false });
    expect(tracks[0]).toMatchObject({ isText: true, requiresTranscode: false });
    expect(describeSubtitleTrack(sub(1, 'eng', { title: 'Forced' })).isForced).toBe(true);
    expect(describeSubtitleTrack(sub(1, 'eng', { title: 'English (CC)' })).isSdh).toBe(true);
  });

  it('formats with localised texts and lists audio in stream order', () => {
    const option = describeAudioTrack(audio(2, 'ger', { codec: 'eac3' }));
    expect(
      formatTrackLabel(option, {
        languageName: (code) => (code === 'deu' ? 'Deutsch' : undefined),
      }),
    ).toBe('Deutsch · Dolby Digital+ · 5.1');
    expect(formatTrackLabel(describeAudioTrack(audio(1, 'eng', { title: 'eng' })))).toBe(
      'ENG · Dolby Digital · 5.1',
    );
    expect(listAudioTracks(MOVIE).map((t) => t.index)).toEqual([1, 2, 3]);
    expect(channelLabel(1)).toBe('Mono');
    expect(channelLabel(3)).toBe('2.1');
    expect(channelLabel(7)).toBe('6.1');
    expect(channelLabel(10)).toBe('10 ch');
    expect(channelLabel(undefined)).toBeUndefined();
    expect(channelLabel(2, 'stereo')).toBe('Stereo');
  });

  it('keeps short user-set titles and drops muxer junk or restated tech words', () => {
    expect(
      formatTrackLabel(
        describeAudioTrack(
          audio(1, 'eng', {
            codec: 'aac',
            channels: 2,
            title: 'IsoMedia File Produced by Google, 5-11-2011',
          }),
        ),
      ),
    ).toBe('ENG · AAC · Stereo');
    expect(
      formatTrackLabel(
        describeAudioTrack(
          audio(1, 'eng', { codec: 'aac', channels: 2, title: 'AAC - Stereo - Standard' }),
        ),
      ),
    ).toBe('ENG · AAC · Stereo');
    expect(
      formatTrackLabel(
        describeAudioTrack(audio(1, 'eng', { codec: 'eac3', title: 'Dolby Digital+ 5.1' })),
      ),
    ).toBe('ENG · Dolby Digital+ · 5.1');
    expect(
      formatTrackLabel(describeAudioTrack(audio(1, 'eng', { title: "Director's Commentary" }))),
    ).toBe("ENG · Director's Commentary · Dolby Digital · 5.1");
    expect(sensibleTrackTitle('Signs & Songs')).toBe('Signs & Songs');
    expect(
      sensibleTrackTitle('A very long release note that nobody wants to read'),
    ).toBeUndefined();
    expect(sensibleTrackTitle('SoundHandler')).toBeUndefined();
    expect(sensibleTrackTitle('Deutsch', ['Deutsch', 'deu'])).toBeUndefined();
    expect(sensibleTrackTitle('  ')).toBeUndefined();
  });
});
