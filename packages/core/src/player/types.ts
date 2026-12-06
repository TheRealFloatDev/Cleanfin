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
  readonly error?: { readonly code: VideoErrorCode | 'startTimeout'; readonly detail?: string };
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
  /** Without progress for this long after loading, the next fallback stage is tried. Default 20000. */
  readonly startTimeoutMs?: number | undefined;
  /** Periodic progress report interval. Default 10000. */
  readonly progressIntervalMs?: number | undefined;
  readonly scrub?: ScrubPolicy | undefined;
  /** Target trickplay thumbnail width in px. Default 320. */
  readonly trickplayWidth?: number | undefined;
  /** Skip specials when looking for the next episode. Default false. */
  readonly skipSpecials?: boolean | undefined;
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
  /** Uses the skip button (seek to the segment end; at an outro with a next episode, plays it). */
  skipSegment(): void;
  /** Hides the skip button for this segment. */
  dismissSkip(): void;
  /** Starts the next episode now. */
  playNext(): void;
  /** Hides the next-up card and cancels autoplay for this item. */
  dismissNextUp(): void;
  /** Answers "still watching?" with yes: continues with the next episode. */
  confirmStillWatching(): void;
  /** Counts as user input for "still watching?" (OSD opened, other keys). */
  notifyUserActivity(): void;
  /** After a final error: restarts the item at the last position from the first stage. */
  retry(): void;
  /** App went to the background: reports `stopped`, releases the stream. */
  suspend(): void;
  /** App is visible again: restarts the item at the saved position. */
  resume(): void;
  /**
   * Ends playback and releases everything (timers, subscriptions, backend).
   * Idempotent; resolves when the final reports were sent. No state changes afterwards.
   */
  stop(): Promise<void>;
}
