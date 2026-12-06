import type { MediaSource, MediaStream } from '../library/types';
import type { AudioCodec, MediaCapabilities } from './capabilities';
import { normalizeLanguage, sameLanguage } from './languages';

/**
 * When subtitles are switched on automatically.
 * - `off`: never.
 * - `always`: subtitles in the preferred subtitle language (else the server's default).
 * - `forcedOnly`: only forced subtitles (signs/foreign dialogue) matching the audio.
 * - `foreignAudio`: full subtitles only if the audio is not in the preferred
 *   language; otherwise forced ones, like `forcedOnly`.
 */
export type SubtitleMode = 'off' | 'always' | 'forcedOnly' | 'foreignAudio';

export interface TrackPreferences {
  /** Preferred audio language (`de`, `deu`, `ger`, `de-DE` …). */
  readonly audioLanguage?: string | undefined;
  /** Preferred subtitle language. */
  readonly subtitleLanguage?: string | undefined;
  readonly subtitleMode: SubtitleMode;
  /** Prefer SDH / hearing-impaired subtitles over plain ones. Default `false`. */
  readonly preferSdh?: boolean | undefined;
}

type StreamSource = Pick<
  MediaSource,
  'streams' | 'defaultAudioStreamIndex' | 'defaultSubtitleStreamIndex'
>;

const COMMENTARY = /commentary|kommentar/i;

/** Whether a stream is a forced subtitle (flag or title). */
export function isForcedStream(stream: MediaStream): boolean {
  return stream.isForced || /\bforced\b|\berzwungen\b/i.test(stream.title ?? '');
}

/** Whether a subtitle is for the hearing impaired (flag or `SDH`/`CC` in the title). */
export function isSdhStream(stream: MediaStream): boolean {
  return (
    stream.isHearingImpaired === true ||
    /\bSDH\b|\bCC\b|hearing[ -]impaired|hörgeschädigt/i.test(stream.title ?? '')
  );
}

function isCommentary(stream: MediaStream): boolean {
  return COMMENTARY.test(stream.title ?? '') || COMMENTARY.test(stream.displayTitle ?? '');
}

/**
 * Default audio stream: the preferred language (server default, then
 * default-flagged, then first non-commentary track among those), else the
 * server's `defaultAudioStreamIndex`, else the default-flagged track, else the
 * first non-commentary track.
 */
export function selectAudioStream(
  source: StreamSource,
  preferences: Pick<TrackPreferences, 'audioLanguage'>,
): MediaStream | undefined {
  const audio = source.streams.filter((s) => s.type === 'audio');
  const best = (list: readonly MediaStream[]): MediaStream | undefined =>
    list.find((s) => s.index === source.defaultAudioStreamIndex) ??
    list.find((s) => s.isDefault && !isCommentary(s)) ??
    list.find((s) => !isCommentary(s)) ??
    list[0];
  if (preferences.audioLanguage) {
    const matches = audio.filter((s) => sameLanguage(s.language, preferences.audioLanguage));
    const match = best(matches);
    if (match) return match;
  }
  return best(audio);
}

/** Among candidates: plain before SDH (or the reverse with `preferSdh`), then default-flagged. */
function bestSubtitle(
  list: readonly MediaStream[],
  preferSdh: boolean,
  serverDefault: number | undefined,
): MediaStream | undefined {
  if (list.length === 0) return undefined;
  const score = (s: MediaStream): number =>
    (isSdhStream(s) === preferSdh ? 0 : 4) +
    (s.index === serverDefault ? 0 : 2) +
    (s.isDefault ? 0 : 1);
  return [...list].sort((a, b) => score(a) - score(b) || a.index - b.index)[0];
}

/**
 * Default subtitle for a mode (see {@link SubtitleMode}), or `undefined` for
 * none. `audio` is the selected audio stream (its language decides
 * `foreignAudio` and which forced subtitles fit). Respects forced/default
 * flags and the server's `defaultSubtitleStreamIndex`.
 */
