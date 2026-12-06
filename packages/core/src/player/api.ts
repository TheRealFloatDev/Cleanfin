import type { FetchFn } from '../http/client';
import { AbortedError, HttpError, NetworkError } from '../http/errors';
import { getItem } from '../library/queries';
import type { MediaItem } from '../library/types';
import { getEpisodeAfter, type NextEpisodeOptions } from '../playback/next-up';
import {
  getPlaybackInfo,
  type PlaybackInfoOptions,
  type PlaybackPlan,
} from '../playback/playback-info';
import {
  reportPlaybackProgress,
  reportPlaybackStart,
  reportPlaybackStopped,
  pingPlaybackSession,
  stopTranscoding,
  type PlaybackState,
} from '../playback/reporting';
import { getMediaSegments, type MediaSegment } from '../playback/segments';
import type { UserSession } from '../session';

/**
 * The server calls the player controller makes. {@link createPlayerApi}
 * implements it on a {@link UserSession}; tests (or a caching layer) can
 * substitute any method.
 */
export interface PlayerApi {
  getItem(itemId: string, signal: AbortSignal): Promise<MediaItem>;
  getPlaybackInfo(itemId: string, options: PlaybackInfoOptions): Promise<PlaybackPlan>;
  getMediaSegments(itemId: string, signal: AbortSignal): Promise<MediaSegment[]>;
  getEpisodeAfter(
    episode: MediaItem,
    options: NextEpisodeOptions & { signal: AbortSignal },
  ): Promise<MediaItem | undefined>;
  reportStart(state: PlaybackState): Promise<void>;
  reportProgress(state: PlaybackState): Promise<void>;
  /** Stop report; the default sends it as a keepalive request (survives the page closing). */
  reportStopped(state: PlaybackState & { failed?: boolean }): Promise<void>;
  stopTranscoding(playSessionId: string): Promise<void>;
  /**
   * Keeps a transcode alive before playback is reported
   * (`POST /Sessions/Playing/Ping`). Optional: without it, nothing is pinged.
   */
  pingSession?(playSessionId: string): Promise<void>;
  /** Downloads a text resource (WebVTT subtitles; the URL already carries the token). */
  fetchText(url: string, signal: AbortSignal): Promise<string>;
}

/** {@link PlayerApi} on a user session. `fetch` is used for subtitle files and keepalive stop reports. */
export function createPlayerApi(
  session: UserSession,
  options: { fetch?: FetchFn | undefined } = {},
): PlayerApi {
  const doFetch: FetchFn = options.fetch ?? ((input, init) => fetch(input, init));
  return {
    getItem: (itemId, signal) => getItem(session, itemId, { signal }),
    getPlaybackInfo: (itemId, playbackOptions) => getPlaybackInfo(session, itemId, playbackOptions),
    getMediaSegments: (itemId, signal) => getMediaSegments(session, itemId, { signal }),
    getEpisodeAfter: (episode, nextOptions) => getEpisodeAfter(session, episode, nextOptions),
    reportStart: (state) => reportPlaybackStart(session, state),
    reportProgress: (state) => reportPlaybackProgress(session, state),
    reportStopped: (state) =>
      reportPlaybackStopped(session, state, { keepalive: true, fetch: options.fetch }),
    stopTranscoding: (playSessionId) => stopTranscoding(session, playSessionId),
    pingSession: (playSessionId) => pingPlaybackSession(session, playSessionId),
    async fetchText(url, signal) {
      let response: Response;
      try {
        response = await doFetch(url, { signal });
      } catch (error) {
        if (signal.aborted) throw new AbortedError();
        throw new NetworkError('Could not load the subtitle file', { url, cause: error });
      }
      if (!response.ok) throw new HttpError(response.status, url);
      return response.text();
    },
  };
}
