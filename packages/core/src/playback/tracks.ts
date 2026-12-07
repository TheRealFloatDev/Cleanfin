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
  /**
   * Whether the **automatic** choice may pick a subtitle that has to be
   * burned in (PGS/VobSub/DVB, ASS/SSA), which turns an otherwise copied
   * video stream into a full video transcode (HDR/Dolby Vision lost on many
   * servers). Default `false`: an equivalent text subtitle (same language,
   * same forced/full kind) is chosen instead, else none, and the skipped
   * stream is reported (`skippedSubtitleStreamIndex`). An explicit choice by
   * the user is never affected.
   */
  readonly autoSelectBurnIn?: boolean | undefined;
}

/** What the device can play, for ranking audio tracks (a `MediaCapabilities` fits). */
export type AudioPlayability = Pick<MediaCapabilities, 'audio' | 'audioPassthrough'>;

/** Options of {@link selectAudioStream} / {@link selectDefaultTracks}. */
export interface TrackSelectionOptions {
  /**
   * With capabilities, tracks of the preferred language the device can
   * decode or pass through (e.g. AC3/EAC3 on webOS) win over ones it cannot
   * (DTS-HD, TrueHD), and among equally playable ones the better one
   * (Atmos/DTS:X, more channels, lossless) wins. Without, the order of the
   * file / server defaults decides (as before).
   */
  readonly capabilities?: AudioPlayability | undefined;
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
 * Subtitles the server cannot deliver as text and burns into the video
 * (image formats, and ASS/SSA which the device profile does not take as text).
 * A prediction from the stream; the `PlaybackPlan` (`burnInSubtitleIndexes`)
 * is authoritative.
 */
export function requiresBurnIn(stream: MediaStream | undefined): boolean {
  if (!stream) return false;
  const codec = stream.codec?.toLowerCase();
  return stream.isTextSubtitle === false || codec === 'ass' || codec === 'ssa';
}

/** Whether the device decodes or passes through this audio stream's codec. Unknown codecs count as playable. */
export function isAudioStreamPlayable(
  stream: MediaStream,
  capabilities: AudioPlayability,
): boolean {
  const codec = capabilityCodec(stream.codec);
  return (
    codec === undefined ||
    capabilities.audio.includes(codec) ||
    capabilities.audioPassthrough.includes(codec)
  );
}

const LOSSLESS_RANK: Readonly<Record<string, number>> = {
  truehd: 4,
  flac: 4,
  alac: 4,
  pcm: 4,
  eac3: 2,
  dts: 2,
  ac3: 1,
};

/** Higher = better: object audio, then channels, then codec class. */
function audioQuality(stream: MediaStream): number {
  const text = `${stream.profile ?? ''} ${stream.title ?? ''}`;
  const spatial =
    stream.spatialFormat === 'DolbyAtmos' ||
    stream.spatialFormat === 'DTSX' ||
    /atmos|DTS[:-]?X\b/i.test(text);
  const codec = capabilityCodec(stream.codec);
  let codecRank = codec ? (LOSSLESS_RANK[codec] ?? 0) : 0;
  if (codec === 'dts' && /\bMA\b/i.test(stream.profile ?? '')) codecRank = 4;
  return (spatial ? 1000 : 0) + (stream.channels ?? 2) * 10 + codecRank;
}

const AUDIO_DESCRIPTION = /audio description|descriptive|hörfilm|audiodeskription|\bAD\b/i;

function isSecondaryAudioKind(stream: MediaStream): boolean {
  return (
    isCommentary(stream) ||
    AUDIO_DESCRIPTION.test(stream.title ?? '') ||
    AUDIO_DESCRIPTION.test(stream.displayTitle ?? '')
  );
}

/**
 * Default audio stream: the preferred language (server default, then
 * default-flagged, then first non-commentary track among those), else the
 * server's `defaultAudioStreamIndex`, else the default-flagged track, else the
 * first non-commentary track.
 *
 * With `options.capabilities`: commentary / audio description last, then
 * playable (decode or passthrough) before unplayable; among tracks of the
 * preferred language the better one first (Atmos/DTS:X, channels, lossless),
 * then the order above.
 */
export function selectAudioStream(
  source: StreamSource,
  preferences: Pick<TrackPreferences, 'audioLanguage'>,
  options: TrackSelectionOptions = {},
): MediaStream | undefined {
  const audio = source.streams.filter((s) => s.type === 'audio');
  const caps = options.capabilities;
  const legacy = (list: readonly MediaStream[]): MediaStream | undefined =>
    list.find((s) => s.index === source.defaultAudioStreamIndex) ??
    list.find((s) => s.isDefault && !isCommentary(s)) ??
    list.find((s) => !isCommentary(s)) ??
    list[0];
  const ranked = (list: readonly MediaStream[], byQuality: boolean): MediaStream | undefined => {
    if (!caps) return legacy(list);
    const key = (s: MediaStream): number[] => [
      isSecondaryAudioKind(s) ? 1 : 0,
      isAudioStreamPlayable(s, caps) ? 0 : 1,
      byQuality ? -audioQuality(s) : 0,
      s.index === source.defaultAudioStreamIndex ? 0 : 1,
      s.isDefault ? 0 : 1,
    ];
    return [...list].sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      for (let i = 0; i < ka.length; i++) {
        const d = (ka[i] ?? 0) - (kb[i] ?? 0);
        if (d !== 0) return d;
      }
      return audio.indexOf(a) - audio.indexOf(b);
    })[0];
  };
  if (preferences.audioLanguage) {
    const matches = audio.filter((s) => sameLanguage(s.language, preferences.audioLanguage));
    const match = ranked(matches, true);
    if (match) return match;
  }
  return ranked(audio, false);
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

