import type {
  DeviceProfile,
  MediaSourceInfo,
  PlaybackInfoDto,
  PlaybackInfoResponse,
  TranscodeReason,
} from '../api/dto';
import type { ApiClient } from '../http/client';
import { CleanfinError } from '../http/errors';
import { toMediaSource } from '../library/mapping';
import type { MediaSource, MediaStream } from '../library/types';
import type { UserSession } from '../session';
import { secondsToTicks } from '../util/ticks';
import { audioCopyVerdict, queryParams, videoCopyVerdict } from './stream-copy';

export type PlaybackMethod = 'directPlay' | 'directStream' | 'transcode';
export type { TranscodeReason };

/** A subtitle the player renders itself, delivered as a separate WebVTT file. */
export interface ExternalSubtitle {
  readonly index: number;
  readonly url: string;
  /** File format of `url` (normally `vtt`). */
  readonly format: string;
  readonly language?: string;
  readonly title?: string;
  readonly displayTitle?: string;
  readonly isDefault: boolean;
  readonly isForced: boolean;
  readonly isHearingImpaired: boolean;
}

/** Normalised result of `/Items/{id}/PlaybackInfo`: what to load and how. */
export interface PlaybackPlan {
  readonly itemId: string;
  readonly method: PlaybackMethod;
  /** Absolute media URL (includes the `ApiKey` token where needed). */
  readonly url: string;
  /** `hls` → an m3u8 playlist; `http` → a progressive file. */
  readonly protocol: 'http' | 'hls';
  /** Container of what `url` returns, e.g. `mp4`, `mkv`, `ts`. */
  readonly container?: string;
  readonly mediaSource: MediaSource;
  readonly playSessionId?: string;
  readonly liveStreamId?: string;
  /**
   * Why the server does not direct-play (empty for direct play). Informational
   * only: a reason such as `VideoRangeTypeNotSupported` does not mean the
   * video is re-encoded (see {@link isVideoDirect}).
   */
  readonly transcodeReasons: readonly TranscodeReason[];
  /**
   * Whether the video is passed through unchanged (direct play, or a remux
   * that copies it). Derived from the transcoding URL's parameters with the
   * server's stream-copy rules; `undefined` when they do not decide it.
   */
  readonly isVideoDirect: boolean | undefined;
  /** Whether the audio is passed through unchanged; `undefined` = not decidable. */
  readonly isAudioDirect: boolean | undefined;
  readonly audioStream?: MediaStream;
  /** Selected subtitle, if any. */
  readonly subtitleStream?: MediaStream;
  /** `true` if the selected subtitle is burned into the video. */
  readonly subtitleBurnedIn: boolean;
  /**
   * Subtitle stream indexes the server would burn into the video if selected
   * (image formats such as PGS/VobSub, ASS), which forces a video transcode.
   * For marking those tracks in the subtitle menu.
   */
  readonly burnInSubtitleIndexes: readonly number[];
  /** All subtitles available as external WebVTT (for the subtitle menu and renderer). */
  readonly externalSubtitles: readonly ExternalSubtitle[];
  /** Start position the plan was requested for. */
  readonly startSeconds: number;
}

/** The server cannot play the item for this device (or refused). */
export class PlaybackError extends CleanfinError {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? `Playback not possible: ${code}`);
    this.name = 'PlaybackError';
    this.code = code;
  }
}

