import { HttpError, isAbortError, NetworkError } from '../http/errors';
import type { MediaItem, MediaSource, MediaStream } from '../library/types';
import type { MediaCapabilities } from '../playback/capabilities';
import { buildDeviceProfile } from '../playback/device-profile';
import { normalizeLanguage, sameLanguage } from '../playback/languages';
import {
  createNextUpCardTracker,
  nextUpStartSeconds,
  shouldAskStillWatching,
  type NextUpCardTracker,
} from '../playback/next-up';
import {
  PlaybackError,
  type PlaybackInfoOptions,
  type PlaybackPlan,
} from '../playback/playback-info';
import { playbackStateFromPlan, type PlaybackState } from '../playback/reporting';
import {
  activeSegment,
  createSkipOfferTracker,
  type MediaSegment,
  type SkipOfferTracker,
} from '../playback/segments';
import {
  isAudioStreamPlayable,
  isForcedStream,
  listAudioTracks,
  listSubtitleTracks,
  requiresBurnIn,
  selectDefaultTracks,
} from '../playback/tracks';
import { getTrickplayInfo } from '../playback/trickplay';
import { createCueIndex, parseWebVtt, type CueIndex, type SubtitleCue } from '../playback/webvtt';
import { Emitter } from '../util/subscribable';
import { secondsToTicks, ticksToSeconds } from '../util/ticks';
import { createPlayerApi, type PlayerApi } from './api';
import {
  systemClock,
  type VideoBackendEvent,
  type VideoErrorCode,
  type VideoErrorEvent,
  type VideoSource,
} from './backend';
import { scrubStep } from './scrubber';
import { createStopReportOutbox } from './stop-outbox';
import type {
  FailureReason,
  FallbackStage,
  NextUpOffer,
  PlayerController,
  PlayerControllerDeps,
  PlayerError,
  PlayerSettings,
  PlayerSnapshot,
  PlayerStatus,
  StartOptions,
} from './types';

const STAGE_OPTIONS: Record<FallbackStage, Partial<PlaybackInfoOptions>> = {
  direct: {},
  remux: { enableDirectPlay: false },
  transcode: {
    enableDirectPlay: false,
    enableDirectStream: false,
    allowVideoStreamCopy: false,
    allowAudioStreamCopy: false,
  },
};

const MIME_TYPES: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/mp4',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  ts: 'video/mp2t',
  mpegts: 'video/mp2t',
};

/** The recovery budget of a stage is refilled once playback got this far past the failure. */
const RECOVERY_RESET_SECONDS = 30;
/** A `paused` this close to the end (while playback is wanted) is the `pause` before `ended`. */
const END_PAUSE_WINDOW_SECONDS = 1.5;
const END_PAUSE_GRACE_MS = 1500;
const MAX_BACKOFF_MS = 15_000;
/** Buffer hold after a stall: how often the buffer is checked while held. */
const HOLD_TICK_MS = 500;
/**
 * A hold ends (playback resumes) when neither the buffer grew nor the backend
 * reported download progress for this long. Longer than one slow HLS segment
 * (6 s of media that may take well over 8 s to arrive on a weak link).
 */
const HOLD_STAGNANT_MS = 15_000;
/** Growth below this (seconds) does not count as growth. */
const HOLD_GROWTH_SECONDS = 0.25;
/**
 * Hard maximum of one hold: `HOLD_MAX_FACTOR` × the target (in seconds),
 * at most `HOLD_MAX_MS`. A hold that still grows (slowly) ends there, so a
 * hold can never last unbounded (10 s → 40 s, 20 s / 30 s → 60 s).
 */
const HOLD_MAX_FACTOR = 4;
const HOLD_MAX_MS = 60_000;
/**
 * Probe at the start of a hold: no growth within this time while nothing is
 * reported ahead of the position means the backend's buffer info is
 * unusable (e.g. native direct play reporting no `buffered` range):
 * released at once, no more holds for this stream.
 */
const HOLD_PROBE_MS = 2000;
/** "Nothing ahead" for the probe (seconds). */
const HOLD_NO_INFO_SECONDS = 0.5;
/** An observed cap below this is no cap but a dead connection: not remembered. */
const MIN_BUFFER_CAP_SECONDS = 3;
/**
 * Two stagnant holds that ended this close (seconds ahead) to each other
 * show a platform buffer cap; a single one may just be a slow network.
 */
const BUFFER_CAP_TOLERANCE_SECONDS = 1.5;
/**
 * Safety valve of a pending native seek (last resort): positions that still
 * look stale are accepted once they kept advancing (by at least
 * `SEEK_ACCEPT_ADVANCE_SECONDS`) for this long while playing, with nothing
 * suggesting that the target is still loading (`waiting`, a status change,
 * or download progress that does not grow the buffer at the stale position
 * restart the time). Long enough for a far seek into a slow transcode.
 */
const SEEK_ACCEPT_MS = 15_000;
const SEEK_ACCEPT_ADVANCE_SECONDS = 1;
/** How far a stale position may have moved on (old playback running on). */
const STALE_DRIFT_SECONDS = 1.5;
/** How far before the target a forward seek may land (keyframe) and still count as arrived. */
const SEEK_SNAP_SECONDS = 5;
/** Possibly stale positions kept per pending seek: the origin and the latest superseded targets. */
const MAX_STALE_POSITIONS = 16;
/** Buffer growth below this (seconds) does not count as growth at the stale position. */
const STALE_BUFFER_GROWTH_SECONDS = 0.25;

/**
 * Whether `position`, reported while a native seek to `target` is pending, is
 * one the backend may still report from before the seek: closer to one of
 * `stale` (the origin and the superseded targets of consecutive seeks) than
 * to the target. TV pipelines (webOS/Tizen native HLS) report `seeked` and
 * `timeupdate` before their position has moved. A forward seek landing on a
 * keyframe up to `SEEK_SNAP_SECONDS` before the target counts as arrived,
 * unless it is within `STALE_DRIFT_SECONDS` of a stale position.
 *
 * Known limit: a real landing closer to a stale position than to the target
 * and not covered by that exception (e.g. a backward seek that snaps forward
 * to a keyframe just before the origin) shows the target until playback has
 * moved closer to it or the safety valve accepts the position.
 */
function isStaleSeekPosition(position: number, stale: readonly number[], target: number): boolean {
  let nearest = Number.POSITIVE_INFINITY;
  for (const candidate of stale) nearest = Math.min(nearest, Math.abs(position - candidate));
  if (Math.abs(position - target) <= nearest) return false;
  const snapped =
    position < target && target - position <= SEEK_SNAP_SECONDS && nearest >= STALE_DRIFT_SECONDS;
  return !snapped;
}

/** The stale positions of a seek that supersedes `previous` (deduped, bounded; the origin stays). */
function staleAfter(previous: readonly number[], supersededTarget: number): number[] {
  const merged = previous.some((p) => Math.abs(p - supersededTarget) < 0.05)
    ? [...previous]
    : [...previous, supersededTarget];
  if (merged.length <= MAX_STALE_POSITIONS) return merged;
  // Drop the oldest intermediate targets, never the origin.
  merged.splice(1, merged.length - MAX_STALE_POSITIONS);
  return merged;
}

const STAGE_ORDER: readonly FallbackStage[] = ['direct', 'remux', 'transcode'];
/** The later of two fallback stages. */
const laterStage = (a: FallbackStage, b: FallbackStage): FallbackStage =>
  STAGE_ORDER.indexOf(a) >= STAGE_ORDER.indexOf(b) ? a : b;

/** Whether `url` is a static file (seekable in the backend). */
function isStaticUrl(url: string): boolean {
  return /[?&]static=true(&|$)/i.test(url);
}

/** Whether the server runs an encoder (remux/transcode job) for this plan. */
export function usesServerEncoding(plan: PlaybackPlan): boolean {
  return plan.method !== 'directPlay' && !isStaticUrl(plan.url);
}

/** Whether seeks can happen in the backend (`native`) or need a server restart. */
export function seekModeOf(plan: PlaybackPlan): 'native' | 'restart' {
  return plan.protocol === 'hls' || plan.method === 'directPlay' || isStaticUrl(plan.url)
    ? 'native'
    : 'restart';
}

/** The next fallback stage after a failure, or `undefined` when nothing else can help. */
export function nextFallbackStage(
  stage: FallbackStage,
  plan: PlaybackPlan | undefined,
): FallbackStage | undefined {
  if (stage === 'transcode') return undefined;
  if (stage === 'direct' && (!plan || plan.method === 'directPlay')) return 'remux';
  // Already a full transcode: a "transcode" stage would request the same.
  if (plan?.isVideoDirect === false && plan.isAudioDirect === false) return undefined;
  return 'transcode';
}

/**
 * Resume position for an item: its saved position, unless it is below
 * `minSeconds` or beyond `maxFraction` of the duration (then from the start).
 */
export function resumePositionSeconds(
  item: Pick<MediaItem, 'userData' | 'durationSeconds'>,
  options: { minSeconds?: number | undefined; maxFraction?: number | undefined } = {},
): number {
  const position = item.userData?.positionSeconds ?? 0;
  if (!Number.isFinite(position) || position < (options.minSeconds ?? 10)) return 0;
  const duration = item.durationSeconds;
  if (
    duration !== undefined &&
    duration > 0 &&
    position > duration * (options.maxFraction ?? 0.9)
  ) {
    return 0;
  }
  return position;
}

