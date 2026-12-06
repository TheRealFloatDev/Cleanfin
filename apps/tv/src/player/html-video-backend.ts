import type { VideoBackend, VideoBackendEvent, VideoErrorCode, VideoSource } from '@cleanfin/core';
import type { HlsEngine, HlsEngineFactory } from './hls-engine';

/** How the current source is played. */
export type PlaybackEngine = 'file' | 'native-hls' | 'hls.js';

export interface HtmlVideoBackendOptions {
  /** Platform the app runs on (webOS/Tizen always use their native HLS pipeline). */
  readonly platformId?: 'browser' | 'webos' | 'tizen';
  /**
   * HLS engine. `auto` (default): native on TVs; in browsers hls.js where
   * Media Source Extensions work, else native (Safari) – desktop Chromium
   * reports `maybe` for its new native HLS, hls.js is the proven path there.
   */
  readonly hls?: 'auto' | 'native' | 'hlsjs';
  /** hls.js factory; `null` = never use hls.js. */
  readonly hlsFactory?: HlsEngineFactory | null;
  /**
   * webOS: pass the start position to the media pipeline as documented
   * `mediaOption` (`option.transmission.playTime.start`) on a `<source>`, so
   * the TV starts there instead of preloading the beginning. The backend still
   * verifies the position after `loadedmetadata`. Default: on for webOS.
   */
  readonly webosMediaOption?: boolean;
  /** Interval of the stall check while playing (ms). Default 2000. */
  readonly stallCheckMs?: number;
  /** No progress for this long while it should play → fatal `network` error. Default 30000. */
  readonly stallErrorMs?: number;
  /** Timers and clock (tests). */
  readonly timers?: {
    setTimeout(callback: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    now(): number;
  };
}

/** The `<video>` adapter: a core `VideoBackend` plus diagnostics for the stats overlay. */
export interface HtmlVideoBackend extends VideoBackend {
  readonly element: HTMLVideoElement;
  /** Engine of the current source (`undefined` when nothing is loaded). */
  engine(): PlaybackEngine | undefined;
}

/** `HTMLMediaElement.readyState` values. */
const HAVE_CURRENT_DATA = 2;
const HAVE_FUTURE_DATA = 3;

const HLS_MIME = 'application/vnd.apple.mpegurl';

interface AudioTrackLike {
  enabled: boolean;
}
interface AudioTrackListLike {
  readonly length: number;
  readonly [index: number]: AudioTrackLike | undefined;
}

interface Current {
  readonly gen: number;
  readonly engine: PlaybackEngine;
  readonly startSeconds: number;
  hls: HlsEngine | undefined;
  /** At `startSeconds` (or no start position needed). */
  positioned: boolean;
  /** The backend's own seek to `startSeconds` is in flight. */
  initialSeek: boolean;
  /** `loaded` was emitted. */
  loaded: boolean;
  /** A `seek()` from the controller is in flight. */
  userSeek: boolean;
  /** A synthetic `waiting` was emitted by the stall check. */
  stalled: boolean;
  lastTime: number;
  lastProgressAt: number;
  mediaRecoveries: number;
  /** `play()` was refused (autoplay policy) before `loaded`: report `paused` after it. */
  autoplayBlocked: boolean;
}

const MEDIA_ERROR_CODES: Readonly<Record<number, VideoErrorCode>> = {
  2: 'network', // MEDIA_ERR_NETWORK
  3: 'decode', // MEDIA_ERR_DECODE
  4: 'notSupported', // MEDIA_ERR_SRC_NOT_SUPPORTED
};

/** Maps a `MediaError` to the backend error code. */
export function classifyMediaError(error: { code: number } | null | undefined): VideoErrorCode {
  return (error && MEDIA_ERROR_CODES[error.code]) ?? 'unknown';
}

/** End of the buffered range that contains `position` (= position if none). */
export function bufferedEnd(buffered: TimeRanges | undefined, position: number): number {
  if (!buffered) return position;
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i);
    const end = buffered.end(i);
    // Small tolerance: after a seek the position can sit just before the range.
    if (position >= start - 0.25 && position <= end) return Math.max(position, end);
  }
  return position;
}