export function selectSubtitleStream(
  source: StreamSource,
  preferences: TrackPreferences,
  audio: MediaStream | undefined,
): MediaStream | undefined {
  const subtitles = source.streams.filter((s) => s.type === 'subtitle');
  if (subtitles.length === 0 || preferences.subtitleMode === 'off') return undefined;
  const preferSdh = preferences.preferSdh ?? false;
  const serverDefault = source.defaultSubtitleStreamIndex;
  const forced = subtitles.filter(isForcedStream);
  const full = subtitles.filter((s) => !isForcedStream(s));
  const inLanguage = (list: readonly MediaStream[], language: string | undefined) =>
    language ? list.filter((s) => sameLanguage(s.language, language)) : [];
  const pick = (list: readonly MediaStream[]) => bestSubtitle(list, preferSdh, serverDefault);

  const forcedForAudio = (): MediaStream | undefined =>
    pick(inLanguage(forced, audio?.language)) ??
    pick(inLanguage(forced, preferences.subtitleLanguage)) ??
    // Forced subtitles without a language tag usually belong to the main audio.
    pick(forced.filter((s) => normalizeLanguage(s.language) === undefined));

  switch (preferences.subtitleMode) {
    case 'forcedOnly':
      return forcedForAudio();
    case 'always': {
      const language = preferences.subtitleLanguage;
      if (language) {
        const match = pick(inLanguage(full, language)) ?? pick(inLanguage(forced, language));
        if (match) return match;
      }
      const byServer = subtitles.find((s) => s.index === serverDefault);
      if (byServer) return byServer;
      return pick(full.filter((s) => s.isDefault)) ?? (language ? undefined : pick(full));
    }
    case 'foreignAudio': {
      const reference = preferences.subtitleLanguage ?? preferences.audioLanguage;
      const audioLanguage = normalizeLanguage(audio?.language);
      const foreign =
        reference !== undefined &&
        audioLanguage !== undefined &&
        !sameLanguage(audioLanguage, reference);
      if (foreign) {
        return pick(inLanguage(full, reference)) ?? pick(inLanguage(forced, reference));
      }
      return forcedForAudio();
    }
  }
}

/** Default track indexes for playback (`-1` = no subtitle). */
export function selectDefaultTracks(
  source: StreamSource,
  preferences: TrackPreferences,
): { audioStreamIndex: number | undefined; subtitleStreamIndex: number } {
  const audio = selectAudioStream(source, preferences);
  const subtitle = selectSubtitleStream(source, preferences, audio);
  return { audioStreamIndex: audio?.index, subtitleStreamIndex: subtitle?.index ?? -1 };
}

// ---------------------------------------------------------------------------
// Labels

/** A selectable audio or subtitle track with the facts a menu shows. */
export interface TrackOption {
  readonly index: number;
  readonly type: 'audio' | 'subtitle';
  /** Normalised ISO 639-2/T code (`deu`, `eng`), if known. */
  readonly language?: string | undefined;
  /** Title from the file, if any. */
  readonly title?: string | undefined;
  /** The server's (localised) label, e.g. `English - Dolby Digital+ - 5.1 - Default`. */
  readonly displayTitle?: string | undefined;
  /** Readable codec name: `Dolby Digital+`, `DTS-HD MA`, `AAC`, `SRT`, `PGS` … */
  readonly codec?: string | undefined;
  /** Audio channel layout: `Mono`, `Stereo`, `5.1`, `7.1`, … */
  readonly channels?: string | undefined;
  readonly atmos: boolean;
  readonly dtsX: boolean;
  readonly isDefault: boolean;
  readonly isForced: boolean;
  readonly isSdh: boolean;
  readonly isExternal: boolean;
  /** Subtitles: delivered as text (rendered by the client). */
  readonly isText: boolean;
  /**
   * Choosing this track makes the server re-encode: subtitles that are burned
   * in (video transcode), audio the device cannot decode or pass through.
   */
  readonly requiresTranscode: boolean;
  /** English fallback label; build a localised one with {@link formatTrackLabel}. */
  readonly label: string;
}