/** Result of {@link selectDefaultTracks}. */
export interface DefaultTracks {
  readonly audioStreamIndex: number | undefined;
  /** `-1` = no subtitle. */
  readonly subtitleStreamIndex: number;
  /**
   * The subtitle the preferences asked for but that was not chosen because
   * it must be burned in (`autoSelectBurnIn` off) and no equivalent text
   * subtitle exists. The UI can offer it ("Forced subtitles available").
   */
  readonly skippedSubtitleStreamIndex?: number | undefined;
}

/**
 * Default track indexes for playback (`-1` = no subtitle). Unless
 * `preferences.autoSelectBurnIn`, a subtitle that must be burned in is
 * replaced by an equivalent text subtitle (same language, same forced/full
 * kind) or dropped (see {@link DefaultTracks.skippedSubtitleStreamIndex}).
 */
export function selectDefaultTracks(
  source: StreamSource,
  preferences: TrackPreferences,
  options: TrackSelectionOptions = {},
): DefaultTracks {
  const audio = selectAudioStream(source, preferences, options);
  const subtitle = selectSubtitleStream(source, preferences, audio);
  if (!subtitle || preferences.autoSelectBurnIn === true || !requiresBurnIn(subtitle)) {
    return { audioStreamIndex: audio?.index, subtitleStreamIndex: subtitle?.index ?? -1 };
  }
  const language = normalizeLanguage(subtitle.language);
  const forced = isForcedStream(subtitle);
  const equivalent = bestSubtitle(
    source.streams.filter(
      (s) =>
        s.type === 'subtitle' &&
        !requiresBurnIn(s) &&
        isForcedStream(s) === forced &&
        (language === undefined
          ? normalizeLanguage(s.language) === undefined
          : sameLanguage(s.language, language)),
    ),
    preferences.preferSdh ?? false,
    source.defaultSubtitleStreamIndex,
  );
  if (equivalent) {
    return { audioStreamIndex: audio?.index, subtitleStreamIndex: equivalent.index };
  }
  return {
    audioStreamIndex: audio?.index,
    subtitleStreamIndex: -1,
    skippedSubtitleStreamIndex: subtitle.index,
  };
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

/** Longest stream title still shown; longer ones are muxer or release notes. */
const MAX_TRACK_TITLE = 32;

/** Muxer / encoder boilerplate that ends up in stream titles. */
const JUNK_TITLE =
  /produced by|isomedia|handler|encoded|encoder|ffmpeg|lavf|libav|mkvmerge|handbrake|gpac|mp4box|https?:|www\.|\.(mkv|mp4|m4a|avi)\b/i;

/** Words that only restate what the label already shows (codec, channels, flags). */
const TECH_WORDS = new Set([
  'aac',
  'ac3',
  'eac3',
  'ac-3',
  'e-ac-3',
  'dd',
  'dd+',
  'ddp',
  'dts',
  'dts-hd',
  'ma',
  'hd',
  'truehd',
  'atmos',
  'flac',
  'alac',
  'opus',
  'vorbis',
  'mp3',
  'pcm',
  'lpcm',
  'mono',
  'stereo',
  'surround',
  '1.0',
  '2.0',
  '2.1',
  '5.1',
  '6.1',
  '7.1',
  'ch',
  'kbps',
  'default',
  'standard',
  'forced',
  'sdh',
  'cc',
  'srt',
  'subrip',
  'ass',
  'ssa',
  'pgs',
  'vobsub',
  'webvtt',
  'und',
]);

/**
 * The stream's own title when it is worth showing: a short, user-set name
 * ("Director's Commentary", "Signs & Songs"). Dropped: titles longer than
 * {@link MAX_TRACK_TITLE} characters, muxer/encoder boilerplate ("IsoMedia
 * File Produced by Google…") and titles made only of words the label already
 * shows – codec, channels, flags, or one of `restated` (language code/name),
 * e.g. the server-style "AAC - Stereo - Standard".
 */
export function sensibleTrackTitle(
  title: string | undefined,
  restated: readonly (string | undefined)[] = [],
): string | undefined {
  const trimmed = title?.trim();
  if (!trimmed || trimmed.length > MAX_TRACK_TITLE || JUNK_TITLE.test(trimmed)) return undefined;
  const known = new Set<string>();
  for (const r of restated) for (const w of titleWords(r ?? '')) known.add(w);
  const restatesOnly = titleWords(trimmed).every(
    (w) => TECH_WORDS.has(w) || known.has(w) || /^\d+k(bps)?$/.test(w),
  );
  return restatesOnly ? undefined : trimmed;
}

function titleWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s·,/|()[\]]+/)
    .filter((w) => w.length > 0 && w !== '-');
}

/**
 * Menu label: `Language · Title · Codec · Channels · Atmos · Forced · SDH ·
 * (Transcode/Burn-in)`; the title only when {@link sensibleTrackTitle} keeps
 * it (not a repeat of the language, codec or channels, no muxer junk).
 */
export function formatTrackLabel(
  track: Omit<TrackOption, 'label'>,
  texts: TrackLabelTexts = {},
): string {
  const languageName = track.language
    ? (texts.languageName?.(track.language) ?? track.language.toUpperCase())
    : undefined;
  const parts: string[] = [];
  const title = sensibleTrackTitle(track.title, [
    languageName,
    track.language,
    track.codec,
    track.channels,
  ]);
  if (languageName) parts.push(languageName);
  if (title) parts.push(title);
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
  const playable = !caps || isAudioStreamPlayable(stream, caps);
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