export interface PlaybackInfoOptions {
  readonly deviceProfile: DeviceProfile;
  readonly mediaSourceId?: string | undefined;
  readonly startSeconds?: number | undefined;
  readonly audioStreamIndex?: number | undefined;
  /**
   * Subtitle stream index; `-1` (the default) disables subtitles. Sent
   * explicitly: without it, Jellyfin picks the default subtitle itself and
   * burns it in if it is an image format (video transcode).
   */
  readonly subtitleStreamIndex?: number | undefined;
  /** Bitrate cap in bit/s. Default: the device profile's. */
  readonly maxStreamingBitrate?: number | undefined;
  readonly enableDirectPlay?: boolean | undefined;
  readonly enableDirectStream?: boolean | undefined;
  readonly enableTranscoding?: boolean | undefined;
  readonly allowVideoStreamCopy?: boolean | undefined;
  readonly allowAudioStreamCopy?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Asks the server how to play an item on this device
 * (`POST /Items/{id}/PlaybackInfo`) and normalises the answer.
 *
 * @throws PlaybackError if the server refuses or finds no compatible stream
 */
export async function getPlaybackInfo(
  session: UserSession,
  itemId: string,
  options: PlaybackInfoOptions,
): Promise<PlaybackPlan> {
  const startSeconds = options.startSeconds ?? 0;
  const subtitleStreamIndex = options.subtitleStreamIndex ?? -1;
  const body: PlaybackInfoDto = {
    UserId: session.userId,
    DeviceProfile: options.deviceProfile,
    MaxStreamingBitrate:
      options.maxStreamingBitrate ?? options.deviceProfile.MaxStreamingBitrate ?? null,
    StartTimeTicks: secondsToTicks(startSeconds),
    AudioStreamIndex: options.audioStreamIndex ?? null,
    SubtitleStreamIndex: subtitleStreamIndex,
    MediaSourceId: options.mediaSourceId ?? null,
    EnableDirectPlay: options.enableDirectPlay ?? true,
    EnableDirectStream: options.enableDirectStream ?? true,
    EnableTranscoding: options.enableTranscoding ?? true,
    AllowVideoStreamCopy: options.allowVideoStreamCopy ?? true,
    AllowAudioStreamCopy: options.allowAudioStreamCopy ?? true,
    AutoOpenLiveStream: true,
  };
  const response = await session.api.post<PlaybackInfoResponse | undefined>(
    `/Items/${encodeURIComponent(itemId)}/PlaybackInfo`,
    { query: { userId: session.userId }, body, signal: options.signal },
  );
  return normalizePlaybackInfo(session.api, itemId, response, {
    mediaSourceId: options.mediaSourceId,
    audioStreamIndex: options.audioStreamIndex,
    subtitleStreamIndex,
    startSeconds,
  });
}

function parseReasons(params: Map<string, string>): TranscodeReason[] {
  return (params.get('transcodereasons') ?? '')
    .split(',')
    .map((r) => r.trim())
    .filter((r) => r !== '') as TranscodeReason[];
}

function hasTokenParam(params: Map<string, string>): boolean {
  return params.has('api_key') || params.has('apikey');
}

/** Whether `url` points at the server `address` (same origin, path inside its base path). */
function isOnServer(url: URL, address: string): boolean {
  let base: URL;
  try {
    base = new URL(address);
  } catch {
    return false;
  }
  if (url.origin !== base.origin) return false;
  const prefix = base.pathname.replace(/\/+$/, '');
  return prefix === '' || url.pathname === prefix || url.pathname.startsWith(`${prefix}/`);
}

/** Turns a server-relative URL into an absolute one carrying the token (only for the server). */
function absoluteUrl(api: ApiClient, relative: string): string {
  const absolute = /^https?:\/\//i.test(relative)
    ? relative
    : `${api.address}${relative.startsWith('/') ? '' : '/'}${relative}`;
  if (!api.accessToken || hasTokenParam(queryParams(absolute))) return absolute;
  let parsed: URL;
  try {
    parsed = new URL(absolute);
  } catch {
    return absolute;
  }
  if (!isOnServer(parsed, api.address)) return absolute;
  return `${absolute}${absolute.includes('?') ? '&' : '?'}ApiKey=${encodeURIComponent(api.accessToken)}`;
}

function firstContainer(container: string | null | undefined): string | undefined {
  const first = container?.split(',')[0]?.trim();
  if (!first) return undefined;
  return first === 'mov' ? 'mp4' : first;
}

function extensionOf(url: string): string {
  const path = url.split('?')[0] ?? '';
  const match = /\.([a-z0-9]+)$/i.exec(path);
  return match?.[1]?.toLowerCase() ?? 'vtt';
}

/**
 * Pure normalisation of a PlaybackInfo response (exported for tests and for
 * re-normalising cached responses).
 */
export function normalizePlaybackInfo(
  api: ApiClient,
  itemId: string,
  response: PlaybackInfoResponse | undefined,
  request: {
    mediaSourceId?: string | undefined;
    audioStreamIndex?: number | undefined;
    subtitleStreamIndex?: number | undefined;
    startSeconds?: number | undefined;
  } = {},
): PlaybackPlan {
  if (response?.ErrorCode) throw new PlaybackError(response.ErrorCode);
  const sources = response?.MediaSources ?? [];
  const dto: MediaSourceInfo | undefined =
    sources.find((s) => request.mediaSourceId !== undefined && s.Id === request.mediaSourceId) ??
    sources[0];
  if (!dto) throw new PlaybackError('NoMediaSource', 'The server returned no media source');
  const mediaSource = toMediaSource(dto);
  const playSessionId = response?.PlaySessionId ?? undefined;
  const liveStreamId = dto.LiveStreamId ?? undefined;
  const streams = mediaSource.streams;

  let method: PlaybackMethod;
  let url: string;
  let protocol: 'http' | 'hls' = 'http';
  let container: string | undefined;
  let reasons: TranscodeReason[] = [];
  let params: Map<string, string> | undefined;

  const staticUrl = (): string => {
    container = firstContainer(dto.Container);
    const path = `/Videos/${encodeURIComponent(itemId)}/stream${container ? `.${container}` : ''}`;
    return api.url(
      path,
      {
        static: true,
        mediaSourceId: dto.Id,
        deviceId: api.device.deviceId,
        Tag: dto.ETag,
        PlaySessionId: playSessionId,
        LiveStreamId: liveStreamId,
      },
      { withToken: true },
    );
  };

  if (dto.SupportsDirectPlay) {
    method = 'directPlay';
    url = staticUrl();
  } else if (dto.SupportsDirectStream && !dto.TranscodingUrl) {
    method = 'directStream';
    url = staticUrl();
  } else if (dto.TranscodingUrl) {
    params = queryParams(dto.TranscodingUrl);
    reasons = parseReasons(params);
    method = 'transcode'; // refined below once the streams are known
    url = absoluteUrl(api, dto.TranscodingUrl);
    protocol = dto.TranscodingSubProtocol === 'hls' ? 'hls' : 'http';
    container = dto.TranscodingContainer ?? undefined;
  } else {
    throw new PlaybackError('NoCompatibleStream', 'No playable stream for this device');
  }

  const urlAudioIndex = params ? Number(params.get('audiostreamindex') ?? NaN) : NaN;
  const audioIndex = Number.isInteger(urlAudioIndex)
    ? urlAudioIndex
    : (request.audioStreamIndex ?? mediaSource.defaultAudioStreamIndex);
  const audioStream = streams.find((s) => s.type === 'audio' && s.index === audioIndex);
  const subtitleIndex = request.subtitleStreamIndex ?? mediaSource.defaultSubtitleStreamIndex;
  const subtitleStream =
    subtitleIndex !== undefined && subtitleIndex >= 0
      ? streams.find((s) => s.type === 'subtitle' && s.index === subtitleIndex)
      : undefined;

  let isVideoDirect: boolean | undefined = true;
  let isAudioDirect: boolean | undefined = true;
  let subtitleBurnedIn = false;
  if (params) {
    const video = streams.find((s) => s.type === 'video');
    isVideoDirect = videoCopyVerdict(params, video);
    isAudioDirect = audioStream ? audioCopyVerdict(params, audioStream) : undefined;
    // No audio track at all: nothing to re-encode.
    if (!streams.some((s) => s.type === 'audio')) isAudioDirect = true;
    // The server copies both streams: a remux, reported as DirectStream.
    if (isVideoDirect === true && isAudioDirect === true) method = 'directStream';
    const burnIndex = Number(params.get('subtitlestreamindex') ?? NaN);
    subtitleBurnedIn =
      Number.isInteger(burnIndex) &&
      burnIndex >= 0 &&
      params.get('subtitlemethod')?.toLowerCase() === 'encode';
  }

  const burnInSubtitleIndexes = streams
    .filter((s) => s.type === 'subtitle' && s.deliveryMethod === 'Encode')
    .map((s) => s.index);

  const externalSubtitles: ExternalSubtitle[] = [];
  for (const stream of dto.MediaStreams ?? []) {
    if (stream.Type !== 'Subtitle' || stream.DeliveryMethod !== 'External' || !stream.DeliveryUrl) {
      continue;
    }
    const subtitleUrl = stream.IsExternalUrl
      ? stream.DeliveryUrl
      : absoluteUrl(api, stream.DeliveryUrl);
    externalSubtitles.push({
      index: stream.Index ?? -1,
      url: subtitleUrl,
      format: extensionOf(subtitleUrl),
      language: stream.Language ?? undefined,
      title: stream.Title ?? undefined,
      displayTitle: stream.DisplayTitle ?? undefined,
      isDefault: stream.IsDefault ?? false,
      isForced: stream.IsForced ?? false,
      isHearingImpaired: stream.IsHearingImpaired ?? false,
    });
  }

  return {
    itemId,
    method,
    url,
    protocol,
    container,
    mediaSource,
    playSessionId,
    liveStreamId,
    transcodeReasons: reasons,
    isVideoDirect,
    isAudioDirect,
    audioStream,
    subtitleStream,
    subtitleBurnedIn,
    burnInSubtitleIndexes,
    externalSubtitles,
    startSeconds: request.startSeconds ?? 0,
  };
}
