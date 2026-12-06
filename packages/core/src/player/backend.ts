// The video element abstraction the player controller drives. The app
// implements it with an HTML5 `<video>` adapter (native HLS on webOS,
// hls.js in desktop browsers); tests use a fake.

/** What to load into the backend. */
export interface VideoSource {
  /** Absolute media URL (already carries the `ApiKey` token where needed). */
  readonly url: string;
  /** `file`: progressive file (`<video src>`); `hls`: m3u8 playlist (native HLS or hls.js). */
  readonly kind: 'file' | 'hls';
  /** MIME type hint, e.g. `video/mp4`, `video/x-matroska`, `application/x-mpegURL`. */
  readonly mimeType?: string | undefined;
  /**
   * Where to start, in seconds of the **backend timeline** (`currentTime`).
   * The backend seeks there before playback begins (e.g. on
   * `loadedmetadata`, or hls.js `startPosition`) and emits `loaded` only once
   * it is there. `0` for streams the server already starts at the position.
   */
  readonly startSeconds: number;
}

export type VideoErrorCode =
  /** Network/HTTP failure while fetching media (`MEDIA_ERR_NETWORK`, hls.js network errors). */
  | 'network'
  /** The data could not be decoded (`MEDIA_ERR_DECODE`, hls.js media errors that cannot be recovered). */
  | 'decode'
  /** Format/codec not supported (`MEDIA_ERR_SRC_NOT_SUPPORTED`). */
  | 'notSupported'
  /** Anything else. */
  | 'unknown';

/**
 * Events of a {@link VideoBackend}. Positions are in seconds of the backend
 * timeline (`currentTime`), not of the item: the controller adds the stream
 * offset itself.
 *
 * Contract for implementers:
 * - Events belong to the **current** source only. After `load()` or
 *   `unload()` returns, no event of the previous source may be emitted (drop
 *   late events, e.g. by checking a load counter in the listeners).
 * - Events are emitted asynchronously (never from inside a method call).
 */
export type VideoBackendEvent =
  /**
   * The source is ready to play at `startSeconds`: metadata known and the
   * first frame decodable (`canplay` after the initial seek). Exactly once
   * per `load()`. `durationSeconds` is the backend duration (`NaN`/`Infinity`
   * if unknown, e.g. progressive transcodes).
   */
  | { readonly type: 'loaded'; readonly durationSeconds: number }
  /** Playback is (again) advancing: after `play()`, after buffering, after a seek while playing (`playing`). */
  | { readonly type: 'playing' }
  /** Playback paused (`pause`), whether by `pause()` or by the platform. Not emitted at the end. */
  | { readonly type: 'paused' }
  /** Playback stalls because data is missing (`waiting`/`stalled` while not paused). */
  | { readonly type: 'waiting' }
  /** A seek issued with `seek()` has completed (`seeked`). One per `seek()` call (the last one wins). */
  | { readonly type: 'seeked'; readonly positionSeconds: number }
  /**
   * Position update (`timeupdate`, at least every ~500 ms while playing, and
   * after seeks). `bufferedSeconds` is the end of the buffered range that
   * contains the position (= position if nothing is buffered).
   */
  | {
      readonly type: 'timeupdate';
      readonly positionSeconds: number;
      readonly bufferedSeconds: number;
    }
  /** The end of the media was reached (`ended`). */
  | { readonly type: 'ended' }
  /**
   * A fatal error: the current source cannot continue (`error` on the
   * element, fatal hls.js errors after its own recovery attempts). After it
   * the controller either loads another source or gives up.
   */
  | { readonly type: 'error'; readonly code: VideoErrorCode; readonly detail?: string | undefined };

/**
 * A video output the {@link PlayerController} drives. All methods are
 * synchronous fire-and-forget commands; results arrive as events.
 */
export interface VideoBackend {
  /**
   * Replaces the current source (stops the previous one, no events of it
   * afterwards) and starts loading `source`, paused. Emits `loaded` when ready
   * or `error`. Does not start playback: the controller calls `play()`.
   */
  load(source: VideoSource): void;
  /** Releases the current source (decoder, network) but keeps the backend usable for `load()`. */
  unload(): void;
  /** Starts/resumes playback (→ `playing`, or `waiting` first). A rejected `play()` promise is reported as `paused`. */
  play(): void;
  /** Pauses (→ `paused`). */
  pause(): void;
  /** Seeks within the backend timeline (→ `seeked`, `timeupdate`). */
  seek(seconds: number): void;
  /** Playback rate (1 = normal). */
  setRate(rate: number): void;
  /**
   * Switches between the audio tracks of the loaded file (HTML5
   * `video.audioTracks`). `position` is the 0-based position of the track
   * among the source's **embedded** audio streams in stream order (= the
   * order of `audioTracks`). Returns `false` if not possible (no
   * `audioTracks` support, out of range); the controller then restarts the
   * stream with the server selecting the track. Optional.
   */
  setAudioTrack?(position: number): boolean;
  /** Current position in seconds of the backend timeline. */
  readonly currentTime: number;
  /** Duration in seconds of the backend timeline (`NaN` if unknown). */
  readonly duration: number;
  /** Subscribes to events; returns the unsubscribe function. */
  subscribe(listener: (event: VideoBackendEvent) => void): () => void;
  /** Releases everything for good (called by `PlayerController.stop()`). Idempotent. */
  destroy(): void;
}

/** Timer abstraction (inject fakes in tests). */
export interface PlayerClock {
  /** Milliseconds, monotonic enough for durations. */
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** {@link PlayerClock} on the global timers. */
export const systemClock: PlayerClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};
