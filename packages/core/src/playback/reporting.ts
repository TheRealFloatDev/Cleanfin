import type {
  PlaybackProgressInfo,
  PlaybackStartInfo,
  PlaybackStopInfo,
  PlayMethod,
} from '../api/dto';
import type { FetchFn } from '../http/client';
import { HttpError, NetworkError } from '../http/errors';
import type { UserSession } from '../session';
import { secondsToTicks } from '../util/ticks';
import type { PlaybackMethod, PlaybackPlan } from './playback-info';

/** Player state reported to the server. */
export interface PlaybackState {
  readonly itemId: string;
  readonly mediaSourceId?: string | undefined;
  readonly playSessionId?: string | undefined;
  readonly liveStreamId?: string | undefined;
  readonly method: PlaybackMethod;
  readonly positionSeconds: number;
  readonly isPaused?: boolean | undefined;
  readonly isMuted?: boolean | undefined;
  /** 0–100. */
  readonly volumeLevel?: number | undefined;
  readonly audioStreamIndex?: number | undefined;
  /** `-1` or `undefined` for no subtitles. */
  readonly subtitleStreamIndex?: number | undefined;
  readonly canSeek?: boolean | undefined;
}

const PLAY_METHODS: Record<PlaybackMethod, PlayMethod> = {
  directPlay: 'DirectPlay',
  directStream: 'DirectStream',
  transcode: 'Transcode',
};

/** Initial {@link PlaybackState} for a plan (position = the plan's start). */
export function playbackStateFromPlan(plan: PlaybackPlan): PlaybackState {
  return {
    itemId: plan.itemId,
    mediaSourceId: plan.mediaSource.id,
    playSessionId: plan.playSessionId,
    liveStreamId: plan.liveStreamId,
    method: plan.method,
    positionSeconds: plan.startSeconds,
    audioStreamIndex: plan.audioStream?.index,
    subtitleStreamIndex: plan.subtitleStream?.index ?? -1,
    canSeek: true,
  };
}

function toProgressInfo(state: PlaybackState): PlaybackStartInfo & PlaybackProgressInfo {
  return {
    ItemId: state.itemId,
    MediaSourceId: state.mediaSourceId ?? null,
    PlaySessionId: state.playSessionId ?? null,
    LiveStreamId: state.liveStreamId ?? null,
    PlayMethod: PLAY_METHODS[state.method],
    PositionTicks: secondsToTicks(state.positionSeconds),
    IsPaused: state.isPaused ?? false,
    IsMuted: state.isMuted ?? false,
    VolumeLevel: state.volumeLevel ?? null,
    AudioStreamIndex: state.audioStreamIndex ?? null,
    SubtitleStreamIndex: state.subtitleStreamIndex ?? -1,
    CanSeek: state.canSeek ?? true,
  };
}

/** Reports the start of playback (`POST /Sessions/Playing`). */
export async function reportPlaybackStart(
  session: UserSession,
  state: PlaybackState,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  await session.api.post<undefined>('/Sessions/Playing', {
    body: toProgressInfo(state),
    signal: options.signal,
  });
}

/** Reports position/pause state (`POST /Sessions/Playing/Progress`); call every ~10 s and on changes. */
export async function reportPlaybackProgress(
  session: UserSession,
  state: PlaybackState,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  await session.api.post<undefined>('/Sessions/Playing/Progress', {
    body: toProgressInfo(state),
    signal: options.signal,
  });
}

/**
 * Reports the end of playback (`POST /Sessions/Playing/Stopped`); the server
 * stores the resume position and marks the item watched near the end.
 *
 * With `keepalive: true` the request is sent as a `fetch(…, { keepalive: true })`
 * (outside the client's queue and timeout), so the browser completes it even
 * when the page is closed right after (app exit, `pagehide`). Errors are the
 * client's: `NetworkError` when it could not be sent, `HttpError` for a status.
 */
export async function reportPlaybackStopped(
  session: UserSession,
  state: Pick<
    PlaybackState,
    'itemId' | 'mediaSourceId' | 'playSessionId' | 'liveStreamId' | 'positionSeconds'
  > & { failed?: boolean },
  options: { signal?: AbortSignal; keepalive?: boolean; fetch?: FetchFn | undefined } = {},
): Promise<void> {
  const body: PlaybackStopInfo = {
    ItemId: state.itemId,
    MediaSourceId: state.mediaSourceId ?? null,
    PlaySessionId: state.playSessionId ?? null,
    LiveStreamId: state.liveStreamId ?? null,
    PositionTicks: secondsToTicks(state.positionSeconds),
    Failed: state.failed ?? false,
  };
  if (options.keepalive !== true) {
    await session.api.post<undefined>('/Sessions/Playing/Stopped', {
      body,
      signal: options.signal,
    });
    return;
  }
  const url = session.api.url('/Sessions/Playing/Stopped');
  const doFetch: FetchFn = options.fetch ?? ((input, init) => fetch(input, init));
  let response: Response;
  try {
    response = await doFetch(url, {
      method: 'POST',
      keepalive: true,
      headers: {
        Accept: 'application/json',
        Authorization: session.api.authorizationHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: options.signal,
    });
  } catch (error) {
    throw new NetworkError('Could not send the stop report', { url, cause: error });
  }
  if (!response.ok) throw new HttpError(response.status, url);
}

/**
 * Stops the server's transcode for this device / play session
 * (`DELETE /Videos/ActiveEncodings`), e.g. before switching audio tracks.
 */
export async function stopTranscoding(
  session: UserSession,
  playSessionId: string,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  await session.api.delete<undefined>('/Videos/ActiveEncodings', {
    query: { deviceId: session.api.device.deviceId, playSessionId },
    signal: options.signal,
  });
}

/**
 * Keeps a server-side transcode alive (`POST /Sessions/Playing/Ping`). The
 * server kills an HLS transcode about 60 s after the last ping / segment
 * request (`TranscodeManager.PingTimer`); `start`/`progress` reports ping
 * as well, so this is only needed while nothing is reported yet (a stream
 * loaded paused before its first `playing`).
 */
export async function pingPlaybackSession(
  session: UserSession,
  playSessionId: string,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  await session.api.post<undefined>('/Sessions/Playing/Ping', {
    query: { playSessionId },
    signal: options.signal,
  });
}
