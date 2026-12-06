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
  /** Absolute media URL (includes `api_key` where needed). */
  readonly url: string;
  /** `hls` → an m3u8 playlist; `http` → a progressive file. */
  readonly protocol: 'http' | 'hls';
  /** Container of what `url` returns, e.g. `mp4`, `mkv`, `ts`. */
  readonly container?: string;
  readonly mediaSource: MediaSource;
  readonly playSessionId?: string;
  readonly liveStreamId?: string;
  /** Why the server does not direct-play (empty for direct play). */
  readonly transcodeReasons: readonly TranscodeReason[];
  /** Whether the video is passed through unchanged (direct play / remux). */
  readonly isVideoDirect: boolean;
  /** Whether the audio is passed through unchanged. */
  readonly isAudioDirect: boolean;
  readonly audioStream?: MediaStream;
  /** Selected subtitle, if any. */
  readonly subtitleStream?: MediaStream;
  /** `true` if the selected subtitle is burned into the video. */
  readonly subtitleBurnedIn: boolean;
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
  /** Subtitle stream index; `-1` disables subtitles. */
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
  const body: PlaybackInfoDto = {
    UserId: session.userId,
    DeviceProfile: options.deviceProfile,
    MaxStreamingBitrate:
      options.maxStreamingBitrate ?? options.deviceProfile.MaxStreamingBitrate ?? null,
    StartTimeTicks: secondsToTicks(startSeconds),
    AudioStreamIndex: options.audioStreamIndex ?? null,
    SubtitleStreamIndex: options.subtitleStreamIndex ?? null,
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
    subtitleStreamIndex: options.subtitleStreamIndex,
    startSeconds,
  });
}

const VIDEO_REASONS: readonly TranscodeReason[] = [
  'VideoCodecNotSupported',
  'VideoProfileNotSupported',
  'VideoLevelNotSupported',
  'VideoResolutionNotSupported',
  'VideoBitDepthNotSupported',
  'VideoFramerateNotSupported',
  'RefFramesNotSupported',
  'AnamorphicVideoNotSupported',
  'InterlacedVideoNotSupported',
  'VideoBitrateNotSupported',
  'ContainerBitrateExceedsLimit',
  'UnknownVideoStreamInfo',
  'VideoRangeTypeNotSupported',
  'VideoCodecTagNotSupported',
  'SubtitleCodecNotSupported',
];

const AUDIO_REASONS: readonly TranscodeReason[] = [
  'AudioCodecNotSupported',
  'AudioIsExternal',
  'SecondaryAudioNotSupported',
  'AudioChannelsNotSupported',
  'AudioProfileNotSupported',
  'AudioSampleRateNotSupported',
  'AudioBitDepthNotSupported',
  'AudioBitrateNotSupported',
  'UnknownAudioStreamInfo',
];

const isVideoDirect = (reasons: readonly TranscodeReason[]): boolean =>
  !reasons.some((r) => VIDEO_REASONS.includes(r));
const isAudioDirect = (reasons: readonly TranscodeReason[]): boolean =>
  !reasons.some((r) => AUDIO_REASONS.includes(r));

function parseReasons(url: string): TranscodeReason[] {
  const match = /[?&]TranscodeReasons=([^&]*)/i.exec(url);
  if (!match?.[1]) return [];
  return decodeURIComponent(match[1])
    .split(',')
    .filter((r) => r !== '') as TranscodeReason[];
}

function hasTokenParam(url: string): boolean {
  return /[?&](api_key|ApiKey)=/i.test(url);
}

/** Turns a server-relative URL into an absolute one carrying the token. */
function absoluteUrl(api: ApiClient, relative: string): string {
  const absolute = /^https?:\/\//i.test(relative)
    ? relative
    : `${api.address}${relative.startsWith('/') ? '' : '/'}${relative}`;
  if (!api.accessToken || hasTokenParam(absolute) || !absolute.startsWith(api.address)) {
    return absolute;
  }
  return `${absolute}${absolute.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(api.accessToken)}`;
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

  let method: PlaybackMethod;
  let url: string;
  let protocol: 'http' | 'hls' = 'http';
  let container: string | undefined;
  let reasons: TranscodeReason[] = [];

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
    reasons = parseReasons(dto.TranscodingUrl);
    // Only container-level reasons (e.g. `ContainerNotSupported`, or
    // `DirectPlayError` as 10.11+/12.x report it): the server remuxes and
    // copies both streams.
    method = isVideoDirect(reasons) && isAudioDirect(reasons) ? 'directStream' : 'transcode';
    url = absoluteUrl(api, dto.TranscodingUrl);
    protocol = dto.TranscodingSubProtocol === 'hls' ? 'hls' : 'http';
    container = dto.TranscodingContainer ?? undefined;
  } else {
    throw new PlaybackError('NoCompatibleStream', 'No playable stream for this device');
  }

  const streams = mediaSource.streams;
  const audioIndex = request.audioStreamIndex ?? mediaSource.defaultAudioStreamIndex;
  const audioStream = streams.find((s) => s.type === 'audio' && s.index === audioIndex);
  const subtitleIndex = request.subtitleStreamIndex ?? mediaSource.defaultSubtitleStreamIndex;
  const subtitleStream =
    subtitleIndex !== undefined && subtitleIndex >= 0
      ? streams.find((s) => s.type === 'subtitle' && s.index === subtitleIndex)
      : undefined;
  const subtitleBurnedIn = subtitleStream?.deliveryMethod === 'Encode' && method !== 'directPlay';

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
    isVideoDirect: isVideoDirect(reasons),
    isAudioDirect: isAudioDirect(reasons),
    audioStream,
    subtitleStream,
    subtitleBurnedIn,
    externalSubtitles,
    startSeconds: request.startSeconds ?? 0,
  };
}
