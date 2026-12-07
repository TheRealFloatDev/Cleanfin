import type { FetchFn } from '../http/client';
import type { MediaItem } from '../library/types';
import type { MediaCapabilities } from '../playback/capabilities';
import type { DeviceProfileOptions } from '../playback/device-profile';
import type { NextUpTiming } from '../playback/next-up';
import type { PlaybackMethod, PlaybackPlan } from '../playback/playback-info';
import type { MediaSegment, SkipOffer, SkipOfferPolicy } from '../playback/segments';
import type { TrackOption, TrackPreferences } from '../playback/tracks';
import type { TrickplayInfo } from '../playback/trickplay';
import type { SubtitleCue } from '../playback/webvtt';
import type { UserSession } from '../session';
import type { Subscribable } from '../util/subscribable';
import type { PlayerApi } from './api';
import type { PlayerClock, VideoBackend, VideoErrorCode } from './backend';
import type { ScrubPolicy, ScrubState } from './scrubber';
import type { StopReportOutbox } from './stop-outbox';

/**
 * - `idle`: nothing loaded yet.
 * - `loading`: fetching item / PlaybackInfo or waiting for the backend (also
 *   while a fallback stage or a track-change restart loads).
 * - `ready`: loaded, `play()` issued, waiting for the backend's `playing`
 *   (a stream loaded while paused goes to `paused` directly).
 * - `playing`, `paused`, `buffering` (stalled while it should play).
 * - `seeking`: a seek is in flight (backend seek, or a server-side restart).
 * - `ended`: the item played to the end (next-up / "still watching?" may be offered).
 * - `error`: final error (all fallbacks failed or the server refused); see `error`.
 * - `suspended`: released while the app is in the background (`suspend()`).
 * - `stopped`: `stop()` was called; terminal.
 */
export type PlayerStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'seeking'
  | 'ended'
  | 'error'
  | 'suspended'
  | 'stopped';

/**
 * Fallback chain on playback failure: `direct` (server decides, direct play
 * allowed) → `remux` (direct play disabled) → `transcode` (no stream copy).
 */
export type FallbackStage = 'direct' | 'remux' | 'transcode';

/** One stream load (stage) and how it ended. */
export interface PlaybackAttempt {
  readonly stage: FallbackStage;
  readonly method: PlaybackMethod;
  /** Set when this attempt failed. */
  readonly error?: {
    readonly code: VideoErrorCode | 'startTimeout';
    readonly detail?: string;
    /** Finer cause (additive): see {@link FailureReason}. */
    readonly reason?: FailureReason;
    /** HTTP status the backend reported, if any. */
    readonly httpStatus?: number;
  };
}

/**
 * Why a stream failed, as the controller classified it:
 * - `network`: network/HTTP failure (backend `error` with code `network` or `transient`).
 * - `stall`: buffering without progress for `stallTimeoutMs` after playback had run.
 * - `loadTimeout`: no `loaded` within the load timeout (slow server start).
 * - `startTimeout`: loaded, but no progress within `startTimeoutMs`.
 * - `decode`, `notSupported`, `unknown`: the backend error codes.
 */
export type FailureReason =
  'network' | 'stall' | 'loadTimeout' | 'startTimeout' | 'decode' | 'notSupported' | 'unknown';

/**
 * Reconnect in progress ("Verbindung wird wiederhergestellt"): the same
 * stage is reloaded at the same position after a network error, a stall, a
 * slow server start or an error after playback had progressed.
 */
export interface RecoveryState {
  /** 1-based number of this reload attempt at the current stage. */
  readonly attempt: number;
  /** How many reloads are allowed at this stage before escalating / giving up. */
  readonly maxAttempts: number;
  readonly reason: FailureReason;
  /** Clock time (`PlayerClock.now()`, ms) of the reload while waiting for the backoff; `undefined` once loading. */
  readonly retryAtMs: number | undefined;
}

/**
 * A fallback in progress ("Wiedergabe wird angepasst"): the stream at `from`
 * failed for good and the next stage `to` is loading (`status: 'loading'`).
 * Distinct from {@link RecoveryState} (same stage reloaded).
 */
