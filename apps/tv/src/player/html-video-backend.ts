import {
  isStaleSeekPosition,
  sameLanguage,
  type AudioTrackHint,
  type BackendAudioTrack,
  type VideoBackend,
  type VideoBackendEvent,
  type VideoErrorCode,
  type VideoErrorEvent,
  type VideoSource,
} from '@cleanfin/core';
import type { HlsEngine, HlsEngineFactory } from './hls-engine';
import { classifyProbedFailure, createUrlProbe, type UrlProbe } from './media-errors';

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
  /**
   * Asks the server why a load failed (HTTP status). Default: `HEAD` with a
   * 4 s timeout (see `createUrlProbe`).
   */
  readonly probe?: UrlProbe;
  /** At most one `progress` event per this many ms. Default 500. */
  readonly progressThrottleMs?: number;
  /** How long to wait for the platform to confirm an audio track switch (ms). Default 2000. */
  readonly audioSwitchTimeoutMs?: number;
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

/** `AudioTrack` (webOS / Safari; Chromium only behind a flag). */
interface AudioTrackLike {
  enabled: boolean;
  readonly id?: string;
  readonly language?: string;
  readonly label?: string;
}
interface AudioTrackListLike {
  readonly length: number;
  readonly [index: number]: AudioTrackLike | undefined;
  addEventListener?(type: 'change', listener: () => void): void;
  removeEventListener?(type: 'change', listener: () => void): void;
}

interface Current {
  readonly gen: number;
  readonly engine: PlaybackEngine;
  readonly source: VideoSource;
  readonly startSeconds: number;
  hls: HlsEngine | undefined;
  /** The `<source>` child (webOS mediaOption path) and its error listener. */
  sourceElement: { el: EventTarget & { remove(): void }; onError: () => void } | undefined;
  /** At `startSeconds` (or no start position needed). */
  positioned: boolean;
  /** The backend's own seek to `startSeconds` is in flight. */
  initialSeek: boolean;
  /** `loaded` was emitted. */
  loaded: boolean;
  /**
   * A `seek()` from the controller is in flight: its target and where the
   * element was before the first of consecutive seeks.
   */
  userSeek: { target: number; origin: number } | undefined;
  /** `play()` was refused (autoplay policy) before `loaded`: report `paused` after it. */
  autoplayBlocked: boolean;
  /** A failure is being examined (probe in flight): further errors are ignored. */
  failing: boolean;
  /** Silent reloads of the same source after a hiccup the probe could not confirm. */
  reloads: number;
  lastProgressAt: number;
  /** Pending confirmation of an audio track switch. */
  audioSwitch: { position: number; timer: unknown; onChange: () => void } | undefined;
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
  'progress',
  'ended',
  'error',
] as const;

/**
 * `VideoBackend` on an HTML5 `<video>` element (see the contract in
 * `@cleanfin/core`, "VideoBackend"). Direct files via `src` (webOS: a
 * `<source>` with the start position), HLS natively (webOS) or with hls.js.
 *
 * - Events of a replaced source are never emitted: the per-load state is
 *   dropped in `load()`/`unload()`, asynchronous callbacks check a load counter.
 * - No timers of its own while playing: stalls are the controller's job
 *   (`waiting`/`playing` are forwarded); `progress` is throttled by time
 *   stamps. Timers only run for a pending audio switch confirmation and the
 *   error probe.
 * - Load failures are examined before they are reported: a `HEAD` probe
 *   tells HTTP errors (status, fatal/transient) from real format problems.
 */
