import type { VideoErrorCode, VideoErrorEvent } from '@cleanfin/core';
// webOS builds (`vite build --mode webos`) alias this to `hls-stub.ts`: TVs use
// their native HLS pipeline and never construct hls.js.
import Hls from 'hls.js/dist/hls.light.mjs';
import { httpErrorDetails } from './media-errors';

/** One hls.js instance attached to a `<video>` element. */
export interface HlsEngine {
  destroy(): void;
  /**
   * The element reported a decode error: let hls.js rebuild its MediaSource.
   * Returns `false` when the recovery budget (shared with hls.js' own media
   * errors) is used up – then the caller reports the error.
   */
  recoverMediaError?(): boolean;
}

export interface HlsEngineCallbacks {
  /** A fatal error hls.js could not recover from (after its own retries). */
  onFatal(error: Omit<VideoErrorEvent, 'type'>): void;
  /** A fragment arrived (data is moving). */
  onProgress?(loadedBytes: number | undefined): void;
}

/** Creates hls.js instances; injectable so tests and webOS never touch hls.js. */
export interface HlsEngineFactory {
  /** Whether hls.js can run here (Media Source Extensions with H.264/AAC). */
  isSupported(): boolean;
  attach(
    video: HTMLVideoElement,
    url: string,
    startSeconds: number,
    callbacks: HlsEngineCallbacks,
  ): HlsEngine;
}

/**
 * hls.js buffer ahead (seconds). Must cover the largest "buffer after a stall"
 * target (`REBUFFER_OPTIONS`), or a hold could never complete in the browser.
 */
export const HLS_MAX_BUFFER_SECONDS = 60;
/**
 * hls.js buffer size limit (bytes; its default of 60 MB holds only ~6 s of a
 * 80 Mbit/s 4K stream): ~30 s at 40 Mbit/s.
 */
export const HLS_MAX_BUFFER_BYTES = 150 * 1000 * 1000;

/** How many times a media (decode) error is recovered before giving up – one budget for all paths. */
export const MEDIA_RECOVERIES = 2;

const UNSUPPORTED_DETAILS: ReadonlySet<string> = new Set([
  'manifestIncompatibleCodecsError',
  'bufferIncompatibleCodecsError',
  'bufferAddCodecError',
]);

/** The fields of an hls.js `ERROR` event this adapter reads. */
export interface HlsErrorData {
  readonly type: string;
  readonly details: string;
  readonly fatal: boolean;
  readonly reason?: string | undefined;
  readonly response?: { readonly code?: number | undefined } | undefined;
}

/**
 * Maps a fatal hls.js error to the backend error (`network` with the HTTP
 * status of `response.code`; 0 = no answer / timeout → transient).
 */
export function hlsFatalError(
  data: HlsErrorData,
  types: { readonly NETWORK_ERROR: string; readonly MEDIA_ERROR: string },
): Omit<VideoErrorEvent, 'type'> {
  const status = data.response?.code;
  const detail = `hls.js ${data.type}: ${data.details}${data.reason ? ` (${data.reason})` : ''}${
    status ? ` HTTP ${String(status)}` : ''
  }`;
  if (UNSUPPORTED_DETAILS.has(data.details)) return { code: 'notSupported', detail, fatal: true };
  if (data.type === types.NETWORK_ERROR) {
    return { code: 'network', detail, ...httpErrorDetails(status) };
  }
  const code: VideoErrorCode = data.type === types.MEDIA_ERROR ? 'decode' : 'unknown';
  return { code, detail };
}

/**
 * hls.js (light build) for browsers without native HLS. Jellyfin's HLS
 * playlists span the whole item, so seeking is native on the element. This
 * engine is the only owner of media-error recovery (its own errors and the
 * element's decode errors share one budget).
 */
export const hlsJsFactory: HlsEngineFactory = {
  isSupported: () => Hls.isSupported(),
  attach(video, url, startSeconds, callbacks) {
    const hls = new Hls({
      startPosition: startSeconds > 0 ? startSeconds : -1,
      // Transcodes need time for the first segments.
      manifestLoadingTimeOut: 20_000,
      fragLoadingTimeOut: 40_000,
      // Keep memory bounded: 30 s behind, up to 60 s ahead.
      backBufferLength: 30,
      maxBufferLength: HLS_MAX_BUFFER_SECONDS,
      maxBufferSize: HLS_MAX_BUFFER_BYTES,
      enableWorker: true,
      lowLatencyMode: false,
    });
    let mediaRecoveries = 0;
    let destroyed = false;
    const recover = (): boolean => {
      if (destroyed || mediaRecoveries >= MEDIA_RECOVERIES) return false;
      // hls.js' documented recovery: recover, then swap the audio codec and recover again.
      if (mediaRecoveries === 1) hls.swapAudioCodec();
      mediaRecoveries++;
      hls.recoverMediaError();
      return true;
    };
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (destroyed || !data.fatal) return;
      if (
        data.type === Hls.ErrorTypes.MEDIA_ERROR &&
        !UNSUPPORTED_DETAILS.has(data.details) &&
        recover()
      ) {
        return;
      }
      callbacks.onFatal(hlsFatalError(data, Hls.ErrorTypes));
    });
    hls.on(Hls.Events.FRAG_LOADED, (_event, data) => {
      if (destroyed) return;
      callbacks.onProgress?.(data.frag.stats.loaded || undefined);
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    return {
      destroy() {
        if (destroyed) return;
        destroyed = true;
        hls.destroy();
      },
      recoverMediaError: recover,
    };
  },
};