export interface FallbackState {
  readonly from: FallbackStage;
  readonly to: FallbackStage;
  readonly reason: FailureReason;
}

/**
 * A subtitle the preferences would have switched on automatically but that
 * was left off because it must be burned in (would turn a copied video into
 * a transcode). The UI can point to it; `selectSubtitleTrack(index)` enables it.
 */
export interface SkippedSubtitleNotice {
  readonly index: number;
  /** Forced (signs / foreign dialogue) subtitle. */
  readonly forced: boolean;
  readonly reason: 'burnIn';
}

export type PlayerErrorCode =
  /** Every fallback stage failed in the backend. */
  | 'playbackFailed'
  /** The server refused or found no stream (`PlaybackError`). */
  | 'notPlayable'
  /** Item / PlaybackInfo request failed (network, HTTP). */
  | 'requestFailed';

export interface PlayerError {
  readonly code: PlayerErrorCode;
  readonly message: string;
  /** The underlying error (`PlaybackError`, `HttpError`, …) if any. */
  readonly cause?: unknown;
  /**
   * Additive: the classified cause of the last stream failure. `network`
   * means reconnecting failed (the controller does not escalate to a video
   * transcode for network problems); `retry()` tries again.
   */
  readonly reason?: FailureReason | undefined;
}

export interface SubtitleState {
  /** Selected subtitle stream index, `-1` = off. */
  readonly index: number;
  /**
   * - `off`: none selected.
   * - `loading` / `ready` / `error`: client-rendered text subtitle (WebVTT).
   * - `burnedIn`: rendered into the video by the server (transcode).
   * - `pending`: will be burned in / loaded once the stream restarts.
   */
  readonly status: 'off' | 'loading' | 'ready' | 'error' | 'burnedIn' | 'pending';
}

/** The "Next episode" card. */
export interface NextUpOffer {
  readonly episode: MediaItem;
  /** Whether the card is shown (from the outro / end window on, not dismissed). */
  readonly visible: boolean;
  /** Countdown until autoplay, while it runs (`undefined` = no countdown). */
  readonly countdownSeconds: number | undefined;
}