/** The `type` attribute with a webOS `mediaOption` carrying the start position. */
export function webosMediaOptionType(mimeType: string, startSeconds: number): string {
  const options = {
    option: { transmission: { playTime: { start: Math.round(startSeconds * 1000) } } },
  };
  return `${mimeType};mediaOption=${encodeURI(JSON.stringify(options))}`;
}

const defaultTimers = {
  setTimeout: (callback: () => void, ms: number): unknown => window.setTimeout(callback, ms),
  clearTimeout: (handle: unknown): void => {
    window.clearTimeout(handle as number);
  },
  now: (): number => Date.now(),
};

const MEDIA_EVENTS = [
  'loadedmetadata',
  'loadeddata',
  'canplay',
  'playing',
  'pause',
  'waiting',
  'stalled',
  'seeked',
  'timeupdate',
  'ended',
  'error',
] as const;

/**
 * `VideoBackend` on an HTML5 `<video>` element (see the contract in
 * `@cleanfin/core`, "VideoBackend"). Direct files via `src`, HLS natively
 * (webOS) or with hls.js. Events of a replaced source are never emitted: the
 * per-load state is dropped in `load()`/`unload()` (and the media element
 * load algorithm discards its queued events), asynchronous callbacks check a
 * load counter.
 */
export function createHtmlVideoBackend(
  video: HTMLVideoElement,
  options: HtmlVideoBackendOptions = {},
): HtmlVideoBackend {
  const timers = options.timers ?? defaultTimers;
  const stallCheckMs = options.stallCheckMs ?? 2000;
  const stallErrorMs = options.stallErrorMs ?? 30_000;
  const platformId = options.platformId ?? 'browser';
  const useMediaOption = options.webosMediaOption ?? platformId === 'webos';
  const listeners = new Set<(event: VideoBackendEvent) => void>();
  let current: Current | undefined;
  let gen = 0;
  let destroyed = false;
  let stallTimer: unknown;

  const emit = (event: VideoBackendEvent): void => {
    for (const listener of [...listeners]) listener(event);
  };

  /** Emits later (for events that could otherwise come from inside a method call). */
  const emitLater = (forGen: number, event: VideoBackendEvent): void => {
    void Promise.resolve().then(() => {
      if (!destroyed && current?.gen === forGen) emit(event);
    });
  };

  // ---------------------------------------------------------------- stall check

  const stopStallCheck = (): void => {
    if (stallTimer !== undefined) timers.clearTimeout(stallTimer);
    stallTimer = undefined;
  };

  const checkStall = (): void => {
    stallTimer = undefined;
    const cur = current;
    if (!cur?.loaded || video.paused || video.ended) return;
    const now = timers.now();
    const time = video.currentTime;
    if (video.seeking) {
      cur.lastProgressAt = now;
    } else if (time !== cur.lastTime) {
      cur.lastTime = time;
      cur.lastProgressAt = now;
      if (cur.stalled) {
        cur.stalled = false;
        emit({ type: 'playing' });
      }
    } else {
      const idle = now - cur.lastProgressAt;
      if (idle >= stallErrorMs) {
        fail(cur, 'network', `No playback progress for ${String(Math.round(idle / 1000))} s`);
        return;
      }
      if (idle >= stallCheckMs && !cur.stalled) {
        cur.stalled = true;
        emit({ type: 'waiting' });
      }
    }
    stallTimer = timers.setTimeout(checkStall, stallCheckMs);
  };

  const startStallCheck = (cur: Current): void => {
    cur.lastTime = video.currentTime;
    cur.lastProgressAt = timers.now();
    cur.stalled = false;
    if (stallTimer === undefined) stallTimer = timers.setTimeout(checkStall, stallCheckMs);
  };

  // ---------------------------------------------------------------- helpers

  const fail = (cur: Current, code: VideoErrorCode, detail: string): void => {
    if (current !== cur) return;
    stopStallCheck();
    emit({ type: 'error', code, detail });
  };

  const tryLoaded = (cur: Current): void => {
    if (cur.loaded || !cur.positioned || video.readyState < HAVE_CURRENT_DATA) return;
    cur.loaded = true;
    emit({ type: 'loaded', durationSeconds: video.duration });
    if (cur.autoplayBlocked && video.paused) emit({ type: 'paused' });
  };

  const chooseHlsEngine = (): PlaybackEngine | undefined => {
    const factory = options.hlsFactory;
    const native = video.canPlayType(HLS_MIME) !== '';
    const hlsJs = factory?.isSupported() === true;
    const mode = options.hls ?? 'auto';
    if (mode === 'native') return native ? 'native-hls' : hlsJs ? 'hls.js' : undefined;
    if (mode === 'hlsjs') return hlsJs ? 'hls.js' : native ? 'native-hls' : undefined;
    // TVs play HLS in their own pipeline (webOS even when canPlayType is shy).
    if (platformId !== 'browser') return 'native-hls';
    if (hlsJs) return 'hls.js';
    return native ? 'native-hls' : undefined;
  };

  const removeSources = (): void => {
    const sources = video.querySelectorAll('source');
    for (const source of sources) source.remove();
  };

  /** Stops the current source and releases decoder and network. */
  const detach = (): void => {
    stopStallCheck();
    const cur = current;
    current = undefined;
    if (!cur) return;
    cur.hls?.destroy();
    try {
      video.pause();
    } catch {
      // Not loaded yet.
    }
    video.removeAttribute('src');
    removeSources();
    // An empty load() tears down the (hardware) pipeline – webOS needs this
    // before the next stream can start.
    try {
      video.load();
    } catch {
      // jsdom / exotic platforms.
    }
  };

  // ---------------------------------------------------------------- DOM events

  const handlers: Record<(typeof MEDIA_EVENTS)[number], () => void> = {
    loadedmetadata: () => {
      const cur = current;
      if (!cur || cur.positioned || cur.initialSeek) return;
      if (cur.startSeconds > 0 && Math.abs(video.currentTime - cur.startSeconds) > 0.5) {
        cur.initialSeek = true;
        video.currentTime = cur.startSeconds;
        return;
      }
      cur.positioned = true;
      tryLoaded(cur);
    },
    loadeddata: () => {
      if (current) tryLoaded(current);
    },
    canplay: () => {
      if (current) tryLoaded(current);
    },
    playing: () => {
      const cur = current;
      if (!cur?.loaded) return;
      emit({ type: 'playing' });
      startStallCheck(cur);
    },
    pause: () => {
      const cur = current;
      if (!cur?.loaded || video.ended) return;
      stopStallCheck();
      emit({ type: 'paused' });
    },
    waiting: () => {
      if (!current?.loaded || video.paused) return;
      emit({ type: 'waiting' });
    },
    stalled: () => {
      // `stalled` only means the download idles; it matters when data is missing.
      if (!current?.loaded || video.paused || video.readyState >= HAVE_FUTURE_DATA) return;
      emit({ type: 'waiting' });
    },
    seeked: () => {
      const cur = current;
      if (!cur || video.seeking) return; // another seek follows: the last one wins
      if (cur.initialSeek) {
        cur.initialSeek = false;
        cur.positioned = true;
        tryLoaded(cur);
        return;
      }
      if (!cur.userSeek) return;
      cur.userSeek = false;
      cur.lastProgressAt = timers.now();
      emit({ type: 'seeked', positionSeconds: video.currentTime });
    },
    timeupdate: () => {
      const cur = current;
      if (!cur?.loaded || cur.initialSeek) return;
      const position = video.currentTime;
      emit({
        type: 'timeupdate',
        positionSeconds: position,
        bufferedSeconds: bufferedEnd(video.buffered, position),
      });
    },
    ended: () => {
      if (!current?.loaded) return;
      stopStallCheck();
      emit({ type: 'ended' });
    },
    error: () => {
      const cur = current;
      const error = video.error;
      if (!cur || !error) return;
      const code = classifyMediaError(error);
      // hls.js can rebuild its MediaSource after a decode error (jellyfin-web does the same).
      if (code === 'decode' && cur.hls?.recoverMediaError && cur.mediaRecoveries < 2) {
        cur.mediaRecoveries++;
        cur.hls.recoverMediaError();
        return;
      }
      const message = error.message ? `: ${error.message}` : '';
      fail(cur, code, `MediaError ${String(error.code)}${message}`);
    },
  };

  for (const name of MEDIA_EVENTS) video.addEventListener(name, handlers[name]);

  // ---------------------------------------------------------------- commands

  const backend: HtmlVideoBackend = {
    element: video,
    engine: () => current?.engine,

    load(source: VideoSource) {
      if (destroyed) return;
      detach();
      const loadGen = ++gen;
      const engine = source.kind === 'hls' ? chooseHlsEngine() : 'file';
      const startSeconds = Math.max(0, source.startSeconds);
      const cur: Current = {
        gen: loadGen,
        engine: engine ?? 'native-hls',
        startSeconds,
        hls: undefined,
        positioned: startSeconds <= 0,
        initialSeek: false,
        loaded: false,
        userSeek: false,
        stalled: false,
        lastTime: 0,
        lastProgressAt: 0,
        mediaRecoveries: 0,
        autoplayBlocked: false,
      };
      current = cur;
      video.autoplay = false;
      video.preload = 'auto';
      if (engine === undefined) {
        emitLater(loadGen, {
          type: 'error',
          code: 'notSupported',
          detail: 'HLS is not supported (no native HLS, no Media Source Extensions)',
        });
        return;
      }
      if (engine === 'hls.js' && options.hlsFactory) {
        cur.hls = options.hlsFactory.attach(video, source.url, startSeconds, {
          onFatal: (code, detail) => {
            if (current !== cur) return;
            void Promise.resolve().then(() => {
              fail(cur, code, detail);
            });
          },
        });
        return;
      }
      const mime = source.mimeType;
      if (
        engine === 'file' &&
        useMediaOption &&
        startSeconds > 0 &&
        mime !== undefined &&
        video.canPlayType(mime) !== ''
      ) {
        const element = video.ownerDocument.createElement('source');
        element.setAttribute('src', source.url);
        element.setAttribute('type', webosMediaOptionType(mime, startSeconds));
        video.appendChild(element);
        video.load();
        return;
      }
      video.src = source.url;
    },

    unload() {
      detach();
      gen++;
    },

    play() {
      const cur = current;
      if (!cur || destroyed) return;
      let result: Promise<void> | undefined;
      try {
        result = video.play();
      } catch {
        return; // old engines without a promise: the element events report the outcome
      }
      // `undefined` on old engines (typed as a promise).
      (result as Promise<void> | undefined)?.catch((error: unknown) => {
        if (current !== cur) return;
        const name = error instanceof Error || error instanceof DOMException ? error.name : '';
        if (name !== 'NotAllowedError') return;
        // Autoplay policy: report paused so the UI shows the OSD with "play".
        if (cur.loaded) emit({ type: 'paused' });
        else cur.autoplayBlocked = true;
      });
    },

    pause() {
      if (!current) return;
      video.pause();
    },

    seek(seconds: number) {
      const cur = current;
      if (!cur || !Number.isFinite(seconds)) return;
      cur.userSeek = true;
      video.currentTime = Math.max(0, seconds);
    },

    setRate(rate: number) {
      if (!(rate > 0) || !Number.isFinite(rate)) return;
      video.playbackRate = rate;
    },

    setAudioTrack(position: number) {
      const cur = current;
      if (cur?.engine !== 'file') return false;
      const tracks = (video as unknown as { audioTracks?: AudioTrackListLike }).audioTracks;
      if (!tracks || position < 0 || position >= tracks.length) return false;
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (track) track.enabled = i === position;
      }
      return true;
    },

    get currentTime() {
      return video.currentTime;
    },

    get duration() {
      const d = video.duration;
      return typeof d === 'number' ? d : NaN;
    },

    subscribe(listener) {
      if (destroyed) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    destroy() {
      if (destroyed) return;
      detach();
      gen++;
      destroyed = true;
      for (const name of MEDIA_EVENTS) video.removeEventListener(name, handlers[name]);
      listeners.clear();
    },
  };
  return backend;
}