function withStartTicks(url: string, seconds: number): string {
  if (seconds <= 0 || /[?&]starttimeticks=/i.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}StartTimeTicks=${secondsToTicks(seconds)}`;
}

/**
 * Item time at which the cues of a subtitle URL start. Jellyfin shifts the
 * cues of progressive transcodes (`…/Subtitles/{index}/{startTicks}/Stream.vtt`
 * with `startTicks > 0`) to the stream start and drops earlier ones.
 */
export function subtitleUrlOffsetSeconds(url: string): number {
  const match = /\/Subtitles\/\d+\/(\d+)\/Stream\.[a-z0-9]+/i.exec(url);
  const ticks = match ? Number(match[1]) : 0;
  return Number.isFinite(ticks) && ticks > 0 ? ticksToSeconds(ticks) : 0;
}

function shiftCues(cues: readonly SubtitleCue[], offset: number): readonly SubtitleCue[] {
  if (offset === 0) return cues;
  return cues.map((c) => ({
    ...c,
    startSeconds: c.startSeconds + offset,
    endSeconds: c.endSeconds + offset,
  }));
}

/** Embedded audio streams in stream order (= the order of `video.audioTracks`). */
function embeddedAudio(source: Pick<MediaSource, 'streams'>): MediaStream[] {
  return source.streams.filter((s) => s.type === 'audio' && !s.isExternal);
}

/** The audio track a `<video>` element starts with: the first default-flagged one, else the first. */
function containerDefaultAudio(source: Pick<MediaSource, 'streams'>): MediaStream | undefined {
  const embedded = embeddedAudio(source);
  return embedded.find((s) => s.isDefault) ?? embedded[0];
}

/** Request failures that are worth retrying while reconnecting (network, timeouts, 5xx). */
function isTransientRequestError(error: unknown): boolean {
  if (error instanceof PlaybackError) return false;
  if (error instanceof NetworkError) return true;
  if (error instanceof HttpError) {
    return error.status >= 500 || error.status === 408 || error.status === 429;
  }
  return error instanceof TypeError; // fetch() network failure
}

interface StreamState {
  readonly gen: number;
  readonly plan: PlaybackPlan;
  readonly stage: FallbackStage;
  readonly offset: number;
  readonly seekMode: 'native' | 'restart';
  loaded: boolean;
  /** Playback advanced after loading (stops the start watchdog). */
  progressed: boolean;
  firstPosition: number | undefined;
  /** A native seek in flight (item time). */
  seeking: number | undefined;
  /**
   * A native seek whose arrival is not confirmed yet (kept after a stale
   * `seeked`: TV pipelines report `seeked` before the position has moved).
   * While set, stale positions are dropped; the snapshot shows the target, or
   * the position a non-stale `seeked` reported.
   */
  landing: SeekLanding | undefined;
  /** Progress must be reported once this stream plays (after a restart). */
  reportOnPlay: boolean;
  /** The backend reported `playing` for this stream (possibly while a seek was in flight). */
  playingSeen: boolean;
  /**
   * The backend reported `waiting` while loading/starting/seeking and has not
   * played since: a settled seek continues as `buffering`, not `playing`.
   */
  waitingForData: boolean;
  /** A real stall (during playback): the next `playing` may start a buffer hold. */
  stalled: boolean;
  /** The backend reports no usable buffer level for this stream: no buffer holds. */
  bufferUnknown: boolean;
}

/** A pending native seek (item time). */
interface SeekLanding {
  readonly target: number;
  /**
   * Positions the backend may still report: the last confirmed position
   * before the first of consecutive seeks, then their superseded targets.
   */
  readonly stale: readonly number[];
  /** A non-stale `seeked` arrived: its position and buffer updates are trusted. */
  arrived: boolean;
  /** Safety valve: since when / from where stale positions advanced while playing. */
  staleSince: number | undefined;
  staleFrom: number;
  /** Highest buffered end reported by download progress while stale (growth there = plays there). */
  staleBuffered: number | undefined;
}

/** Playback held after a stall until enough is buffered. */
interface BufferHold {
  readonly stream: StreamState;
  readonly startedAt: number;
  /** Buffered end when the hold began (item time). */
  readonly startEnd: number;
  /** Highest buffered end seen (item time). */
  bestEnd: number;
  /** Last growth or download progress (stagnation is measured from here). */
  lastActivityAt: number;
  /** `pause()` calls of the hold whose `paused` event has not arrived yet. */
  ownPauses: number;
  timer: unknown;
}

interface LoadRequest {
  readonly stage: FallbackStage;
  readonly positionSeconds: number;
  readonly status: PlayerStatus;
  /** URL of a failed attempt: an identical plan skips to the next stage. */
  readonly failedUrl?: string | undefined;
  /** A reload of the same stage after a transient failure (request errors count as further failures). */
  readonly recovering?: boolean | undefined;
}

/** A classified stream failure. */
interface Failure {
  readonly code: VideoErrorCode | 'startTimeout';
  readonly reason: FailureReason;
  readonly detail?: string | undefined;
  readonly httpStatus?: number | undefined;
  /** Retrying the same source cannot help. */
  readonly fatal?: boolean | undefined;
}

interface FailureContext {
  readonly stage: FallbackStage;
  readonly plan: PlaybackPlan | undefined;
  readonly position: number;
  /** Playback had progressed on the failed stream. */
  readonly progressed: boolean;
  readonly failedUrl: string | undefined;
}

/** Classifies a backend `error` (works with only `code`; uses the optional fields when present). */
function classifyError(event: VideoErrorEvent): Failure {
  const status = event.httpStatus;
  const clientError =
    status !== undefined && status >= 400 && status < 500 && ![404, 408, 429].includes(status);
  const network = event.transient === true || event.code === 'network';
  return {
    code: event.code,
    reason: network ? 'network' : event.code,
    detail: event.detail,
    httpStatus: status,
    fatal: event.fatal === true || (network && clientError && event.transient !== true),
  };
}

/** The previous offer when nothing changed (stable identity: no UI update per position tick). */
function sameNextUp(
  previous: NextUpOffer | undefined,
  episode: MediaItem,
  visible: boolean,
  countdownSeconds: number | undefined,
): NextUpOffer {
  if (
    previous?.episode === episode &&
    previous.visible === visible &&
    previous.countdownSeconds === countdownSeconds
  ) {
    return previous;
  }
  return { episode, visible, countdownSeconds };
}

const INITIAL: PlayerSnapshot = {
  status: 'idle',
  item: undefined,
  plan: undefined,
  stage: 'direct',
  attempts: [],
  seekMode: 'native',
  streamOffsetSeconds: 0,
  positionSeconds: 0,
  durationSeconds: undefined,
  bufferedSeconds: 0,
  playWhenReady: true,
  rate: 1,
  seekTargetSeconds: undefined,
  scrub: undefined,
  audioTracks: [],
  subtitleTracks: [],
  audioStreamIndex: undefined,
  subtitle: { index: -1, status: 'off' },
  activeCues: [],
  segments: [],
  activeSegment: undefined,
  skipOffer: undefined,
  nextUp: undefined,
  stillWatchingPrompt: false,
  trickplay: undefined,
  error: undefined,
  recovery: undefined,
  fallback: undefined,
  skippedSubtitle: undefined,
  maxBitrateOverride: undefined,
  qualityNotice: undefined,
  rebuffer: undefined,
  bufferLevelUnknown: undefined,
};

/**
 * Creates the player state machine. See {@link PlayerController} and the
 * README ("Player") for states, flows and reporting.
 */
export function createPlayerController(deps: PlayerControllerDeps): PlayerController {
  const clock = deps.clock ?? systemClock;
  const backend = deps.backend;
  const api: PlayerApi = { ...createPlayerApi(deps.session, { fetch: deps.fetch }), ...deps.api };
  const log =
    deps.log ??
    ((message: string, detail?: unknown) => {
      console.warn(`[cleanfin/player] ${message}`, detail);
    });
  const settings = (): PlayerSettings =>
    typeof deps.settings === 'function' ? deps.settings() : deps.settings;

  const emitter = new Emitter<PlayerSnapshot>();
  let snapshot: PlayerSnapshot = INITIAL;
  let disposed = false;
  let stopPromise: Promise<void> | undefined;

  // Item session: one per started item (start, next episode, resume, retry).
  let itemSession = 0;
  let itemAbort = new AbortController();
  let capabilities: MediaCapabilities | undefined;
  let mediaSourceId: string | undefined;
  let selection = { audio: undefined as number | undefined, subtitle: -1 };
  let segments: readonly MediaSegment[] = [];
  let skipTracker: SkipOfferTracker | undefined;
  let nextEpisode: MediaItem | undefined;
  let nextUpTracker: NextUpCardTracker | undefined;
  let nextUpStart: number | undefined;
  let nextUpCancelled = false;
  /** The UI covers the next-up card (e.g. a panel): no countdown, no autoplay. */
  let nextUpHeld = false;
  let autoStartedInARow = 0;
  /** Track choices made before the item details arrived. */
  let selectionOverride: { audio?: number; subtitle?: number } = {};
  /** The arguments of the last start (for `retry()`/`suspend()` before the details arrived). */
  let lastStart: { target: MediaItem | string; options: StartOptions } | undefined;
  let suspendedState: { target: MediaItem | string; options: StartOptions } | undefined;
  /** A subtitle the preferences wanted but that was skipped to avoid burn-in. */
  let autoBurnInCandidate: number | undefined;
  /** Bitrate limit chosen in the player (replaces the setting); kept for next episodes. */
  let bitrateOverride: number | undefined;
  /**
   * A quality change whose stream has not loaded yet: the limit and stage of
   * the last loaded stream, restored if the server refuses the new limit.
   */
  let qualityChange: { previous: number | undefined; stage: FallbackStage } | undefined;
  let qualityNoticeId = 0;
  /**
   * The stage this item needed: raised when a stage failed on the client
   * (decode, unsupported …). Quality changes restart here, never below.
   */
  let stageFloor: FallbackStage = 'direct';
  /** Stage of the last stream of this item that loaded. */
  let lastLoadedStage: FallbackStage | undefined;
  /** Buffer hold after a stall, while active. */
  let hold: BufferHold | undefined;
  /** Buffer cap the platform showed in two holds of this item (seconds ahead). */
  let bufferCap: number | undefined;
  /** Where the last stagnant hold of this item stopped growing (seconds ahead). */
  let capCandidate: number | undefined;

  // Stream: one per load (stage, restart for seek/track change).
  let loadGen = 0;
  let loadAbort = new AbortController();
  let stream: StreamState | undefined;
  let pendingSeek: number | undefined;
  /** Load watchdog (until `loaded`) or start watchdog (until progress). */
  let watchdog: unknown;
  let stallTimer: unknown;
  let pingTimer: unknown;
  let recoveryTimer: unknown;
  let endPauseTimer: unknown;
  /** Reloads used at `stage`; refilled after playing `RECOVERY_RESET_SECONDS` past `anchor`. */
  let recoveryBudget: { stage: FallbackStage; count: number; anchor: number } | undefined;

  // Subtitles rendered by the client.
  let subtitleGen = 0;
  let cueIndex: CueIndex | undefined;
  let cueIndexFor = -1;
  /** Cache key of `cueIndex`: subtitle index + time offset of its URL. */
  let cueKey: string | undefined;

  // Scrubbing.
  let scrubTimer: unknown;

  // Reporting: one "playing" … "stopped" per item session.
  let reportChain: Promise<void> = Promise.resolve();
  let reporting: { started: boolean; plan: PlaybackPlan | undefined; lastPaused: boolean } = {
    started: false,
    plan: undefined,
    lastPaused: false,
  };
  /** Transcode sessions handed to the backend and not yet stopped. */
  const encodingSessions = new Set<string>();
  /** Stop reports are recorded here first, so a closing app or a lost connection does not lose them. */
  const stopOutbox =
    deps.stopOutbox ??
    createStopReportOutbox({
      send: (state) => api.reportStopped(state),
      log,
      now: () => clock.now(),
    });
  /** Stop reports waiting in this controller's report queue (sent in order by it). */
  const queuedStops = new Set<string>();
  /** A report went through: the server is reachable again, send stops kept from before. */
  const sendPendingStops = (): void => {
    for (const entry of stopOutbox.pending()) {
      if (!queuedStops.has(entry.id)) void stopOutbox.send(entry.id);
    }
  };
  let progressTimer: unknown;

  // ---------------------------------------------------------------- helpers

  const set = (patch: Partial<PlayerSnapshot>): void => {
    if (disposed) return;
    snapshot = { ...snapshot, ...patch };
    emitter.emit(snapshot);
  };

  const enqueue = (label: string, task: () => Promise<void>): void => {
    reportChain = reportChain.then(task).catch((error: unknown) => {
      log(`${label} failed`, error);
    });
  };

  const cancelTimer = (handle: unknown): void => {
    if (handle !== undefined) clock.clearTimeout(handle);
  };
  /** Not narrowed by TypeScript across `await` (unlike reading `disposed`). */
  const isDisposed = (): boolean => disposed;

  const reportState = (): PlaybackState => {
    const plan = reporting.plan ?? stream?.plan;
    const base: PlaybackState = plan
      ? playbackStateFromPlan(plan)
      : { itemId: snapshot.item?.id ?? '', method: 'directPlay', positionSeconds: 0 };
    return {
      ...base,
      positionSeconds: snapshot.positionSeconds,
      isPaused: !snapshot.playWhenReady || snapshot.status === 'paused',
      audioStreamIndex: selection.audio ?? base.audioStreamIndex,
      subtitleStreamIndex: selection.subtitle,
      canSeek: true,
    };
  };

  const reportProgress = (): void => {
    if (!reporting.started || isDisposed()) return;
    const state = reportState();
    reporting.lastPaused = state.isPaused ?? false;
    enqueue('progress report', async () => {
      await api.reportProgress(state);
      sendPendingStops();
    });
  };

  const scheduleProgress = (): void => {
    cancelTimer(progressTimer);
    progressTimer = undefined;
    if (!reporting.started) return;
    progressTimer = clock.setTimeout(() => {
      progressTimer = undefined;
      if (
        snapshot.status === 'playing' ||
        snapshot.status === 'paused' ||
        snapshot.status === 'buffering'
      ) {
        reportProgress();
      }
      scheduleProgress();
    }, settings().progressIntervalMs ?? 10_000);
  };

  const cancelPing = (): void => {
    cancelTimer(pingTimer);
    pingTimer = undefined;
  };

  /**
   * Before the first `start` report nothing tells the server that a loaded
   * (e.g. paused) transcode is still wanted: ping it so its kill timer
   * (~60 s for HLS) does not end it. Stops once reporting starts.
   */
  const schedulePing = (current: StreamState): void => {
    cancelPing();
    const id = current.plan.playSessionId;
    if (!id || !api.pingSession || reporting.started || !usesServerEncoding(current.plan)) return;
    pingTimer = clock.setTimeout(() => {
      pingTimer = undefined;
      if (stream !== current || reporting.started || isDisposed()) return;
      enqueue('ping', () => api.pingSession?.(id) ?? Promise.resolve());
      schedulePing(current);
    }, settings().progressIntervalMs ?? 10_000);
  };

  /** First `playing` of the item (directly or after a seek in flight): `start` report. */
  const startReporting = (current: StreamState): void => {
    if (reporting.started) return;
    reporting = { started: true, plan: current.plan, lastPaused: false };
    current.reportOnPlay = false;
    cancelPing();
    const state = reportState();
    enqueue('start report', async () => {
      await api.reportStart(state);
      sendPendingStops();
    });
    scheduleProgress();
  };

  const stopEncoding = (plan: PlaybackPlan | undefined): void => {
    const id = plan?.playSessionId;
    if (!id || !encodingSessions.has(id)) return;
    encodingSessions.delete(id);
    enqueue('stopTranscoding', () => api.stopTranscoding(id));
  };

  /** Ends the reporting session of the current item (stopped + stopTranscoding). */
  const finishReporting = (options: { failed?: boolean; positionSeconds?: number } = {}): void => {
    cancelTimer(progressTimer);
    progressTimer = undefined;
    if (reporting.started) {
      const state = {
        ...reportState(),
        positionSeconds: options.positionSeconds ?? snapshot.positionSeconds,
        failed: options.failed ?? false,
      };
      const id = stopOutbox.add(state);
      queuedStops.add(id);
      enqueue('stopped report', () => {
        queuedStops.delete(id);
        return stopOutbox.send(id);
      });
    }
    reporting = { started: false, plan: undefined, lastPaused: false };
    for (const id of [...encodingSessions]) {
      encodingSessions.delete(id);
      enqueue('stopTranscoding', () => api.stopTranscoding(id));
    }
  };

  const cancelStall = (): void => {
    cancelTimer(stallTimer);
    stallTimer = undefined;
  };

  /** Ends a buffer hold without resuming the backend. */
  const clearHold = (): void => {
    const current = hold;
    if (!current) return;
    hold = undefined;
    cancelTimer(current.timer);
    if (snapshot.rebuffer) set({ rebuffer: undefined });
  };

  /** Drops the current stream (no reports) and every stream timer. */
  const dropStream = (): void => {
    clearHold();
    loadGen++;
    loadAbort.abort();
    loadAbort = new AbortController();
    cancelTimer(watchdog);
    watchdog = undefined;
    cancelStall();
    cancelPing();
    cancelTimer(recoveryTimer);
    recoveryTimer = undefined;
    cancelTimer(endPauseTimer);
    endPauseTimer = undefined;
    stream = undefined;
    pendingSeek = undefined;
  };

  /** Ends the current item: reports, aborts its requests, releases the stream. */
  const endItem = (options: { failed?: boolean; positionSeconds?: number } = {}): void => {
    finishReporting(options);
    itemSession++;
    itemAbort.abort();
    itemAbort = new AbortController();
    dropStream();
    recoveryBudget = undefined;
    qualityChange = undefined;
    subtitleGen++;
    cancelTimer(scrubTimer);
    scrubTimer = undefined;
    backend.unload();
  };

  const duration = (): number | undefined => snapshot.durationSeconds;

  const userInput = (): void => {
    autoStartedInARow = 0;
  };

  // ------------------------------------------------------------ watchdogs

  /** Phase 1: `load()` → `loaded`. Longer for server-encoded streams (first segment). */
  const armLoadWatchdog = (current: StreamState): void => {
    cancelTimer(watchdog);
    const config = settings();
    const ms = usesServerEncoding(current.plan)
      ? (config.encodedLoadTimeoutMs ?? 60_000)
      : (config.loadTimeoutMs ?? 30_000);
    watchdog = clock.setTimeout(() => {
      watchdog = undefined;
      if (stream === current && !current.loaded) {
        streamFailed(current, {
          code: 'startTimeout',
          reason: 'loadTimeout',
          detail: `Not loaded within ${Math.round(ms / 1000)} s`,
        });
      }
    }, ms);
  };

  /** Phase 2: `loaded` + `play()` → playback progress (only while it should play). */
  const armStartWatchdog = (current: StreamState): void => {
    cancelTimer(watchdog);
    watchdog = clock.setTimeout(() => {
      watchdog = undefined;
      if (stream === current && !current.progressed && snapshot.playWhenReady) {
        streamFailed(current, {
          code: 'startTimeout',
          reason: 'startTimeout',
          detail: 'No playback progress after loading',
        });
      }
    }, settings().startTimeoutMs ?? 20_000);
  };

  /** After progress: buffering without progress or backend events for too long → reload. */
  const armStallWatchdog = (current: StreamState): void => {
    cancelStall();
    const ms = settings().stallTimeoutMs ?? 30_000;
    if (!(ms > 0)) return;
    stallTimer = clock.setTimeout(() => {
      stallTimer = undefined;
      if (
        stream === current &&
        (snapshot.status === 'buffering' || snapshot.status === 'seeking') &&
        snapshot.playWhenReady
      ) {
        streamFailed(current, {
          code: 'network',
          reason: 'stall',
          detail: `Buffering for ${Math.round(ms / 1000)} s without progress`,
        });
      }
    }, ms);
  };

  // ------------------------------------------------------------ buffer hold

  const rebufferTarget = (): number => {
    const target = settings().rebufferTargetSeconds ?? 0;
    return Number.isFinite(target) && target > 0 ? target : 0;
  };

  /** What a hold waits for: the target, or just under a cap the platform showed. */
  const holdTarget = (): number => {
    const target = rebufferTarget();
    return bufferCap === undefined ? target : Math.min(target, Math.max(1, bufferCap - 1));
  };

  const aheadSeconds = (): number =>
    Math.max(0, snapshot.bufferedSeconds - snapshot.positionSeconds);

  /** Enough is buffered, or the buffer reaches the end of the stream. */
  const holdSatisfied = (): boolean => {
    const end = snapshot.durationSeconds;
    return (
      aheadSeconds() >= holdTarget() || (end !== undefined && snapshot.bufferedSeconds >= end - 0.5)
    );
  };

  /** Reads the buffer from the backend, if it can tell (no `timeupdate` while paused). */
  const pollBuffer = (current: StreamState): void => {
    const end = backend.bufferedEnd?.();
    if (end === undefined || !Number.isFinite(end)) return;
    const buffered = Math.max(snapshot.positionSeconds, current.offset + end);
    if (buffered !== snapshot.bufferedSeconds) set({ bufferedSeconds: buffered });
  };

  /** Ends a hold and resumes the backend (`status` stays `buffering` until `playing`). */
  const releaseHold = (reason: string): void => {
    if (!hold) return;
    log(`buffer hold ended (${reason}) at ${aheadSeconds().toFixed(1)} s ahead`);
    clearHold();
    if (snapshot.playWhenReady) backend.play();
  };

  /**
   * A hold ended because the buffer stopped growing: a cap of the platform
   * only if the previous stagnant hold of this item stopped at about the
   * same level (a single one may be a slow network).
   */
  const noteStagnation = (ahead: number): void => {
    if (ahead < MIN_BUFFER_CAP_SECONDS) return;
    if (
      capCandidate !== undefined &&
      Math.abs(ahead - capCandidate) <= BUFFER_CAP_TOLERANCE_SECONDS
    ) {
      bufferCap = Math.min(ahead, capCandidate);
      log(`buffer cap of ${bufferCap.toFixed(1)} s ahead assumed for this item`);
    }
    capCandidate = ahead;
  };

  /** Hard maximum of a hold (see `HOLD_MAX_FACTOR`). */
  const holdMaxMs = (): number => Math.min(HOLD_MAX_MS, rebufferTarget() * HOLD_MAX_FACTOR * 1000);

  /** Checks a running hold against the current buffer. */
  const updateHold = (): void => {
    const current = hold;
    if (!current) return;
    const now = clock.now();
    if (snapshot.bufferedSeconds > current.bestEnd + HOLD_GROWTH_SECONDS) {
      current.bestEnd = snapshot.bufferedSeconds;
      current.lastActivityAt = now;
      // Data keeps arriving: the stall watchdog is for a dead connection only.
      armStallWatchdog(current.stream);
    }
    if (holdSatisfied()) {
      releaseHold('target reached');
      return;
    }
    if (
      now - current.startedAt >= HOLD_PROBE_MS &&
      current.bestEnd <= current.startEnd + HOLD_GROWTH_SECONDS &&
      aheadSeconds() < HOLD_NO_INFO_SECONDS
    ) {
      // Playable, yet nothing reported ahead and no growth: the backend's
      // buffer level is unusable (no holds for this stream).
      current.stream.bufferUnknown = true;
      set({ bufferLevelUnknown: true });
      releaseHold('buffer level unknown');
      return;
    }
    if (now - current.startedAt >= holdMaxMs()) {
      releaseHold('maximum hold time');
      return;
    }
    if (now - current.lastActivityAt >= HOLD_STAGNANT_MS) {
      noteStagnation(aheadSeconds());
      releaseHold('buffer stopped growing');
      return;
    }
    const next = { targetSeconds: holdTarget(), aheadSeconds: aheadSeconds() };
    const shown = snapshot.rebuffer;
    if (
      shown?.targetSeconds !== next.targetSeconds ||
      Math.floor(shown.aheadSeconds * 2) !== Math.floor(next.aheadSeconds * 2)
    ) {
      set({ rebuffer: next });
    }
  };

  const scheduleHoldTick = (current: BufferHold): void => {
    current.timer = clock.setTimeout(() => {
      current.timer = undefined;
      if (hold !== current) return;
      pollBuffer(current.stream);
      updateHold();
      if (hold === current) scheduleHoldTick(current);
    }, HOLD_TICK_MS);
  };

  /**
   * After a stall the backend can play again: pause it internally (status
   * stays `buffering`) until `holdTarget()` seconds are buffered ahead.
   * `false` when no hold is needed.
   */
  const startHold = (current: StreamState): boolean => {
    if (!(rebufferTarget() > 0) || current.bufferUnknown) return false;
    pollBuffer(current);
    if (holdSatisfied()) return false;
    const now = clock.now();
    const started: BufferHold = {
      stream: current,
      startedAt: now,
      startEnd: snapshot.bufferedSeconds,
      bestEnd: snapshot.bufferedSeconds,
      lastActivityAt: now,
      ownPauses: 1,
      timer: undefined,
    };
    hold = started;
    backend.pause();
    set({
      status: 'buffering',
      rebuffer: { targetSeconds: holdTarget(), aheadSeconds: aheadSeconds() },
    });
    armStallWatchdog(current);
    scheduleHoldTick(started);
    log(`holding playback until ${String(holdTarget())} s are buffered`);
    return true;
  };

  // ------------------------------------------------------------ position

  const updateCues = (position: number): PlayerSnapshot['activeCues'] => {
    if (!cueIndex || cueIndexFor !== selection.subtitle) return [];
    const active = cueIndex.activeAt(position);
    const previous = snapshot.activeCues;
    if (active.length === previous.length && active.every((c, i) => c === previous[i])) {
      return previous;
    }
    return active;
  };

  const refreshNextUpTracker = (): void => {
    if (!nextEpisode) {
      nextUpTracker = undefined;
      nextUpStart = undefined;
      return;
    }
    const start = nextUpStartSeconds(duration(), segments, settings().nextUp);
    if (start === undefined || (nextUpTracker && start === nextUpStart)) return;
    if (nextUpTracker?.state.visible) return; // keep a visible card stable
    nextUpStart = start;
    nextUpTracker = createNextUpCardTracker({
      startSeconds: start,
      countdownSeconds: settings().nextUpCountdownSeconds ?? 10,
      countdown: countdownEnabled(),
    });
    if (nextUpCancelled) nextUpTracker.dismiss();
  };

  const askStillWatching = (): boolean =>
    shouldAskStillWatching(autoStartedInARow, settings().stillWatchingAfterEpisodes ?? 3);

  const countdownEnabled = (): boolean =>
    settings().autoplayNextEpisode && !nextUpCancelled && !nextUpHeld && !askStillWatching();

  /** Recomputes everything that depends on the position and emits. */
  const applyPosition = (position: number, patch: Partial<PlayerSnapshot> = {}): void => {
    const skipOffer = skipTracker?.update(position);
    let nextUp = snapshot.nextUp;
    let due = false;
    if (nextEpisode) {
      refreshNextUpTracker();
      nextUpTracker?.setCountdown(countdownEnabled());
      const card = nextUpTracker?.update(position);
      due = card?.due ?? false;
      nextUp = sameNextUp(
        snapshot.nextUp,
        nextEpisode,
        card?.visible ?? false,
        card?.remainingSeconds,
      );
    }
    set({
      ...patch,
      positionSeconds: position,
      activeCues: updateCues(position),
      activeSegment: activeSegment(segments, position),
      skipOffer: nextUp?.visible && skipOffer?.segment.type === 'Outro' ? undefined : skipOffer,
      nextUp,
    });
    if (due) startNextEpisode(true, true);
  };

  // ------------------------------------------------------------ subtitles

  const loadTextSubtitle = (index: number): void => {
    const plan = stream?.plan;
    const external = plan?.externalSubtitles.find((s) => s.index === index);
    if (!external) return;
    // Cues of progressive transcodes start at the stream offset: cache per offset.
    const offset = subtitleUrlOffsetSeconds(external.url);
    const key = `${index}@${offset}`;
    if (cueIndex && cueIndexFor === index && cueKey === key) {
      set({
        subtitle: { index, status: 'ready' },
        activeCues: updateCues(snapshot.positionSeconds),
      });
      return;
    }
    const gen = ++subtitleGen;
    const session = itemSession;
    cueIndex = undefined;
    cueIndexFor = -1;
    cueKey = undefined;
    set({ subtitle: { index, status: 'loading' }, activeCues: [] });
    api.fetchText(external.url, itemAbort.signal).then(
      (text) => {
        if (disposed || gen !== subtitleGen || session !== itemSession) return;
        cueIndex = createCueIndex(shiftCues(parseWebVtt(text).cues, offset));
        cueIndexFor = index;
        cueKey = key;
        set({ subtitle: { index, status: 'ready' } });
        set({ activeCues: updateCues(snapshot.positionSeconds) });
      },
      (error: unknown) => {
        if (disposed || gen !== subtitleGen || session !== itemSession || isAbortError(error))
          return;
        log('subtitle download failed', error);
        set({ subtitle: { index, status: 'error' } });
      },
    );
  };

  /** Subtitle state after a new plan: burned in, text (load it) or off. */
  const syncSubtitle = (plan: PlaybackPlan): void => {
    const index = selection.subtitle;
    if (index < 0) {
      subtitleGen++;
      set({ subtitle: { index: -1, status: 'off' }, activeCues: [] });
    } else if (plan.subtitleBurnedIn && plan.subtitleStream?.index === index) {
      subtitleGen++;
      set({ subtitle: { index, status: 'burnedIn' }, activeCues: [] });
    } else if (plan.externalSubtitles.some((s) => s.index === index)) {
      loadTextSubtitle(index);
    } else {
      set({ subtitle: { index, status: 'error' }, activeCues: [] });
    }
  };

  // ------------------------------------------------------------ audio (direct play)

  const canSwitchNatively = (): boolean =>
    capabilities?.canSwitchAudioTracks === true && typeof backend.setAudioTrack === 'function';

  /**
   * Position of `target` in the backend's audio track list: from
   * `getAudioTracks()` (position checked by language, else the n-th track of
   * that language) when available, else its position among the embedded
   * audio streams.
   */
  const backendAudioPosition = (
    plan: PlaybackPlan,
    target: MediaStream,
  ): { position: number; id?: string; enabled?: boolean } | undefined => {
    const embedded = embeddedAudio(plan.mediaSource);
    const position = embedded.indexOf(target);
    if (position < 0) return undefined;
    const list = backend.getAudioTracks?.() ?? [];
    if (list.length === 0) return { position };
    const language = normalizeLanguage(target.language);
    const fits = (trackLanguage: string | undefined): boolean =>
      language === undefined ||
      normalizeLanguage(trackLanguage) === undefined ||
      sameLanguage(trackLanguage, language);
    const atPosition = list[position];
    if (list.length === embedded.length && atPosition && fits(atPosition.language)) {
      return { position, id: atPosition.id, enabled: atPosition.enabled };
    }
    if (language !== undefined) {
      const sameStreams = embedded.filter((s) => sameLanguage(s.language, language));
      const nth = sameStreams.indexOf(target);
      const positions = list
        .map((t, i) => (sameLanguage(t.language, language) ? i : -1))
        .filter((i) => i >= 0);
      const mapped = positions[nth];
      const track = mapped === undefined ? undefined : list[mapped];
      if (positions.length === sameStreams.length && mapped !== undefined && track) {
        return { position: mapped, id: track.id, enabled: track.enabled };
      }
    }
    return undefined;
  };

  /** Switches the audio track of a direct-played file in the backend; `false` if not possible. */
  const switchNativeAudio = (current: StreamState, target: MediaStream): boolean => {
    if (!canSwitchNatively() || !capabilities) return false;
    // Only codecs the TV decodes or passes through (no DTS/TrueHD on webOS 6).
    if (!isAudioStreamPlayable(target, capabilities)) return false;
    const mapped = backendAudioPosition(current.plan, target);
    if (!mapped) return false;
    return (
      backend.setAudioTrack?.(mapped.position, {
        language: normalizeLanguage(target.language),
        id: mapped.id,
        streamIndex: target.index,
      }) === true
    );
  };

  /**
   * After `loaded` of a direct-played file: the element plays the container's
   * default track, so select the chosen one. `false` when that is needed but
   * not possible.
   */
  const applyInitialAudio = (current: StreamState): boolean => {
    if (current.plan.method !== 'directPlay' || selection.audio === undefined) return true;
    const target = embeddedAudio(current.plan.mediaSource).find((s) => s.index === selection.audio);
    if (!target) return true;
    const mapped = canSwitchNatively() ? backendAudioPosition(current.plan, target) : undefined;
    const active =
      mapped?.enabled ?? containerDefaultAudio(current.plan.mediaSource)?.index === target.index;
    if (active) return true;
    return switchNativeAudio(current, target);
  };

  // ------------------------------------------------------------ stream loading

  /**
   * The server refused the limit of a quality change: restore the previous
   * limit and stage at the same position (it worked) and tell the UI.
   * `false` when no quality change is pending.
   */
  const revertQualityChange = (): boolean => {
    const change = qualityChange;
    if (!change) return false;
    qualityChange = undefined;
    const requested = bitrateOverride;
    bitrateOverride = change.previous;
    recoveryBudget = undefined;
    log('the server refused the quality; restoring the previous limit');
    set({
      maxBitrateOverride: change.previous,
      qualityNotice: {
        id: ++qualityNoticeId,
        kind: 'rejected',
        requestedBitrate: requested,
        restoredBitrate: change.previous,
      },
      error: undefined,
      recovery: undefined,
      fallback: undefined,
    });
    // The failed stream started where the user was (or a seek moved it since).
    const position = snapshot.seekTargetSeconds ?? snapshot.positionSeconds;
    void loadStream({ stage: change.stage, positionSeconds: position, status: 'loading' });
    return true;
  };

  const fail = (error: PlayerError): void => {
    qualityChange = undefined;
    const position = snapshot.positionSeconds;
    finishReporting({ failed: true, positionSeconds: position });
    dropStream();
    recoveryBudget = undefined;
    backend.unload();
    set({
      status: 'error',
      error,
      seekTargetSeconds: undefined,
      scrub: undefined,
      recovery: undefined,
      fallback: undefined,
    });
  };

  const failFromException = (error: unknown): void => {
    if (error instanceof PlaybackError) {
      fail({ code: 'notPlayable', message: error.message, cause: error });
    } else {
      fail({
        code: 'requestFailed',
        message: error instanceof Error ? error.message : String(error),
        cause: error,
        ...(isTransientRequestError(error) ? { reason: 'network' as const } : {}),
      });
    }
  };

  const loadStream = async (request: LoadRequest): Promise<void> => {
    const item = snapshot.item;
    const caps = capabilities;
    if (!item || !caps) return;
    // A seek issued before the request: start there instead.
    const queuedSeek = pendingSeek;
    // Leaving the previous stream: its transcode is no longer needed.
    const previous = stream;
    dropStream();
    if (previous) stopEncoding(previous.plan);
    backend.unload();
    const gen = loadGen;
    const signal = loadAbort.signal;
    const position = queuedSeek ?? request.positionSeconds;
    const wanted = {
      audio: selection.audio,
      subtitle: selection.subtitle,
      bitrate: bitrateOverride,
    };

    const source = item.mediaSources.find((s) => s.id === mediaSourceId) ?? item.mediaSources[0];
    // Direct play starts with the container's default audio track. If another
    // one is wanted and the backend cannot switch, do not try direct play.
    let stage = request.stage;
    if (
      stage === 'direct' &&
      source &&
      selection.audio !== undefined &&
      containerDefaultAudio(source)?.index !== selection.audio &&
      embeddedAudio(source).some((s) => s.index === selection.audio) &&
      !canSwitchNatively()
    ) {
      stage = 'remux';
    }

    set({
      status: request.status,
      stage,
      positionSeconds: position,
      seekTargetSeconds: request.status === 'seeking' ? position : undefined,
      bufferedSeconds: position,
    });

    const config = settings();
    // The player's quality choice replaces the setting (profile and request).
    const maxStreamingBitrate = bitrateOverride ?? config.maxStreamingBitrate;
    const deviceProfile = buildDeviceProfile(caps, {
      ...config.deviceProfile,
      ...(maxStreamingBitrate !== undefined ? { maxStreamingBitrate } : {}),
    });
    const request0 = (burnIn: boolean): Promise<PlaybackPlan> =>
      api.getPlaybackInfo(item.id, {
        deviceProfile,
        mediaSourceId,
        startSeconds: position,
        audioStreamIndex: selection.audio,
        subtitleStreamIndex: burnIn ? selection.subtitle : -1,
        maxStreamingBitrate,
        ...STAGE_OPTIONS[stage],
        signal,
      });

    let plan: PlaybackPlan;
    try {
      const selected = source?.streams.find(
        (s) => s.type === 'subtitle' && s.index === selection.subtitle,
      );
      const burnIn = selection.subtitle >= 0 && requiresBurnIn(selected);
      plan = await request0(burnIn);
      if (gen !== loadGen || isDisposed()) return;
      // The server burns in a subtitle we expected as text: ask again with it.
      if (
        !burnIn &&
        selection.subtitle >= 0 &&
        !plan.externalSubtitles.some((s) => s.index === selection.subtitle) &&
        plan.burnInSubtitleIndexes.includes(selection.subtitle)
      ) {
        plan = await request0(true);
        if (gen !== loadGen || isDisposed()) return;
      }
      // A subtitle skipped to avoid burn-in costs nothing when the video is
      // transcoded anyway: switch it on after all.
      const candidate = autoBurnInCandidate;
      if (
        candidate !== undefined &&
        selection.subtitle < 0 &&
        plan.isVideoDirect === false &&
        plan.burnInSubtitleIndexes.includes(candidate)
      ) {
        autoBurnInCandidate = undefined;
        selection.subtitle = candidate;
        wanted.subtitle = candidate;
        set({ skippedSubtitle: undefined });
        plan = await request0(true);
        if (gen !== loadGen || isDisposed()) return;
      }
    } catch (error) {
      if (gen !== loadGen || isDisposed() || isAbortError(error)) return;
      const transient = isTransientRequestError(error);
      if (transient && (request.recovering === true || qualityChange !== undefined)) {
        // Still unreachable while reconnecting, or the network failed during a
        // quality change: reconnect (keeping the new limit) like a lost stream.
        handleFailure(
          {
            stage,
            plan: undefined,
            position,
            progressed: true,
            failedUrl: undefined,
          },
          {
            code: 'network',
            reason: 'network',
            detail: error instanceof Error ? error.message : String(error),
          },
        );
        return;
      }
      // The server refuses the limit of a quality change: back to the previous one.
      if (!transient && revertQualityChange()) return;
      failFromException(error);
      return;
    }

    // Tracks or quality changed while the request was in flight: ask again with them.
    if (
      selection.audio !== wanted.audio ||
      selection.subtitle !== wanted.subtitle ||
      bitrateOverride !== wanted.bitrate
    ) {
      pendingSeek ??= queuedSeek;
      await loadStream({
        ...request,
        positionSeconds: position,
        // A new limit starts over from the stage the item needs (as for a playing stream).
        ...(bitrateOverride !== wanted.bitrate ? { stage: stageFloor, failedUrl: undefined } : {}),
      });
      return;
    }

    if (request.failedUrl !== undefined && plan.url === request.failedUrl) {
      // Same stream as the one that failed: no point in loading it again.
      const next = nextFallbackStage(stage, plan);
      if (next) {
        await loadStream({ ...request, stage: next });
      } else {
        fail({ code: 'playbackFailed', message: 'All playback methods failed' });
      }
      return;
    }

    const seekMode = seekModeOf(plan);
    const offset = seekMode === 'native' ? 0 : plan.startSeconds;
    const current: StreamState = {
      gen,
      plan,
      stage,
      offset,
      seekMode,
      loaded: false,
      progressed: false,
      firstPosition: undefined,
      seeking: undefined,
      landing: undefined,
      reportOnPlay: reporting.started,
      playingSeen: false,
      waitingForData: false,
      stalled: false,
      bufferUnknown: false,
    };
    stream = current;
    if (usesServerEncoding(plan) && plan.playSessionId) encodingSessions.add(plan.playSessionId);
    if (selection.audio === undefined && plan.audioStream) selection.audio = plan.audioStream.index;

    set({
      plan,
      stage,
      attempts: [...snapshot.attempts, { stage, method: plan.method }],
      seekMode,
      streamOffsetSeconds: offset,
      durationSeconds:
        plan.mediaSource.durationSeconds ?? item.durationSeconds ?? snapshot.durationSeconds,
      audioTracks: listAudioTracks(plan.mediaSource, { capabilities: caps }),
      subtitleTracks: listSubtitleTracks(plan.mediaSource, {
        burnInSubtitleIndexes: plan.burnInSubtitleIndexes,
      }),
      audioStreamIndex: selection.audio,
      trickplay: getTrickplayInfo(
        deps.session.api,
        item,
        plan.mediaSource.id !== '' ? plan.mediaSource.id : mediaSourceId,
        config.trickplayWidth ?? 320,
      ),
      error: undefined,
      bufferLevelUnknown: undefined,
      ...(request.recovering === true && snapshot.recovery
        ? { recovery: { ...snapshot.recovery, retryAtMs: undefined } }
        : {}),
    });
    syncSubtitle(plan);

    const kind = plan.protocol === 'hls' ? 'hls' : 'file';
    const videoSource: VideoSource = {
      url: seekMode === 'restart' ? withStartTicks(plan.url, plan.startSeconds) : plan.url,
      kind,
      mimeType:
        kind === 'hls' ? 'application/x-mpegURL' : MIME_TYPES[plan.container?.toLowerCase() ?? ''],
      startSeconds: seekMode === 'native' ? plan.startSeconds : 0,
    };
    backend.load(videoSource);
    armLoadWatchdog(current);
    schedulePing(current);
  };

  /** Reloads `stage` at `position` after a transient failure, with backoff. */
  const scheduleRecovery = (
    stage: FallbackStage,
    position: number,
    reason: FailureReason,
    attempt: number,
    maxAttempts: number,
  ): void => {
    const previous = stream;
    dropStream();
    if (previous) stopEncoding(previous.plan);
    backend.unload();
    const base = settings().recoveryBackoffMs ?? 2000;
    const delay = attempt <= 1 ? 0 : Math.min(MAX_BACKOFF_MS, base * 2 ** (attempt - 2));
    const request: LoadRequest = {
      stage,
      positionSeconds: position,
      status: 'loading',
      recovering: true,
    };
    log(`reconnecting (${reason}) at stage ${stage}, attempt ${attempt}/${maxAttempts}`);
    set({
      status: 'loading',
      positionSeconds: position,
      seekTargetSeconds: undefined,
      recovery: {
        attempt,
        maxAttempts,
        reason,
        retryAtMs: delay > 0 ? clock.now() + delay : undefined,
      },
    });
    if (delay === 0) {
      void loadStream(request);
      return;
    }
    recoveryTimer = clock.setTimeout(() => {
      recoveryTimer = undefined;
      void loadStream(request);
    }, delay);
  };

  /** How many reloads of the same stage a failure gets before escalating. */
  const recoveryAllowance = (context: FailureContext, failure: Failure): number => {
    if (failure.fatal === true) return 0;
    const max = Math.max(0, settings().maxRecoveryAttempts ?? 3);
    switch (failure.reason) {
      case 'network':
      case 'stall':
        return max;
      case 'loadTimeout':
      case 'startTimeout':
        // A slow first segment of a remux/transcode: one more try before escalating.
        return context.plan && usesServerEncoding(context.plan) ? Math.min(1, max) : 0;
      default:
        // decode / notSupported / unknown: at the start the stage does not
        // work (next stage now); after playback had run, try once more.
        return context.progressed ? Math.min(1, max) : 0;
    }
  };

  /** Decides between reloading the same stage, the next stage, or giving up. */
  const handleFailure = (context: FailureContext, failure: Failure): void => {
    const budget = recoveryBudget?.stage === context.stage ? recoveryBudget : undefined;
    const used = budget?.count ?? 0;
    const allowance = recoveryAllowance(context, failure);
    if (used < allowance) {
      recoveryBudget = { stage: context.stage, count: used + 1, anchor: context.position };
      scheduleRecovery(context.stage, context.position, failure.reason, used + 1, allowance);
      return;
    }
    recoveryBudget = undefined;
    const next = nextFallbackStage(context.stage, context.plan);
    const networkCause = failure.reason === 'network' || failure.reason === 'stall';
    if (!next || (networkCause && next === 'transcode')) {
      // Never re-encode the video because of a network problem.
      fail({
        code: 'playbackFailed',
        message: `Playback failed (${failure.code}${failure.detail ? `: ${failure.detail}` : ''})`,
        reason: failure.reason,
      });
      return;
    }
    // The device cannot play this stage of the item: later quality changes start above it.
    if (!networkCause) stageFloor = laterStage(stageFloor, next);
    set({
      recovery: undefined,
      fallback: { from: context.stage, to: next, reason: failure.reason },
    });
    void loadStream({
      stage: next,
      positionSeconds: context.position,
      status: 'loading',
      failedUrl: context.failedUrl,
    });
  };

  const streamFailed = (current: StreamState, failure: Failure): void => {
    if (stream !== current) return;
    const attempts = [...snapshot.attempts];
    const last = attempts[attempts.length - 1];
    if (last) {
      attempts[attempts.length - 1] = {
        ...last,
        error: {
          code: failure.code,
          reason: failure.reason,
          ...(failure.detail !== undefined ? { detail: failure.detail } : {}),
          ...(failure.httpStatus !== undefined ? { httpStatus: failure.httpStatus } : {}),
        },
      };
    }
    set({ attempts });
    log(`stream failed (${failure.reason}) at stage ${current.stage}`, failure.detail);
    handleFailure(
      {
        stage: current.stage,
        plan: current.plan,
        position: current.seeking ?? snapshot.positionSeconds,
        progressed: current.progressed,
        failedUrl: current.plan.url,
      },
      failure,
    );
  };

  /** Restarts at the current position with the server choosing the audio track. */
  const restartForAudio = (current: StreamState, position: number): void => {
    void loadStream({
      stage:
        current.plan.method === 'directPlay' && current.stage === 'direct'
          ? 'remux'
          : current.stage,
      positionSeconds: position,
      status: 'loading',
    });
  };

  // ------------------------------------------------------------ backend events

  const onLoaded = (current: StreamState, durationSeconds: number): void => {
    current.loaded = true;
    // The server delivered the stream: a pending quality change is done
    // (also while paused); later failures take the normal path.
    qualityChange = undefined;
    lastLoadedStage = current.stage;
    cancelTimer(watchdog);
    watchdog = undefined;
    if (snapshot.durationSeconds === undefined && Number.isFinite(durationSeconds)) {
      set({ durationSeconds: current.offset + durationSeconds });
    }
    if (snapshot.rate !== 1) backend.setRate(snapshot.rate);
    const queued = pendingSeek;
    pendingSeek = undefined;
    const startPosition =
      current.offset + (current.seekMode === 'native' ? current.plan.startSeconds : 0);
    if (!applyInitialAudio(current)) {
      if (current.stage === 'direct') {
        log('direct play cannot select the audio track; remuxing');
        restartForAudio(current, queued ?? startPosition);
        return;
      }
      log('backend cannot select the audio track');
    }
    if (snapshot.playWhenReady) {
      // A restart for a seek stays `seeking` until it plays.
      set({ status: snapshot.status === 'seeking' ? 'seeking' : 'ready' });
      backend.play();
      if (!current.progressed) armStartWatchdog(current);
    } else {
      applyPosition(startPosition, { status: 'paused', seekTargetSeconds: undefined });
    }
    if (queued !== undefined && Math.abs(queued - startPosition) > 0.5) {
      seekTo(queued, startPosition);
    } else if (!snapshot.playWhenReady && current.reportOnPlay) {
      // Restarted while paused (seek/track change): nothing will "play", report now.
      current.reportOnPlay = false;
      reporting.plan = current.plan;
      reportProgress();
    }
  };

  const onPlaying = (current: StreamState): void => {
    current.playingSeen = true;
    current.waitingForData = false;
    cancelStall();
    cancelTimer(endPauseTimer);
    endPauseTimer = undefined;
    if (!snapshot.playWhenReady) {
      backend.pause();
      return;
    }
    if (hold) {
      // The platform resumed on its own while held: keep holding.
      hold.ownPauses++;
      backend.pause();
      armStallWatchdog(current);
      return;
    }
    // `playing` before `seeked` (play() + seek() while loading): `seeked`
    // settles the state and starts reporting.
    if (current.seeking !== undefined) return;
    if (current.stalled) {
      // Playable again after a stall: build up a buffer first (if configured).
      // Not while a seek is unconfirmed: the buffer reported is the old one.
      current.stalled = false;
      if (snapshot.status === 'buffering' && !awaitingArrival(current) && startHold(current)) {
        return;
      }
    }
    // A seek still unconfirmed keeps its target until a position confirms it.
    set(
      awaitingArrival(current)
        ? { status: 'playing' }
        : { status: 'playing', seekTargetSeconds: undefined },
    );
    if (!reporting.started) {
      startReporting(current);
    } else if (current.reportOnPlay || reporting.lastPaused) {
      // After a restart the server learns the new play session from this progress.
      current.reportOnPlay = false;
      reporting.plan = current.plan;
      reportProgress();
    }
  };

  const applyPaused = (): void => {
    const status = snapshot.status;
    if (status === 'ended' || status === 'seeking' || status === 'loading') return;
    // While waiting for `playing`, a pause means `play()` was refused (autoplay policy):
    // show the paused state so the user can start it.
    set(status === 'ready' ? { status: 'paused', playWhenReady: false } : { status: 'paused' });
    if (reporting.started && !reporting.lastPaused) reportProgress();
  };

  const onPaused = (current: StreamState): void => {
    if (hold) {
      // The hold paused the backend itself: still `buffering`.
      if (hold.ownPauses > 0) {
        hold.ownPauses--;
        return;
      }
      // Paused by the platform (not by the hold): like a user pause, the
      // hold ends and playback stays paused.
      log('backend paused during a buffer hold');
      clearHold();
      cancelStall();
      set({ playWhenReady: false, status: 'paused' });
      if (reporting.started) reportProgress();
      return;
    }
    const status = snapshot.status;
    if (status === 'ended' || status === 'seeking' || status === 'loading') return;
    cancelStall();
    const end = snapshot.durationSeconds;
    if (
      snapshot.playWhenReady &&
      status !== 'ready' &&
      end !== undefined &&
      snapshot.positionSeconds >= end - END_PAUSE_WINDOW_SECONDS
    ) {
      // `<video>` fires `pause` right before `ended`: wait for `ended`.
      if (endPauseTimer === undefined) {
        endPauseTimer = clock.setTimeout(() => {
          endPauseTimer = undefined;
          if (stream === current) applyPaused();
        }, END_PAUSE_GRACE_MS);
      }
      return;
    }
    applyPaused();
  };

  const onSeeked = (current: StreamState, backendPosition: number): void => {
    if (current.seeking === undefined) return;
    current.seeking = undefined;
    const reported = current.offset + backendPosition;
    // TV pipelines report `seeked` before the position has moved: keep the
    // target (and the report at it) until a position confirms the seek.
    const landing = current.landing;
    const pending =
      landing !== undefined &&
      (!Number.isFinite(reported) || isStaleSeekPosition(reported, landing.stale, landing.target))
        ? landing
        : undefined;
    if (landing && !pending) {
      // A real arrival. While playing, the guard stays until the next time
      // update (a stale one right after it is still dropped); paused, none
      // will come, so it ends here.
      landing.arrived = true;
      if (!snapshot.playWhenReady) current.landing = undefined;
    }
    const stillWaiting = snapshot.playWhenReady && current.waitingForData;
    applyPosition(pending ? pending.target : reported, {
      status: !snapshot.playWhenReady ? 'paused' : stillWaiting ? 'buffering' : 'playing',
      seekTargetSeconds: pending?.target,
    });
    if (stillWaiting && current.progressed) armStallWatchdog(current);
    if (snapshot.playWhenReady && !reporting.started && current.playingSeen) {
      // `playing` arrived while the seek was in flight.
      startReporting(current);
    } else {
      reportProgress();
    }
  };

  /** Whether a native seek has neither a confirming time update nor a non-stale `seeked` yet. */
  const awaitingArrival = (current: StreamState): boolean =>
    current.landing !== undefined && !current.landing.arrived;

  /**
   * Safety valve: a position that keeps looking stale while playing, yet
   * advances, is real (the device landed elsewhere); the bar must not freeze.
   * A frozen old position (no advance) or a paused/buffering one never expires;
   * signs that the target is still loading restart the time (`SEEK_ACCEPT_MS`).
   */
  const staleSeekExpired = (landing: SeekLanding, position: number): boolean => {
    if (snapshot.status !== 'playing') {
      landing.staleSince = undefined;
      return false;
    }
    const now = clock.now();
    if (landing.staleSince === undefined || position < landing.staleFrom) {
      landing.staleSince = now;
      landing.staleFrom = position;
      return false;
    }
    return (
      now - landing.staleSince >= SEEK_ACCEPT_MS &&
      position - landing.staleFrom >= SEEK_ACCEPT_ADVANCE_SECONDS
    );
  };

  const onTimeUpdate = (current: StreamState, backendPosition: number, buffered: number): void => {
    if (current.seeking !== undefined || !Number.isFinite(backendPosition)) return;
    if (snapshot.status === 'seeking' || snapshot.status === 'loading') {
      if (!current.loaded) return;
    }
    const position = current.offset + backendPosition;
    const landing = current.landing;
    let accepted = false;
    if (landing) {
      // Still the old position (see `onSeeked`): dropped, so it moves neither
      // the bar nor the watchdogs.
      if (isStaleSeekPosition(position, landing.stale, landing.target)) {
        if (!staleSeekExpired(landing, position)) return;
        log(`seek to ${landing.target.toFixed(1)} s landed at ${position.toFixed(1)} s`);
        accepted = true;
      }
      current.landing = undefined;
    }
    let recovered = false;
    if (!current.progressed) {
      current.firstPosition ??= backendPosition;
      if (backendPosition - current.firstPosition >= 0.5) {
        current.progressed = true;
        cancelTimer(watchdog);
        watchdog = undefined;
        recovered = snapshot.recovery !== undefined || snapshot.fallback !== undefined;
      }
    }
    const patch: Partial<PlayerSnapshot> = {
      bufferedSeconds: Math.max(position, current.offset + buffered),
      ...(recovered ? { recovery: undefined, fallback: undefined } : {}),
      ...(landing ? { seekTargetSeconds: undefined } : {}),
    };
    if (stallTimer !== undefined && position !== snapshot.positionSeconds) {
      armStallWatchdog(current);
    }
    if (recoveryBudget && position >= recoveryBudget.anchor + RECOVERY_RESET_SECONDS) {
      recoveryBudget = undefined;
    }
    applyPosition(position, patch);
    if (accepted) reportProgress();
    if (hold?.stream === current) updateHold();
  };

  /**
   * Optional backend `progress`: data is arriving, so the watchdogs start
   * over, and the buffered end moves on (also while paused, when no
   * `timeupdate` comes).
   */
  const onLoadProgress = (current: StreamState, buffered: number | undefined): void => {
    const end =
      buffered !== undefined && Number.isFinite(buffered) ? current.offset + buffered : undefined;
    const landing = current.landing;
    if (landing && !landing.arrived) {
      // Data arriving without growing the buffer at the stale position is
      // for the target: it is still loading, so the safety valve waits.
      if (
        end === undefined ||
        landing.staleBuffered === undefined ||
        end <= landing.staleBuffered + STALE_BUFFER_GROWTH_SECONDS
      ) {
        landing.staleSince = undefined;
      }
      if (end !== undefined) landing.staleBuffered = Math.max(landing.staleBuffered ?? end, end);
    }
    if (
      end !== undefined &&
      current.loaded &&
      current.seeking === undefined &&
      !awaitingArrival(current) &&
      snapshot.status !== 'seeking' &&
      snapshot.status !== 'loading'
    ) {
      const bufferedEnd = Math.max(snapshot.positionSeconds, end);
      if (bufferedEnd !== snapshot.bufferedSeconds) set({ bufferedSeconds: bufferedEnd });
    }
    if (!current.loaded) {
      armLoadWatchdog(current);
    } else if (!current.progressed && watchdog !== undefined) {
      armStartWatchdog(current);
    }
    if (hold?.stream === current) {
      // Download activity: the hold is not stagnant (a slow segment may be
      // on its way). The stall watchdog still counts real growth only.
      hold.lastActivityAt = clock.now();
      updateHold();
      return;
    }
    if (stallTimer !== undefined) armStallWatchdog(current);
  };

  const onEnded = (): void => {
    if (!stream) return;
    const end = snapshot.durationSeconds ?? snapshot.positionSeconds;
    finishReporting({ positionSeconds: end });
    dropStream();
    recoveryBudget = undefined;
    // Cancelled by the user: the card does not come back at the end.
    const offer = nextEpisode !== undefined && !nextUpCancelled;
    const autoplay = offer && settings().autoplayNextEpisode;
    const ask = autoplay && askStillWatching();
    set({
      status: 'ended',
      positionSeconds: end,
      skipOffer: undefined,
      scrub: undefined,
      recovery: undefined,
      fallback: undefined,
      stillWatchingPrompt: ask,
      nextUp: nextEpisode ? sameNextUp(snapshot.nextUp, nextEpisode, offer, undefined) : undefined,
    });
    // Held (the UI covers the card): no surprise start; the card waits for a choice.
    if (autoplay && !ask && !nextUpHeld) startNextEpisode(true, true);
  };

  const onBackendEvent = (event: VideoBackendEvent): void => {
    const current = stream;
    if (disposed || current?.gen !== loadGen) return;
    switch (event.type) {
      case 'loaded':
        if (!current.loaded) onLoaded(current, event.durationSeconds);
        return;
      case 'playing':
        onPlaying(current);
        return;
      case 'paused':
        onPaused(current);
        return;
      case 'waiting':
        // The target is still loading: the safety valve starts over.
        if (current.landing) current.landing.staleSince = undefined;
        if (snapshot.status === 'playing') {
          set({ status: 'buffering' });
          if (current.progressed) {
            armStallWatchdog(current);
            // A real stall: the next `playing` may hold for a buffer.
            current.stalled = true;
          }
        } else if (
          snapshot.status === 'seeking' ||
          snapshot.status === 'ready' ||
          snapshot.status === 'loading'
        ) {
          // Remembered: once the seek settles it continues as buffering.
          current.waitingForData = true;
          // A seek that never gets its data is a stall as well.
          if (snapshot.status === 'seeking' && current.progressed) armStallWatchdog(current);
        }
        return;
      case 'seeked':
        onSeeked(current, event.positionSeconds);
        return;
      case 'timeupdate':
        onTimeUpdate(current, event.positionSeconds, event.bufferedSeconds);
        return;
      case 'ended':
        onEnded();
        return;
      case 'error':
        streamFailed(current, classifyError(event));
        return;
      case 'progress':
        onLoadProgress(current, event.bufferedSeconds);
        return;
      case 'audioTrackChanged':
        return;
      case 'audioTrackFailed':
        log('audio track switch failed in the backend', event.detail);
        if (current.plan.method === 'directPlay') {
          restartForAudio(current, current.seeking ?? snapshot.positionSeconds);
        }
        return;
      default:
        return;
    }
  };

  const unsubscribeBackend = backend.subscribe(onBackendEvent);

  // ------------------------------------------------------------ items

  const beginItem = async (
    target: MediaItem | string,
    options: StartOptions,
    auto: boolean,
  ): Promise<void> => {
    if (disposed) return;
    endItem();
    const session = itemSession;
    const signal = itemAbort.signal;
    const provided = typeof target === 'string' ? undefined : target;
    const itemId = typeof target === 'string' ? target : target.id;
    if (!auto) autoStartedInARow = 0;
    lastStart = { target, options };
    segments = [];
    skipTracker = undefined;
    nextEpisode = undefined;
    nextUpTracker = undefined;
    nextUpStart = undefined;
    nextUpCancelled = false;
    cueIndex = undefined;
    cueIndexFor = -1;
    cueKey = undefined;
    suspendedState = undefined;
    autoBurnInCandidate = undefined;
    bufferCap = undefined;
    capCandidate = undefined;
    stageFloor = 'direct';
    lastLoadedStage = undefined;
    mediaSourceId = options.mediaSourceId;
    set({
      ...INITIAL,
      status: 'loading',
      item: provided,
      playWhenReady: options.paused !== true,
      rate: snapshot.rate,
      maxBitrateOverride: bitrateOverride,
      qualityNotice: snapshot.qualityNotice,
    });

    selectionOverride = {};
    let item: MediaItem;
    try {
      const [details, caps] = await Promise.all([
        api.getItem(itemId, signal),
        Promise.resolve(deps.getCapabilities()),
      ]);
      if (session !== itemSession || isDisposed()) return;
      item = details;
      capabilities = caps;
    } catch (error) {
      if (session !== itemSession || isDisposed() || isAbortError(error)) return;
      failFromException(error);
      return;
    }

    const config = settings();
    const startSeconds =
      options.startSeconds ??
      (options.resume === false
        ? 0
        : resumePositionSeconds(item, {
            minSeconds: config.resumeMinSeconds,
            maxFraction: config.resumeMaxFraction,
          }));
    const source: MediaSource | undefined =
      item.mediaSources.find((s) => s.id === options.mediaSourceId) ?? item.mediaSources[0];
    mediaSourceId = options.mediaSourceId ?? source?.id;
    const defaults = source
      ? selectDefaultTracks(source, config.tracks, { capabilities })
      : { audioStreamIndex: undefined, subtitleStreamIndex: -1 };
    const explicitSubtitle =
      selectionOverride.subtitle !== undefined || options.subtitleStreamIndex !== undefined;
    selection = {
      audio: selectionOverride.audio ?? options.audioStreamIndex ?? defaults.audioStreamIndex,
      subtitle:
        selectionOverride.subtitle ?? options.subtitleStreamIndex ?? defaults.subtitleStreamIndex,
    };
    const skipped = explicitSubtitle
      ? undefined
      : source?.streams.find(
          (s) => s.type === 'subtitle' && s.index === defaults.skippedSubtitleStreamIndex,
        );
    autoBurnInCandidate = skipped?.index;
    set({
      item,
      durationSeconds: source?.durationSeconds ?? item.durationSeconds,
      positionSeconds: startSeconds,
      audioStreamIndex: selection.audio,
      subtitle: { index: selection.subtitle, status: selection.subtitle >= 0 ? 'pending' : 'off' },
      skippedSubtitle: skipped
        ? { index: skipped.index, forced: isForcedStream(skipped), reason: 'burnIn' }
        : undefined,
    });

    // Side data; never blocks playback.
    api.getMediaSegments(item.id, signal).then(
      (list) => {
        if (session !== itemSession || isDisposed()) return;
        segments = list;
        skipTracker = createSkipOfferTracker(list, settings().skip);
        nextUpTracker = undefined;
        nextUpStart = undefined;
        set({ segments: list });
      },
      (error: unknown) => {
        if (!isAbortError(error)) log('media segments unavailable', error);
      },
    );
    if (item.kind === 'Episode') {
      api.getEpisodeAfter(item, { signal, skipSpecials: config.skipSpecials ?? false }).then(
        (next) => {
          if (session !== itemSession || isDisposed() || !next) return;
          nextEpisode = next;
          set({ nextUp: { episode: next, visible: false, countdownSeconds: undefined } });
        },
        (error: unknown) => {
          if (!isAbortError(error)) log('next episode lookup failed', error);
        },
      );
    }

    await loadStream({ stage: 'direct', positionSeconds: startSeconds, status: 'loading' });
  };

  /**
   * Starts the next episode. `completed`: a deliberate move on from the
   * credits (card / countdown / skip outro): the current item is reported as
   * watched to the end, like `ended`, so it does not stay in "Continue watching".
   */
  const startNextEpisode = (auto: boolean, completed: boolean): void => {
    const next = nextEpisode;
    if (!next || isDisposed()) return;
    if (completed && reporting.started) {
      finishReporting({ positionSeconds: duration() ?? snapshot.positionSeconds });
    }
    autoStartedInARow = auto ? autoStartedInARow + 1 : 0;
    void beginItem(next, {}, true);
  };

  /** Whether "play next" now means "this one is finished" (card window / credits / ended). */
  const inCredits = (): boolean =>
    snapshot.status === 'ended' ||
    snapshot.nextUp?.visible === true ||
    (nextUpStart !== undefined && snapshot.positionSeconds >= nextUpStart);

  // ------------------------------------------------------------ seeking

  const clampPosition = (seconds: number): number => {
    const max = duration();
    const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    return max !== undefined ? Math.min(clamped, max) : clamped;
  };

  /** `origin`: where the backend is now, if not the snapshot's position (queued seek). */
  const seekTo = (target: number, origin?: number): void => {
    const current = stream;
    if (!current?.loaded) {
      pendingSeek = target;
      set({ seekTargetSeconds: target, positionSeconds: target });
      return;
    }
    // A seek is no stall: no buffer hold for it.
    current.stalled = false;
    releaseHold('seek');
    cancelStall();
    if (current.seekMode === 'native') {
      current.seeking = target;
      const previous = current.landing;
      current.landing = {
        target,
        // Consecutive seeks: the backend may still report the first origin or
        // any earlier target of the chain.
        stale: previous
          ? staleAfter(previous.stale, previous.target)
          : [origin ?? snapshot.positionSeconds],
        arrived: false,
        staleSince: undefined,
        staleFrom: 0,
        staleBuffered: undefined,
      };
      // Card, skip offer and cues at the target right away. Buffer updates
      // wait for the confirmation: a target outside the buffered range has none.
      const buffered = snapshot.bufferedSeconds;
      applyPosition(target, {
        status: 'seeking',
        seekTargetSeconds: target,
        bufferedSeconds:
          target >= snapshot.positionSeconds && target <= buffered ? buffered : target,
      });
      // The next episode may have started (card due at the target).
      if (stream !== current) return;
      backend.seek(target - current.offset);
      return;
    }
    void loadStream({ stage: current.stage, positionSeconds: target, status: 'seeking' });
  };

  const seek = (seconds: number): void => {
    if (disposed) return;
    userInput();
    const status = snapshot.status;
    const target = clampPosition(seconds);
    if (status === 'ended' && snapshot.item) {
      void beginItem(snapshot.item, { startSeconds: target }, false);
      return;
    }
    if (status === 'suspended' && suspendedState) {
      suspendedState = {
        ...suspendedState,
        options: { ...suspendedState.options, startSeconds: target },
      };
      set({ positionSeconds: target });
      return;
    }
    if (status === 'idle' || status === 'error' || status === 'stopped') return;
    seekTo(target);
  };

  const commitScrub = (): boolean => {
    cancelTimer(scrubTimer);
    scrubTimer = undefined;
    const state = snapshot.scrub;
    if (!state) return false;
    set({ scrub: undefined });
    seek(state.positionSeconds);
    return true;
  };

  // ------------------------------------------------------------ tracks

  const selectAudioTrack = (index: number): void => {
    if (disposed) return;
    userInput();
    const current = stream;
    if (index === selection.audio) return;
    if (!current) {
      // Not loaded yet: remembered for the (re)started request.
      selection.audio = index;
      selectionOverride.audio = index;
      set({ audioStreamIndex: index });
      return;
    }
    const target = current.plan.mediaSource.streams.find(
      (s) => s.type === 'audio' && s.index === index,
    );
    if (!target) return;
    const native =
      current.loaded &&
      current.plan.method === 'directPlay' &&
      !target.isExternal &&
      switchNativeAudio(current, target);
    selection.audio = index;
    set({ audioStreamIndex: index });
    if (native) {
      reportProgress();
      return;
    }
    const position = current.seeking ?? snapshot.positionSeconds;
    if (current.loaded) {
      // Direct play cannot pick the track (or the TV cannot decode it): the
      // server remuxes / transcodes the audio.
      restartForAudio(current, position);
      return;
    }
    void loadStream({ stage: current.stage, positionSeconds: position, status: 'loading' });
  };

  const selectSubtitleTrack = (index: number): void => {
    if (disposed) return;
    userInput();
    const normalized = index < 0 ? -1 : index;
    autoBurnInCandidate = undefined;
    if (snapshot.skippedSubtitle) set({ skippedSubtitle: undefined });
    if (normalized === selection.subtitle) return;
    selection.subtitle = normalized;
    const current = stream;
    if (!current) {
      selectionOverride.subtitle = normalized;
      set({ subtitle: { index: normalized, status: normalized >= 0 ? 'pending' : 'off' } });
      return;
    }
    const plan = current.plan;
    const burnedIn = plan.subtitleBurnedIn;
    const external = plan.externalSubtitles.some((s) => s.index === normalized);
    const restart = (): void => {
      set({ subtitle: { index: normalized, status: normalized >= 0 ? 'pending' : 'off' } });
      void loadStream({
        stage: current.stage,
        positionSeconds: current.seeking ?? snapshot.positionSeconds,
        status: 'loading',
      });
    };
    if (normalized < 0 || external) {
      if (burnedIn) {
        restart();
        return;
      }
      syncSubtitle(plan);
      reportProgress();
      return;
    }
    if (!plan.mediaSource.streams.some((s) => s.type === 'subtitle' && s.index === normalized)) {
      return;
    }
    restart(); // needs burn-in
  };

  // ------------------------------------------------------------ quality

  const setMaxBitrateOverride = (bitsPerSecond: number | undefined): void => {
    if (disposed) return;
    const value =
      bitsPerSecond !== undefined && Number.isFinite(bitsPerSecond) && bitsPerSecond > 0
        ? Math.round(bitsPerSecond)
        : undefined;
    if (value === bitrateOverride) return;
    userInput();
    const previous = bitrateOverride;
    bitrateOverride = value;
    // Another bitrate fills a size-capped platform buffer differently.
    bufferCap = undefined;
    capCandidate = undefined;
    set({ maxBitrateOverride: value });
    // Something to go back to if the server refuses the limit: the last
    // loaded stream (the oldest one if changes follow each other quickly).
    // Before the first stream loaded there is none: a refusal is an error.
    if (lastLoadedStage !== undefined) qualityChange ??= { previous, stage: lastLoadedStage };
    const current = stream;
    // Without a stream (details or PlaybackInfo pending, reconnecting, ended,
    // error, suspended) the next load uses the new limit; a request in
    // flight asks again (from `stageFloor`).
    if (!current) return;
    const position = current.seeking ?? pendingSeek ?? snapshot.positionSeconds;
    // From the first stage the item works with: a lower limit lets the server
    // transcode, a higher one (or automatic) allows direct play again, unless
    // direct play / remux already failed on this device for the item.
    void loadStream({ stage: stageFloor, positionSeconds: position, status: 'loading' });
  };

  // ------------------------------------------------------------ controller

  const controller: PlayerController = {
    get: () => snapshot,
    subscribe: (listener) => emitter.subscribe(listener),

    start(item, options = {}) {
      if (disposed) return Promise.resolve();
      return beginItem(item, options, false);
    },

    play() {
      if (disposed) return;
      userInput();
      if (snapshot.status === 'ended' && snapshot.item) {
        void beginItem(snapshot.item, { startSeconds: 0 }, false);
        return;
      }
      if (snapshot.status === 'suspended' && suspendedState) {
        suspendedState = {
          ...suspendedState,
          options: { ...suspendedState.options, paused: false },
        };
      }
      // Play during a buffer hold: the user wants it now.
      if (hold) {
        releaseHold('play');
        return;
      }
      if (snapshot.playWhenReady) return;
      set({ playWhenReady: true });
      if (stream?.loaded) {
        backend.play();
        if (!stream.progressed) armStartWatchdog(stream);
      }
    },

    pause() {
      if (disposed) return;
      userInput();
      if (snapshot.status === 'suspended' && suspendedState) {
        suspendedState = {
          ...suspendedState,
          options: { ...suspendedState.options, paused: true },
        };
      }
      if (!snapshot.playWhenReady) return;
      if (stream) stream.stalled = false;
      if (hold) {
        // The backend is paused already (no `paused` event will come).
        clearHold();
        cancelStall();
        set({ playWhenReady: false, status: 'paused' });
        if (reporting.started) reportProgress();
        return;
      }
      set({ playWhenReady: false });
      if (stream?.loaded) {
        // The start watchdog only runs while playback is wanted (the load
        // watchdog keeps running: loading does not depend on play/pause).
        cancelTimer(watchdog);
        watchdog = undefined;
        cancelStall();
        backend.pause();
      }
    },

    togglePlay() {
      // During a buffer hold the user sees a spinner: OK means "play now".
      if (snapshot.playWhenReady && snapshot.status !== 'ended' && !hold) controller.pause();
      else controller.play();
    },

    seek,

    seekBy(delta) {
      seek((snapshot.seekTargetSeconds ?? snapshot.positionSeconds) + delta);
    },

    setRate(rate) {
      if (disposed || !(rate > 0) || !Number.isFinite(rate)) return;
      userInput();
      set({ rate });
      if (stream?.loaded) backend.setRate(rate);
    },

    scrubStep(direction) {
      if (disposed || !stream) return;
      userInput();
      cancelTimer(scrubTimer);
      scrubTimer = undefined;
      set({
        scrub: scrubStep(snapshot.scrub, {
          direction,
          now: clock.now(),
          currentSeconds: snapshot.seekTargetSeconds ?? snapshot.positionSeconds,
          durationSeconds: duration(),
          policy: settings().scrub,
        }),
      });
    },

    scrubRelease() {
      if (disposed || !snapshot.scrub) return;
      cancelTimer(scrubTimer);
      scrubTimer = undefined;
      scrubTimer = clock.setTimeout(() => {
        scrubTimer = undefined;
        commitScrub();
      }, settings().scrub?.commitDelayMs ?? 800);
    },

    scrubCommit() {
      if (disposed) return false;
      return commitScrub();
    },

    scrubCancel() {
      if (disposed) return false;
      cancelTimer(scrubTimer);
      scrubTimer = undefined;
      if (!snapshot.scrub) return false;
      set({ scrub: undefined });
      return true;
    },

    selectAudioTrack,
    selectSubtitleTrack,
    setMaxBitrateOverride,

    skipSegment() {
      if (disposed) return;
      userInput();
      const offer = skipTracker?.offer;
      if (!offer || !skipTracker) return;
      const target = skipTracker.accept();
      if (target === undefined) return;
      const end = duration();
      if (
        offer.segment.type === 'Outro' &&
        nextEpisode &&
        !nextUpCancelled &&
        (end === undefined || target >= end - 1)
      ) {
        startNextEpisode(false, true);
        return;
      }
      set({ skipOffer: undefined });
      seekTo(clampPosition(target));
    },

    dismissSkip() {
      if (disposed) return;
      userInput();
      if (skipTracker?.dismiss()) set({ skipOffer: undefined });
    },

    playNext() {
      if (disposed) return;
      userInput();
      startNextEpisode(false, inCredits());
    },

    dismissNextUp() {
      if (disposed) return;
      userInput();
      nextUpCancelled = true;
      nextUpTracker?.dismiss();
      if (snapshot.nextUp) {
        set({
          nextUp: { ...snapshot.nextUp, visible: false, countdownSeconds: undefined },
          stillWatchingPrompt: false,
        });
      }
    },

    holdNextUp(held) {
      if (disposed || held === nextUpHeld) return;
      if (held) userInput();
      nextUpHeld = held;
      // Re-evaluate the card: the countdown stops while held and restarts in full afterwards.
      if (nextEpisode && snapshot.status !== 'ended' && nextUpTracker) {
        nextUpTracker.setCountdown(countdownEnabled());
        const card = nextUpTracker.state;
        set({
          nextUp: sameNextUp(snapshot.nextUp, nextEpisode, card.visible, card.remainingSeconds),
        });
      }
    },

    flushReports() {
      return stopOutbox.flush();
    },

    confirmStillWatching() {
      if (disposed) return;
      autoStartedInARow = 0;
      if (!snapshot.stillWatchingPrompt) return;
      set({ stillWatchingPrompt: false });
      startNextEpisode(false, true);
    },

    notifyUserActivity() {
      userInput();
    },

    retry() {
      if (disposed || snapshot.status !== 'error') return;
      userInput();
      if (snapshot.item) {
        void beginItem(
          snapshot.item,
          {
            startSeconds: snapshot.positionSeconds,
            audioStreamIndex: selection.audio,
            subtitleStreamIndex: selection.subtitle,
            mediaSourceId,
          },
          false,
        );
        return;
      }
      // The item details never arrived: start over with the original arguments.
      if (lastStart) void beginItem(lastStart.target, lastStart.options, false);
    },

    suspend() {
      if (disposed) return;
      const status = snapshot.status;
      if (
        status === 'idle' ||
        status === 'error' ||
        status === 'ended' ||
        status === 'suspended' ||
        status === 'stopped'
      ) {
        return;
      }
      const item = snapshot.item;
      const position = stream?.seeking ?? pendingSeek ?? snapshot.positionSeconds;
      let saved: { target: MediaItem | string; options: StartOptions };
      if (item) {
        saved = {
          target: item,
          options: {
            startSeconds: position,
            paused: !snapshot.playWhenReady,
            mediaSourceId,
            audioStreamIndex: selection.audio,
            subtitleStreamIndex: selection.subtitle,
          },
        };
      } else if (lastStart) {
        // Still fetching the item details: keep the original start arguments.
        saved = {
          target: lastStart.target,
          options: {
            ...lastStart.options,
            paused: !snapshot.playWhenReady,
            ...(pendingSeek !== undefined ? { startSeconds: pendingSeek } : {}),
            ...(selectionOverride.audio !== undefined
              ? { audioStreamIndex: selectionOverride.audio }
              : {}),
            ...(selectionOverride.subtitle !== undefined
              ? { subtitleStreamIndex: selectionOverride.subtitle }
              : {}),
          },
        };
      } else {
        return;
      }
      endItem({ positionSeconds: position });
      suspendedState = saved;
      set({
        status: 'suspended',
        positionSeconds: position,
        seekTargetSeconds: undefined,
        scrub: undefined,
        activeCues: [],
        recovery: undefined,
      });
    },

    resume() {
      if (disposed || snapshot.status !== 'suspended' || !suspendedState) return;
      const saved = suspendedState;
      void beginItem(saved.target, saved.options, true);
    },

    stop() {
      if (stopPromise) return stopPromise;
      endItem();
      set({ status: 'stopped' });
      disposed = true;
      unsubscribeBackend();
      backend.destroy();
      stopPromise = reportChain;
      return stopPromise;
    },
  };

  return controller;
}