const AUDIO_CODEC_LABELS: Readonly<Record<string, string>> = {
  aac: 'AAC',
  ac3: 'Dolby Digital',
  eac3: 'Dolby Digital+',
  truehd: 'Dolby TrueHD',
  dts: 'DTS',
  mp3: 'MP3',
  mp2: 'MP2',
  flac: 'FLAC',
  alac: 'ALAC',
  opus: 'Opus',
  vorbis: 'Vorbis',
};

const SUBTITLE_CODEC_LABELS: Readonly<Record<string, string>> = {
  subrip: 'SRT',
  srt: 'SRT',
  ass: 'ASS',
  ssa: 'SSA',
  webvtt: 'VTT',
  vtt: 'VTT',
  mov_text: 'Text',
  text: 'Text',
  pgssub: 'PGS',
  pgs: 'PGS',
  dvdsub: 'VobSub',
  vobsub: 'VobSub',
  dvbsub: 'DVB',
  dvb_subtitle: 'DVB',
  sub: 'SUB',
  ttml: 'TTML',
};

function audioCodecLabel(stream: MediaStream): string | undefined {
  const codec = stream.codec?.toLowerCase();
  if (!codec) return undefined;
  if (codec === 'dts') {
    const profile = stream.profile ?? '';
    if (/\bMA\b/i.test(profile)) return 'DTS-HD MA';
    if (/HRA|high resolution/i.test(profile)) return 'DTS-HD HRA';
    if (/express/i.test(profile)) return 'DTS Express';
    return 'DTS';
  }
  if (codec.startsWith('pcm')) return 'PCM';
  return AUDIO_CODEC_LABELS[codec] ?? codec.toUpperCase();
}

/** `6` → `5.1`; uses the channel layout where it is clearer. */
export function channelLabel(channels: number | undefined, layout?: string): string | undefined {
  const fromLayout = layout ? /^(\d\.\d(?:\.\d)?)/.exec(layout)?.[1] : undefined;
  if (fromLayout) return fromLayout;
  if (layout === 'mono') return 'Mono';
  if (layout === 'stereo') return 'Stereo';
  switch (channels) {
    case undefined:
      return undefined;
    case 1:
      return 'Mono';
    case 2:
      return 'Stereo';
    case 3:
      return '2.1';
    case 6:
      return '5.1';
    case 7:
      return '6.1';
    case 8:
      return '7.1';
    default:
      return `${channels} ch`;
  }
}

function capabilityCodec(codec: string | undefined): AudioCodec | undefined {
  if (!codec) return undefined;
  const lower = codec.toLowerCase();
  if (lower.startsWith('pcm')) return 'pcm';
  const known: readonly AudioCodec[] = [
    'aac',
    'mp3',
    'opus',
    'vorbis',
    'flac',
    'alac',
    'ac3',
    'eac3',
    'dts',
    'truehd',
  ];
  return known.find((c) => c === lower);
}

/** Texts for {@link formatTrackLabel}; English defaults. */
export interface TrackLabelTexts {
  /** Language name for a normalised code; default: the code in upper case. */
  readonly languageName?: (code: string) => string | undefined;
  readonly unknownLanguage?: string;
  readonly forced?: string;
  readonly sdh?: string;
  readonly atmos?: string;
  readonly dtsX?: string;
  readonly transcode?: string;
  readonly burnIn?: string;
}

/**
 * Menu label: `Language · Title · Codec · Channels · Atmos · Forced · SDH ·
 * (Transcode/Burn-in)`; the title is dropped when it repeats the language.
 */