/** Immutable state for the UI. A new object on every change. */
export interface PlayerSnapshot {
  readonly status: PlayerStatus;
  /** The item (details once loaded). */
  readonly item: MediaItem | undefined;
  /** Current stream plan: method, transcode reasons, codecs (stats overlay). */
  readonly plan: PlaybackPlan | undefined;
  readonly stage: FallbackStage;
  /** Stream loads of the current item, oldest first (fallbacks visible here). */
  readonly attempts: readonly PlaybackAttempt[];
  /**
   * `native`: seeks happen in the backend (direct play, static files, HLS).
   * `restart`: progressive transcode; seeking restarts the stream at the target.
   */
  readonly seekMode: 'native' | 'restart';
  /** Item time at backend time 0 (> 0 only for restarted progressive streams). */
  readonly streamOffsetSeconds: number;
  /** Item position = `streamOffsetSeconds` + backend time (the seek target while seeking). */
  readonly positionSeconds: number;
  readonly durationSeconds: number | undefined;
  /** End of the buffered range, in item time. */
  readonly bufferedSeconds: number;
  /** Whether playback should run (user intent), independent of buffering. */
  readonly playWhenReady: boolean;
  readonly rate: number;
  /** Target of a seek in flight or queued until the stream is ready. */
  readonly seekTargetSeconds: number | undefined;
  /** Remote scrubbing preview (show trickplay at `scrub.positionSeconds`). */
  readonly scrub: ScrubState | undefined;
  readonly audioTracks: readonly TrackOption[];
  readonly subtitleTracks: readonly TrackOption[];
  readonly audioStreamIndex: number | undefined;
  readonly subtitle: SubtitleState;
  /** Client-rendered cues visible now. */
  readonly activeCues: readonly SubtitleCue[];
  readonly segments: readonly MediaSegment[];
  readonly activeSegment: MediaSegment | undefined;
  /** Skip button (hidden while the next-up card covers the outro). */
  readonly skipOffer: SkipOffer | undefined;
  readonly nextUp: NextUpOffer | undefined;
  /** "Are you still watching?" is asked (instead of autoplay). */
  readonly stillWatchingPrompt: boolean;
  readonly trickplay: TrickplayInfo | undefined;
  readonly error: PlayerError | undefined;
  /**
   * Additive (optional): set while the controller reconnects / reloads the
   * same stage (`status` is `loading` meanwhile); `undefined` once playback
   * progresses again or when it escalates / gives up.
   */
  readonly recovery?: RecoveryState | undefined;
  /**
   * Additive (optional): set while the next fallback stage loads after a
   * failed one; cleared once playback progresses, on a final error or a new item.
   */
  readonly fallback?: FallbackState | undefined;
  /** Additive (optional): a subtitle left off because it would need burn-in (see {@link SkippedSubtitleNotice}). */
  readonly skippedSubtitle?: SkippedSubtitleNotice | undefined;
  /**
   * Additive (optional): bitrate limit (bit/s) chosen for this player with
   * `setMaxBitrateOverride`; replaces `PlayerSettings.maxStreamingBitrate`.
   * `undefined` = automatic (the setting applies).
   */
  readonly maxBitrateOverride?: number | undefined;
  /** Additive (optional): the last quality change the server refused (see {@link QualityNotice}). */
  readonly qualityNotice?: QualityNotice | undefined;
  /**
   * Additive (optional): set while playback is held after a stall to build
   * up `PlayerSettings.rebufferTargetSeconds` of buffer (`status` stays
   * `buffering`); `undefined` otherwise.
   */
  readonly rebuffer?: RebufferState | undefined;
  /**
   * Additive (optional): `true` when the backend reports no usable buffer
   * level for the current stream (nothing ahead of the position although
   * it plays): buffer holds are off for this stream.
   */
  readonly bufferLevelUnknown?: boolean | undefined;
}

/** A buffer hold after a stall (see {@link PlayerSettings.rebufferTargetSeconds}). */
export interface RebufferState {
  /** Seconds ahead of the position the hold waits for (the target, or a smaller observed cap). */
  readonly targetSeconds: number;
  /** Seconds buffered ahead of the position now. */
  readonly aheadSeconds: number;
}

/**
 * A quality change (`setMaxBitrateOverride`) the server refused (it may not
 * transcode, no compatible stream …): the
 * previous limit was restored and playback continues there. A new object
 * (new `id`) per refusal, so the UI can show one message each.
 */
export interface QualityNotice {
  readonly id: number;
  readonly kind: 'rejected';
  /** The limit that was asked for (`undefined` = automatic). */
  readonly requestedBitrate: number | undefined;
  /** The limit that applies again. */
  readonly restoredBitrate: number | undefined;
}