export function createHtmlVideoBackend(
  video: HTMLVideoElement,
  options: HtmlVideoBackendOptions = {},
): HtmlVideoBackend {
  const timers = options.timers ?? defaultTimers;
  const platformId = options.platformId ?? 'browser';
  const useMediaOption = options.webosMediaOption ?? platformId === 'webos';
  const probe = options.probe ?? createUrlProbe();
  const progressThrottle = options.progressThrottleMs ?? 500;
  const audioSwitchTimeout = options.audioSwitchTimeoutMs ?? 2000;
  const listeners = new Set<(event: VideoBackendEvent) => void>();
  let current: Current | undefined;
  let gen = 0;
  let destroyed = false;

  const emit = (event: VideoBackendEvent): void => {
    for (const listener of [...listeners]) listener(event);
  };

  /** Emits later (for events that could otherwise come from inside a method call). */
  const emitLater = (forGen: number, event: VideoBackendEvent): void => {
    void Promise.resolve().then(() => {
      if (!destroyed && current?.gen === forGen) emit(event);
    });
  };

  const audioTrackList = (): AudioTrackListLike | undefined =>
    (video as unknown as { audioTracks?: AudioTrackListLike }).audioTracks;

  // ---------------------------------------------------------------- helpers

  const fail = (cur: Current, event: VideoErrorEvent): void => {
    if (current !== cur) return;
    emit(event);
  };

  const tryLoaded = (cur: Current): void => {
    if (cur.loaded || !cur.positioned || video.readyState < HAVE_CURRENT_DATA) return;
    cur.loaded = true;
    emit({ type: 'loaded', durationSeconds: video.duration });
    if (cur.autoplayBlocked && video.paused) emit({ type: 'paused' });
  };

  /** Data is arriving: at most one `progress` per `progressThrottle` ms. */
  const progressed = (cur: Current, loadedBytes?: number): void => {
    if (current !== cur) return;
    const now = timers.now();
    if (now - cur.lastProgressAt < progressThrottle) return;
    cur.lastProgressAt = now;
    const position = video.currentTime;
    emit({
      type: 'progress',
      bufferedSeconds: bufferedEnd(video.buffered, position),
      ...(loadedBytes !== undefined ? { loadedBytes } : {}),
    });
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

  const endAudioSwitch = (cur: Current): void => {
    const pending = cur.audioSwitch;
    if (!pending) return;
    cur.audioSwitch = undefined;
    timers.clearTimeout(pending.timer);
    audioTrackList()?.removeEventListener?.('change', pending.onChange);
  };

  /** Stops the current source and releases decoder and network. */
  const detach = (): void => {
    const cur = current;
    current = undefined;
    if (!cur) return;
    endAudioSwitch(cur);
    cur.hls?.destroy();
    if (cur.sourceElement) {
      cur.sourceElement.el.removeEventListener('error', cur.sourceElement.onError);
      cur.sourceElement = undefined;
    }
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

  /** Points the element at the source (src, or webOS `<source>` with the start position). */
  const attachFile = (cur: Current): void => {
    const { url, mimeType } = cur.source;
    if (
      cur.engine === 'file' &&
      useMediaOption &&
      cur.startSeconds > 0 &&
      mimeType !== undefined &&
      video.canPlayType(mimeType) !== ''
    ) {
      const element = video.ownerDocument.createElement('source');
      element.setAttribute('src', url);
      element.setAttribute('type', webosMediaOptionType(mimeType, cur.startSeconds));
      // A failing <source> fires `error` on itself, not on the video (and
      // `video.error` stays null): without this the load would hang silently.
      const onError = (): void => {
        examineFailure(cur, 'notSupported', 'Source failed to load');
      };
      element.addEventListener('error', onError);
      cur.sourceElement = { el: element, onError };
      video.appendChild(element);
      video.load();
      return;
    }
    video.src = url;
  };

  /** Restarts loading the same source in place (after a hiccup); events continue for `cur`. */
  const reloadInPlace = (cur: Current): void => {
    if (cur.sourceElement) {
      cur.sourceElement.el.removeEventListener('error', cur.sourceElement.onError);
      cur.sourceElement = undefined;
    }
    video.removeAttribute('src');
    removeSources();
    cur.positioned = cur.startSeconds <= 0;
    cur.initialSeek = false;
    attachFile(cur);
  };

  /**
   * A load of a file / native HLS failed: ask the server why (HTTP status)
   * before reporting, so a 503 is retried and a 401 is not mistaken for an
   * unsupported format.
   */
  const examineFailure = (cur: Current, code: VideoErrorCode, detail: string): void => {
    if (cur.failing || current !== cur) return;
    cur.failing = true;
    void probe(cur.source.url).then(
      (result) => {
        if (current !== cur || destroyed) return;
        cur.failing = false;
        const { event, retryable } = classifyProbedFailure(code, detail, result);
        if (retryable && cur.engine === 'file' && !cur.loaded && cur.reloads < 1) {
          cur.reloads++;
          reloadInPlace(cur);
          return;
        }
        fail(cur, event);
      },
      () => {
        if (current !== cur || destroyed) return;
        cur.failing = false;
        fail(cur, { type: 'error', code, detail });
      },
    );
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
      if (!current?.loaded) return;
      emit({ type: 'playing' });
    },
    pause: () => {
      if (!current?.loaded || video.ended) return;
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
      const pending = cur.userSeek;
      if (!pending) return;
      cur.userSeek = undefined;
      // TV pipelines fire `seeked` before `currentTime` has moved: report the
      // target instead of the old position.
      const time = video.currentTime;
      const stale = isStaleSeekPosition(time, pending.origin, pending.target);
      emit({ type: 'seeked', positionSeconds: stale ? pending.target : time });
    },
    timeupdate: () => {
      const cur = current;
      // During a seek `currentTime` may still be the old position (TV pipelines).
      if (!cur?.loaded || cur.initialSeek || video.seeking) return;
      const position = video.currentTime;
      emit({
        type: 'timeupdate',
        positionSeconds: position,
        bufferedSeconds: bufferedEnd(video.buffered, position),
      });
    },
    progress: () => {
      // hls.js reports fragments itself (FRAG_LOADED).
      if (current && current.engine !== 'hls.js') progressed(current);
    },
    ended: () => {
      if (!current?.loaded) return;
      emit({ type: 'ended' });
    },
    error: () => {
      const cur = current;
      const error = video.error;
      if (!cur || !error) return;
      const code = classifyMediaError(error);
      // hls.js owns decode recovery (one budget with its own media errors).
      if (code === 'decode' && cur.hls?.recoverMediaError?.() === true) return;
      const detail = `MediaError ${String(error.code)}${error.message ? `: ${error.message}` : ''}`;
      if ((code === 'network' || code === 'notSupported') && cur.engine !== 'hls.js') {
        examineFailure(cur, code, detail);
        return;
      }
      fail(cur, { type: 'error', code, detail });
    },
  };

  for (const name of MEDIA_EVENTS) video.addEventListener(name, handlers[name]);

  // ---------------------------------------------------------------- audio

  const readAudioTracks = (): BackendAudioTrack[] => {
    const list = audioTrackList();
    if (!list) return [];
    const tracks: BackendAudioTrack[] = [];
    // `AudioTrackList` is array-like only (no iterator on Chromium 79).
    // eslint-disable-next-line @typescript-eslint/prefer-for-of
    for (let i = 0; i < list.length; i++) {
      const track = list[i];
      if (!track) continue;
      tracks.push({
        id: track.id ?? '',
        // Empty strings mean "none" on the platform.
        language: track.language === '' ? undefined : track.language,
        label: track.label === '' ? undefined : track.label,
        enabled: track.enabled,
      });
    }
    return tracks;
  };

  /** Whether exactly `position` is enabled. */
  const switchedTo = (list: AudioTrackListLike, position: number): boolean => {
    for (let i = 0; i < list.length; i++) {
      if ((list[i]?.enabled === true) !== (i === position)) return false;
    }
    return true;
  };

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
        source,
        startSeconds,
        hls: undefined,
        sourceElement: undefined,
        positioned: startSeconds <= 0,
        initialSeek: false,
        loaded: false,
        userSeek: undefined,
        autoplayBlocked: false,
        failing: false,
        reloads: 0,
        lastProgressAt: -Infinity,
        audioSwitch: undefined,
      };
      current = cur;
      video.autoplay = false;
      video.preload = 'auto';
      if (engine === undefined) {
        emitLater(loadGen, {
          type: 'error',
          code: 'notSupported',
          detail: 'HLS is not supported (no native HLS, no Media Source Extensions)',
          fatal: true,
        });
        return;
      }
      if (engine === 'hls.js' && options.hlsFactory) {
        cur.hls = options.hlsFactory.attach(video, source.url, startSeconds, {
          onFatal: (error) => {
            if (current !== cur) return;
            void Promise.resolve().then(() => {
              fail(cur, { type: 'error', ...error });
            });
          },
          onProgress: (loadedBytes) => {
            progressed(cur, loadedBytes);
          },
        });
        return;
      }
      attachFile(cur);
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
      const target = Math.max(0, seconds);
      cur.userSeek = { target, origin: cur.userSeek?.origin ?? video.currentTime };
      video.currentTime = target;
    },

    setRate(rate: number) {
      if (!(rate > 0) || !Number.isFinite(rate)) return;
      video.playbackRate = rate;
    },

    getAudioTracks() {
      return current ? readAudioTracks() : [];
    },

    setAudioTrack(position: number, hint?: AudioTrackHint) {
      const cur = current;
      if (cur?.engine !== 'file') return false;
      const list = audioTrackList();
      if (!list || position < 0 || position >= list.length) return false;
      const target = list[position];
      if (!target) return false;
      // Double-check the controller's mapping: a different track at that position
      // means the platform's list differs from the server's – let the server pick.
      if (hint?.id && target.id && target.id !== hint.id) return false;
      if (hint?.language && target.language && !sameLanguage(target.language, hint.language)) {
        return false;
      }
      endAudioSwitch(cur);
      for (let i = 0; i < list.length; i++) {
        const track = list[i];
        if (track) track.enabled = i === position;
      }
      if (switchedTo(list, position)) {
        emitLater(cur.gen, { type: 'audioTrackChanged', position });
        return true;
      }
      // Applied asynchronously on some platforms: wait for `change`, then verify.
      const settle = (): void => {
        if (current !== cur || cur.audioSwitch === undefined) return;
        endAudioSwitch(cur);
        const now = audioTrackList();
        emit(
          now && switchedTo(now, position)
            ? { type: 'audioTrackChanged', position }
            : {
                type: 'audioTrackFailed',
                position,
                detail: 'The platform did not switch the track',
              },
        );
      };
      const onChange = (): void => {
        const now = audioTrackList();
        if (now && switchedTo(now, position)) settle();
      };
      cur.audioSwitch = {
        position,
        onChange,
        timer: timers.setTimeout(settle, audioSwitchTimeout),
      };
      list.addEventListener?.('change', onChange);
      return true;
    },

    // Read on demand: the controller polls it while it holds playback for a
    // buffer (paused element: no `timeupdate`, and `progress` is throttled).
    bufferedEnd: () => (current?.loaded ? bufferedEnd(video.buffered, video.currentTime) : NaN),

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