export function formatTrackLabel(
  track: Omit<TrackOption, 'label'>,
  texts: TrackLabelTexts = {},
): string {
  const languageName = track.language
    ? (texts.languageName?.(track.language) ?? track.language.toUpperCase())
    : undefined;
  const parts: string[] = [];
  const title = track.title?.trim();
  if (languageName) parts.push(languageName);
  if (title && title.toLowerCase() !== languageName?.toLowerCase()) parts.push(title);
  if (parts.length === 0) parts.push(texts.unknownLanguage ?? 'Unknown');
  if (track.codec) parts.push(track.codec);
  if (track.channels) parts.push(track.channels);
  if (track.atmos) parts.push(texts.atmos ?? 'Atmos');
  if (track.dtsX) parts.push(texts.dtsX ?? 'DTS:X');
  if (track.isForced) parts.push(texts.forced ?? 'Forced');
  if (track.isSdh) parts.push(texts.sdh ?? 'SDH');
  if (track.requiresTranscode) {
    parts.push(
      track.type === 'subtitle' ? (texts.burnIn ?? 'Burn-in') : (texts.transcode ?? 'Transcode'),
    );
  }
  return parts.join(' · ');
}

/** Describes an audio stream. With `capabilities`, flags codecs the device cannot play. */
export function describeAudioTrack(
  stream: MediaStream,
  options: { capabilities?: Pick<MediaCapabilities, 'audio' | 'audioPassthrough'> } = {},
): TrackOption {
  const caps = options.capabilities;
  const codec = capabilityCodec(stream.codec);
  const playable =
    !caps ||
    codec === undefined ||
    caps.audio.includes(codec) ||
    caps.audioPassthrough.includes(codec);
  const text = `${stream.profile ?? ''} ${stream.title ?? ''}`;
  const option: Omit<TrackOption, 'label'> = {
    index: stream.index,
    type: 'audio',
    language: normalizeLanguage(stream.language),
    title: stream.title,
    displayTitle: stream.displayTitle,
    codec: audioCodecLabel(stream),
    channels: channelLabel(stream.channels, stream.channelLayout),
    atmos: stream.spatialFormat === 'DolbyAtmos' || /atmos/i.test(text),
    dtsX: stream.spatialFormat === 'DTSX' || /DTS[:-]?X\b/i.test(text),
    isDefault: stream.isDefault,
    isForced: false,
    isSdh: false,
    isExternal: stream.isExternal,
    isText: false,
    requiresTranscode: !playable,
  };
  return { ...option, label: formatTrackLabel(option) };
}

/**
 * Describes a subtitle stream. `burnInSubtitleIndexes` (from the
 * `PlaybackPlan`) marks tracks that are burned in, i.e. force a video transcode.
 */
export function describeSubtitleTrack(
  stream: MediaStream,
  options: { burnInSubtitleIndexes?: readonly number[] } = {},
): TrackOption {
  const codec = stream.codec?.toLowerCase();
  const burnIn = options.burnInSubtitleIndexes?.includes(stream.index) ?? false;
  const option: Omit<TrackOption, 'label'> = {
    index: stream.index,
    type: 'subtitle',
    language: normalizeLanguage(stream.language),
    title: stream.title,
    displayTitle: stream.displayTitle,
    codec: codec ? (SUBTITLE_CODEC_LABELS[codec] ?? codec.toUpperCase()) : undefined,
    channels: undefined,
    atmos: false,
    dtsX: false,
    isDefault: stream.isDefault,
    isForced: isForcedStream(stream),
    isSdh: isSdhStream(stream),
    isExternal: stream.isExternal,
    isText: !burnIn && stream.isTextSubtitle !== false,
    requiresTranscode: burnIn,
  };
  return { ...option, label: formatTrackLabel(option) };
}

/** All audio tracks of a source, in stream order. */
export function listAudioTracks(
  source: Pick<MediaSource, 'streams'>,
  options: { capabilities?: Pick<MediaCapabilities, 'audio' | 'audioPassthrough'> } = {},
): TrackOption[] {
  return source.streams
    .filter((s) => s.type === 'audio')
    .map((s) => describeAudioTrack(s, options));
}

/** All subtitle tracks of a source, in stream order. */
export function listSubtitleTracks(
  source: Pick<MediaSource, 'streams'>,
  options: { burnInSubtitleIndexes?: readonly number[] } = {},
): TrackOption[] {
  return source.streams
    .filter((s) => s.type === 'subtitle')
    .map((s) => describeSubtitleTrack(s, options));
}