/** Player settings, read at each use (changes apply to the next load). */
export interface PlayerSettings {
  /** Bitrate cap in bit/s (default: the device profile's). */
  readonly maxStreamingBitrate?: number | undefined;
  /** Device-profile options (Dolby Vision strategy, HLS container, …). */
  readonly deviceProfile?: DeviceProfileOptions | undefined;
  /** Languages and subtitle mode. */
  readonly tracks: TrackPreferences;
  /** Start the next episode automatically. */
  readonly autoplayNextEpisode: boolean;
  /** Ask "still watching?" after this many auto-started episodes in a row. Default 3; 0 = never. */
  readonly stillWatchingAfterEpisodes?: number | undefined;
  /** Next-up countdown length in seconds of playback. Default 10. */
  readonly nextUpCountdownSeconds?: number | undefined;
  readonly nextUp?: NextUpTiming | undefined;
  readonly skip?: SkipOfferPolicy | undefined;
  /** Resume positions below this start from the beginning. Default 10 s. */
  readonly resumeMinSeconds?: number | undefined;
  /** Resume positions beyond this fraction of the duration start from the beginning. Default 0.9. */
  readonly resumeMaxFraction?: number | undefined;
  /**
   * After `loaded`: without playback progress for this long (while it should
   * play), the stream counts as failed. Default 20000. Direct play / static
   * files then move to the next fallback stage; server-encoded streams are
   * reloaded once at the same stage first.
   */
  readonly startTimeoutMs?: number | undefined;
  /** Direct play / static files: no `loaded` within this long after `load()` → failed. Default 30000. */
  readonly loadTimeoutMs?: number | undefined;
  /**
   * Server-encoded streams (remux/transcode, e.g. 4K remux over HLS whose
   * first segment takes a while): no `loaded` within this long → reloaded
   * once at the same stage, then the next stage. Default 60000. Backend
   * `progress` events restart the timer.
   */
  readonly encodedLoadTimeoutMs?: number | undefined;
  /**
   * After playback had progressed: `buffering` this long without position
   * progress or backend events → reload at the same position (counts like
   * a network error). Default 30000; `0` disables.
   */
  readonly stallTimeoutMs?: number | undefined;
  /**
   * Reloads of the same stage after network errors / stalls before
   * escalating (direct → remux) or giving up (never to a video transcode for
   * network causes). Default 3. Errors after progress and slow server starts
   * get one reload.
   */
  readonly maxRecoveryAttempts?: number | undefined;
  /** Backoff base: the first reload is immediate, then base, 2×base, … (max 15 s). Default 2000. */
  readonly recoveryBackoffMs?: number | undefined;
  /** Periodic progress report interval. Default 10000. */
  readonly progressIntervalMs?: number | undefined;
  readonly scrub?: ScrubPolicy | undefined;
  /** Target trickplay thumbnail width in px. Default 320. */
  readonly trickplayWidth?: number | undefined;
  /** Skip specials when looking for the next episode. Default false. */
  readonly skipSpecials?: boolean | undefined;
  /**
   * After a stall during playback: once the backend can play again, hold
   * (paused internally, `status` stays `buffering`) until this many seconds
   * are buffered ahead, so one longer pause replaces many short ones. Ends
   * early at the end of the stream, on user play/pause/seek/track or quality
   * changes, when neither the buffer grows nor download progress arrives for
   * 15 s, and in any case after 4 × the target (at most 60 s). Two holds of
   * an item that stopped growing at about the same level (±1.5 s) show a
   * platform buffer cap, used for its later holds. When the backend reports
   * nothing buffered ahead and no growth within 2 s, holds are off for the
   * stream (`bufferLevelUnknown`). Default 0 = off.
   */
  readonly rebufferTargetSeconds?: number | undefined;
}

export interface PlayerControllerDeps {
  readonly session: UserSession;
  readonly backend: VideoBackend;
  /** E.g. `() => platform.getMediaCapabilities()`; called once per item. */
  readonly getCapabilities: () => MediaCapabilities | Promise<MediaCapabilities>;
  readonly settings: PlayerSettings | (() => PlayerSettings);
  /** Default: global timers. */
  readonly clock?: PlayerClock | undefined;
  /** Overrides for single server calls (tests, caching). */
  readonly api?: Partial<PlayerApi> | undefined;
  /** `fetch` for subtitle files (default global). */
  readonly fetch?: FetchFn | undefined;
  /**
   * Where stop reports are recorded before they are sent (see
   * {@link StopReportOutbox}); share one per profile, with storage, so stops
   * lost to a closed app or a dead connection are sent later. Default: one
   * in memory per controller.
   */
  readonly stopOutbox?: StopReportOutbox | undefined;
  /** Diagnostics (failed reports, fallbacks). Default: `console.warn`. */
  readonly log?: ((message: string, detail?: unknown) => void) | undefined;
}

export interface StartOptions {
  /** Start here (seconds); overrides the resume position. */
  readonly startSeconds?: number | undefined;
  /** Use the item's resume position (default `true`). */
  readonly resume?: boolean | undefined;
  readonly mediaSourceId?: string | undefined;
  /** Initial audio stream (default: by preferences). */
  readonly audioStreamIndex?: number | undefined;
  /** Initial subtitle stream, `-1` = off (default: by preferences). */
  readonly subtitleStreamIndex?: number | undefined;
  /** Load without starting playback. */
  readonly paused?: boolean | undefined;
}

