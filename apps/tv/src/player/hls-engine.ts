import type { VideoErrorCode } from '@cleanfin/core';
import Hls from 'hls.js/dist/hls.light.mjs';

/** One hls.js instance attached to a `<video>` element. */
export interface HlsEngine {
  destroy(): void;
  /** Rebuilds the MediaSource after a decode error of the element (hls.js recovery). */
  recoverMediaError?(): void;
}

export interface HlsEngineCallbacks {
  /** A fatal error hls.js could not recover from (after its own retries). */
  onFatal(code: VideoErrorCode, detail: string): void;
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

/** How many times a fatal media (decode) error is recovered before giving up. */
const MEDIA_RECOVERIES = 2;

const UNSUPPORTED_DETAILS: ReadonlySet<string> = new Set([
  'manifestIncompatibleCodecsError',
  'bufferIncompatibleCodecsError',
  'bufferAddCodecError',
]);

/**
 * hls.js (light build) for browsers without native HLS. Jellyfin's HLS
 * playlists span the whole item, so seeking is native on the element.
 */
export const hlsJsFactory: HlsEngineFactory = {
  isSupported: () => Hls.isSupported(),
  attach(video, url, startSeconds, callbacks) {
    const hls = new Hls({
      startPosition: startSeconds > 0 ? startSeconds : -1,
      // Transcodes need time for the first segments.
      manifestLoadingTimeOut: 20_000,
      fragLoadingTimeOut: 40_000,
      // Keep memory flat: 30 s behind, 60 s ahead.
      backBufferLength: 30,
      maxBufferLength: 60,
      enableWorker: true,
      lowLatencyMode: false,
    });
    let mediaRecoveries = 0;
    let destroyed = false;
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (destroyed || !data.fatal) return;
      const detail = `hls.js ${data.type}: ${data.details}${data.reason ? ` (${data.reason})` : ''}`;
      if (UNSUPPORTED_DETAILS.has(data.details)) {
        callbacks.onFatal('notSupported', detail);
        return;
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < MEDIA_RECOVERIES) {
        // hls.js' documented recovery: recover, then swap the audio codec and recover again.
        if (mediaRecoveries === 1) hls.swapAudioCodec();
        mediaRecoveries++;
        hls.recoverMediaError();
        return;
      }
      const code: VideoErrorCode =
        data.type === Hls.ErrorTypes.NETWORK_ERROR
          ? 'network'
          : data.type === Hls.ErrorTypes.MEDIA_ERROR
            ? 'decode'
            : 'unknown';
      callbacks.onFatal(code, detail);
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    return {
      destroy() {
        if (destroyed) return;
        destroyed = true;
        hls.destroy();
      },
      recoverMediaError() {
        if (!destroyed) hls.recoverMediaError();
      },
    };
  },
};
