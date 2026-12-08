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
 * - `playing` and `seeked` may arrive in either order after `play()` +
 *   `seek()` (HTML5 `<video>` fires `playing` before `seeked` when both are
 *   issued while loading); the controller accepts both orders.
 * - At the end of the media, `<video>` fires `pause` right before `ended`:
 *   do **not** forward that `pause` as `paused` (only `ended`). The
 *   controller tolerates it anyway (a `paused` within the last ~1.5 s while
 *   playback is wanted is held back until `ended` or a short grace period).
 * - Optional events (`progress`, `audioTrackChanged`, `audioTrackFailed`) and
 *   optional fields may be omitted; the controller works without them.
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
   * the controller either reloads the same stage (transient/network errors,
   * errors after playback had progressed), loads the next fallback stage, or
   * gives up. The optional fields refine that decision (see {@link VideoErrorEvent}).
   */
  | VideoErrorEvent
  /**
   * Optional: media data arrived (`progress` on `<video>`, hls.js
   * `FRAG_LOADED`). Resets the load / start / stall watchdogs, so a slow but
   * moving start (first segment of a 4K remux) is not mistaken for a hang.
   * Emit at most a few times per second.
   */
  | {
      readonly type: 'progress';
      /** End of the buffered range containing the position (backend timeline), if known. */
      readonly bufferedSeconds?: number | undefined;
      /** Bytes loaded so far for this source, if known. */
      readonly loadedBytes?: number | undefined;
    }
  /** Optional: an audio track switch requested with `setAudioTrack()` took effect. */
  | { readonly type: 'audioTrackChanged'; readonly position: number }
  /**
   * Optional: an audio track switch that `setAudioTrack()` accepted failed
   * later (no audio, decoder error, track vanished). The controller then
   * restarts the stream with the server selecting the track.
   */
  | {
      readonly type: 'audioTrackFailed';
      readonly position: number;
      readonly detail?: string | undefined;
    };

/** The `error` event of a {@link VideoBackend}. Only `type` and `code` are required. */
export interface VideoErrorEvent {
  readonly type: 'error';
  readonly code: VideoErrorCode;
  /** Human-readable diagnostics (shown in `attempts`, logged). */
  readonly detail?: string | undefined;
  /** HTTP status of the failed media request (playlist, segment, file), if known. */
  readonly httpStatus?: number | undefined;
  /**
   * The adapter knows retrying the same source cannot help (e.g. a
   * `MEDIA_ERR_SRC_NOT_SUPPORTED`, codec init failure): the controller moves
   * on to the next fallback stage right away.
   */
  readonly fatal?: boolean | undefined;
  /**
   * The adapter knows the failure is temporary (connection reset, timeout,
   * 5xx, server restart): the controller reloads the same stage with backoff
   * before escalating.
   */
  readonly transient?: boolean | undefined;
}

/** One entry of {@link VideoBackend.getAudioTracks} (HTML5 `video.audioTracks[i]`). */
export interface BackendAudioTrack {
  /** `AudioTrack.id` (may be empty). */
  readonly id: string;
  /** `AudioTrack.language` (BCP 47 or ISO 639), if any. */
  readonly language?: string | undefined;
  /** `AudioTrack.label`, if any. */
  readonly label?: string | undefined;
  /** `AudioTrack.enabled`. */
  readonly enabled: boolean;
}

/** Extra information for {@link VideoBackend.setAudioTrack}, to double-check the mapping. */
export interface AudioTrackHint {
  /** Language of the wanted stream (ISO 639-2, e.g. `deu`), if known. */
  readonly language?: string | undefined;
  /** `id` of the matching entry of `getAudioTracks()`, when the controller mapped it from that list. */
  readonly id?: string | undefined;
  /** The Jellyfin stream index (`MediaStream.index`) of the wanted track. */
  readonly streamIndex: number;
}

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
   * in `video.audioTracks`: the controller maps it from `getAudioTracks()`
   * (language + position) when available, otherwise it is the position among
   * the source's **embedded** audio streams in stream order. `hint` (optional,
   * may be ignored) names the language / track id the controller expects at
   * that position, so the adapter can verify or correct the mapping. Returns
   * `false` if not possible (no `audioTracks` support, out of range); the
   * controller then restarts the stream with the server selecting the track.
   * If the switch fails after returning `true`, emit `audioTrackFailed`.
   * Optional.
   */
  setAudioTrack?(position: number, hint?: AudioTrackHint): boolean;
  /**
   * Optional: the audio tracks the platform actually exposes for the loaded
   * source (`video.audioTracks`), in their order. Used to map Jellyfin
   * streams to positions (the list can differ from the server's stream list,
   * e.g. when the platform hides tracks it cannot decode). Return `[]` when
   * unknown or nothing is loaded.
   */
  getAudioTracks?(): readonly BackendAudioTrack[];
  /**
   * Optional: end of the buffered range containing the position (backend
   * timeline; = position if nothing is buffered), read on demand. Polled
   * while the controller holds playback to build up a buffer (the element is
   * paused then, so no `timeupdate` arrives).
   */
  bufferedEnd?(): number;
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

/** How far a stale position may have moved past the seek origin (old playback running on). */
const STALE_DRIFT_SECONDS = 1.5;
/** How far before the target a seek may land (keyframe) and still count as arrived. */
const SEEK_SNAP_SECONDS = 5;

/**
 * Whether `position`, reported while a seek from `origin` to `target` is
 * pending, is still the old position. TV pipelines (webOS/Tizen native HLS)
 * fire `seeked` and `timeupdate` before their position has moved.
 * A position closer to the target counts as arrived, and so does a forward
 * seek that lands on a keyframe slightly before the target.
 */
export function isStaleSeekPosition(position: number, origin: number, target: number): boolean {
  const fromOrigin = Math.abs(position - origin);
  if (Math.abs(position - target) <= fromOrigin) return false;
  const snapped =
    position < target &&
    target - position <= SEEK_SNAP_SECONDS &&
    fromOrigin >= STALE_DRIFT_SECONDS;
  return !snapped;
}