/** See README ("Player"). All commands are safe in every state. */
export interface PlayerController extends Subscribable<PlayerSnapshot> {
  /**
   * Plays an item (id or item; details are always fetched). Ends the current
   * item first (reports `stopped`). Resolves once the stream is handed to the
   * backend or the start failed (see `status`/`error`); never rejects.
   */
  start(item: MediaItem | string, options?: StartOptions): Promise<void>;
  play(): void;
  pause(): void;
  togglePlay(): void;
  /** Seeks to an item position; queued while loading. In `ended`, restarts the item there. */
  seek(seconds: number): void;
  seekBy(deltaSeconds: number): void;
  setRate(rate: number): void;
  /** Left/Right press or key repeat: moves the scrub preview (accelerating while held). */
  scrubStep(direction: 1 | -1): void;
  /** Key released: seeks to the preview after `scrub.commitDelayMs`. */
  scrubRelease(): void;
  /** OK: seeks to the preview now. Returns whether a scrub was active. */
  scrubCommit(): boolean;
  /** Back: drops the preview. Returns whether a scrub was active (to consume the key). */
  scrubCancel(): boolean;
  selectAudioTrack(index: number): void;
  /** `-1` turns subtitles off. */
  selectSubtitleTrack(index: number): void;
  /**
   * Bitrate limit for this player (bit/s; `undefined` = automatic, i.e.
   * `PlayerSettings.maxStreamingBitrate`). Restarts the stream at the current
   * position from the first stage the item works with (direct play, unless
   * an earlier stage of this item failed on the device), so the server can
   * pick a transcode for a lower limit or direct play again for a higher
   * one; tracks and rate are kept. Applies to later items of this controller
   * (next episodes) too and ends with it. If the server refuses the new
   * limit (PlaybackInfo fails, no stream offered), the previous limit is
   * restored at the same position and `qualityNotice` is set. Stream
   * failures take the normal reconnect / fallback path with the new limit.
   * A change counts as done once its stream has loaded.
   */
  setMaxBitrateOverride(bitsPerSecond: number | undefined): void;
  /** Uses the skip button (seek to the segment end; at an outro with a next episode, plays it). */
  skipSegment(): void;
  /** Hides the skip button for this segment. */
  dismissSkip(): void;
  /** Starts the next episode now. */
  playNext(): void;
  /**
   * Hides the next-up card and cancels autoplay for this item: the card does
   * not come back at the end (`ended` then has `nextUp.visible: false`), and
   * skipping the outro only seeks.
   */
  dismissNextUp(): void;
  /**
   * The UI covers the next-up card (e.g. a panel is open): while held the
   * countdown does not run and `ended` does not start the next episode (the
   * card stays visible for a choice). Releasing restarts the countdown in
   * full. Holding counts as user activity.
   */
  holdNextUp(held: boolean): void;
  /**
   * Sends pending stop reports right away (keepalive requests, bypassing the
   * report queue). Call on `pagehide` / app close after `suspend()`. Never rejects.
   */
  flushReports(): Promise<void>;
  /** Answers "still watching?" with yes: continues with the next episode. */
  confirmStillWatching(): void;
  /** Counts as user input for "still watching?" (OSD opened, other keys). */
  notifyUserActivity(): void;
  /**
   * After a final error: restarts the item at the last position from the
   * first stage (also when the item details could not be fetched: then with
   * the original `start()` arguments).
   */
  retry(): void;
  /**
   * App went to the background: reports `stopped`, releases the stream.
   * Works while loading as well (also before the item details arrived);
   * no-op in `idle`, `error`, `ended`, `suspended`, `stopped`.
   */
  suspend(): void;
  /** App is visible again: restarts the item at the saved position (no-op unless `suspended`). */
  resume(): void;
  /**
   * Ends playback and releases everything (timers, subscriptions, backend).
   * Idempotent; resolves when the final reports were sent. No state changes afterwards.
   */
  stop(): Promise<void>;
}
