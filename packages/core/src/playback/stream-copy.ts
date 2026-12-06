/**
 * Predicts from a Jellyfin transcoding URL whether the server will copy
 * (remux) or re-encode the video and audio stream.
 *
 * Jellyfin decides this only when the stream is requested, in
 * `EncodingHelper.CanStreamCopyVideo` / `CanStreamCopyAudio` (10.11), from the
 * URL parameters `StreamBuilder` wrote: the codec lists (`VideoCodec`,
 * `AudioCodec` – the source codec must be listed), per-codec limits
 * (`hevc-level`, `hevc-videobitdepth`, `hevc-rangetype`, `eac3-audiochannels`,
 * …), `MaxWidth`/`MaxHeight`, `VideoBitrate`, `TranscodingMaxAudioChannels`,
 * a burned-in subtitle (`SubtitleMethod=Encode`) and `allowVideoStreamCopy`/
 * `allowAudioStreamCopy=false`. `TranscodeReasons` is not reliable for this:
 * it lists why direct play failed (e.g. `VideoRangeTypeNotSupported` for
 * Dolby Vision in MKV) even when the HLS remux then copies the video.
 *
 * The checks below mirror the server's. Where its outcome depends on things
 * the URL does not show (ffmpeg features, deinterlacing settings, profile
 * scores, frame rate rounding), the result is `undefined` (unknown).
 */
import type { MediaStream } from '../library/types';

/** `true` = copied, `false` = re-encoded, `undefined` = not decidable. */
export type CopyVerdict = boolean | undefined;

/** Case-insensitive view of a URL's query parameters (first value wins). */
export function queryParams(url: string): Map<string, string> {
  const params = new Map<string, string>();
  const query = url.split('#')[0]?.split('?').slice(1).join('?') ?? '';
  for (const [key, value] of new URLSearchParams(query)) {
    const lower = key.toLowerCase();
    if (!params.has(lower)) params.set(lower, value);
  }
  return params;
}

const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter((v) => v !== '');

const num = (value: string | undefined): number | undefined => {
  if (value === undefined || value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
};

/** Combines checks: any `false` → false, else any unknown → undefined, else true. */
function combine(verdicts: readonly CopyVerdict[]): CopyVerdict {
  if (verdicts.includes(false)) return false;
  return verdicts.includes(undefined) ? undefined : true;
}

/** `EncodingHelper.CanStreamCopyVideo` range-type rules (10.11). */
function rangeTypeVerdict(stream: MediaStream, requested: string[]): CopyVerdict {
  if (requested.length === 0) return true;
  const range = stream.videoRangeType;
  if (!range || range === 'Unknown') return false;
  const has = (r: string) => requested.includes(r.toLowerCase());
  if (!has('DOVI') && range === 'DOVI') return false;
  // 10.11.x later: SDR-only clients never get HDR copied.
  if (requested.length === 1 && has('SDR') && range !== 'SDR') return false;
  if (has(range)) return true;
  if (
    (has('HDR10') && (range === 'DOVIWithHDR10' || range === 'HDR10Plus')) ||
    (has('HLG') && range === 'DOVIWithHLG') ||
    (has('SDR') && range === 'DOVIWithSDR')
  ) {
    return true;
  }
  if (range === 'HDR10' || range === 'HLG' || range === 'HDR10Plus') return false;
  // Remaining cases depend on whether the server's ffmpeg can strip dynamic
  // HDR metadata (DV RPU / HDR10+) during the copy.
  return undefined;
}

/** Whether the server will copy `video` for a transcoding URL with `params`. */
export function videoCopyVerdict(
  params: Map<string, string>,
  video: MediaStream | undefined,
): CopyVerdict {
  if (!video) return undefined;
  if (params.get('allowvideostreamcopy')?.toLowerCase() === 'false') return false;
  const subtitleIndex = num(params.get('subtitlestreamindex'));
  if (
    subtitleIndex !== undefined &&
    subtitleIndex >= 0 &&
    params.get('subtitlemethod')?.toLowerCase() === 'encode'
  ) {
    return false;
  }
  const codecs = list(params.get('videocodec'));
  if (codecs.length === 0) return undefined;
  const codec = video.codec?.toLowerCase();
  if (!codec || !codecs.includes(codec)) return false;

  const verdicts: CopyVerdict[] = [];
  const option = (name: string) => params.get(`${codec}-${name}`);

  verdicts.push(rangeTypeVerdict(video, list(option('rangetype'))));

  const profiles = list(option('profile'));
  if (profiles.length > 0 && video.profile) {
    // A lower-ranked source profile may still be copied (profile scores).
    const source = video.profile.replace(/ /g, '').toLowerCase();
    verdicts.push(profiles.includes(source) ? true : undefined);
  }

  const level = num(option('level'));
  if (level !== undefined && video.level !== undefined && video.level > level) {
    verdicts.push(false);
  }
  const bitDepth = num(option('videobitdepth'));
  if (bitDepth !== undefined && video.bitDepth !== undefined && video.bitDepth > bitDepth) {
    verdicts.push(false);
  }

  const maxWidth = num(params.get('maxwidth'));
  if (maxWidth !== undefined && (video.width === undefined || video.width > maxWidth)) {
    verdicts.push(false);
  }
  const maxHeight = num(params.get('maxheight'));
  if (maxHeight !== undefined && (video.height === undefined || video.height > maxHeight)) {
    verdicts.push(false);
  }

  const videoBitrate = num(params.get('videobitrate'));
  if (videoBitrate !== undefined) {
    if (video.bitRate === undefined) {
      // The server refuses to copy unknown bitrates except for live streams.
      verdicts.push(params.has('livestreamid') ? undefined : false);
    } else if (video.bitRate > videoBitrate) {
      verdicts.push(false);
    }
  }

  const maxFramerate = num(params.get('maxframerate') ?? params.get('framerate'));
  if (
    maxFramerate !== undefined &&
    video.frameRate !== undefined &&
    video.frameRate > maxFramerate + 0.05
  ) {
    // The server compares its reference frame rate, which may differ.
    verdicts.push(undefined);
  }
  // Deinterlacing depends on server settings; IsAVC is not exposed.
  if (video.isInterlaced) verdicts.push(undefined);
  if (codec === 'h264' && params.get('requireavc')?.toLowerCase() === 'true') {
    verdicts.push(undefined);
  }
  return combine(verdicts);
}

/** Whether the server will copy `audio` for a transcoding URL with `params`. */
export function audioCopyVerdict(
  params: Map<string, string>,
  audio: MediaStream | undefined,
): CopyVerdict {
  if (!audio) return undefined;
  if (params.get('allowaudiostreamcopy')?.toLowerCase() === 'false') return false;
  if (params.get('enableautostreamcopy')?.toLowerCase() === 'false') return false;
  const codecs = list(params.get('audiocodec'));
  if (codecs.length === 0) return undefined;
  const codec = audio.codec?.toLowerCase();
  if (!codec || !codecs.includes(codec)) return false;

  const verdicts: CopyVerdict[] = [];
  // When the source has more channels than `TranscodingMaxAudioChannels`,
  // StreamBuilder overwrites the stream's `Channels` in the response with the
  // target count and adds `AudioChannelsNotSupported` (seen on 10.11/12.x):
  // the reported channel count is then not the source's, and it is re-encoded.
  const maxTranscodeChannels = num(params.get('transcodingmaxaudiochannels'));
  if (
    list(params.get('transcodereasons')).includes('audiochannelsnotsupported') &&
    maxTranscodeChannels !== undefined &&
    audio.channels === maxTranscodeChannels
  ) {
    return false;
  }
  const channels = num(
    params.get(`${codec}-audiochannels`) ??
      params.get('maxaudiochannels') ??
      params.get('audiochannels') ??
      params.get('transcodingmaxaudiochannels'),
  );
  if (channels !== undefined) {
    if (audio.channels === undefined || audio.channels <= 0 || audio.channels > channels) {
      verdicts.push(false);
    }
  }
  const sampleRate = num(params.get('audiosamplerate'));
  if (sampleRate !== undefined) {
    if (audio.sampleRate === undefined || audio.sampleRate <= 0 || audio.sampleRate > sampleRate) {
      verdicts.push(false);
    }
  }
  const bitrate = num(params.get('audiobitrate'));
  if (bitrate !== undefined && audio.bitRate !== undefined && audio.bitRate > bitrate) {
    verdicts.push(false);
  }
  const bitDepth = num(params.get(`${codec}-audiobitdepth`));
  if (bitDepth !== undefined && audio.bitDepth !== undefined && audio.bitDepth > bitDepth) {
    verdicts.push(false);
  }
  return combine(verdicts);
}
