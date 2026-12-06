import { isAbortError } from '../http/errors';
import type { MediaItem, MediaSource, MediaStream } from '../library/types';
import type { MediaCapabilities } from '../playback/capabilities';
import { buildDeviceProfile } from '../playback/device-profile';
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
import { listAudioTracks, listSubtitleTracks, selectDefaultTracks } from '../playback/tracks';
import { getTrickplayInfo } from '../playback/trickplay';
import { createCueIndex, parseWebVtt, type CueIndex } from '../playback/webvtt';
import { Emitter } from '../util/subscribable';
import { secondsToTicks } from '../util/ticks';
import { createPlayerApi, type PlayerApi } from './api';
import {
  systemClock,
  type VideoBackendEvent,
  type VideoErrorCode,
  type VideoSource,
} from './backend';
import { scrubStep } from './scrubber';
import type {
  FallbackStage,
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

/** Subtitles the server cannot deliver as text (burned in). */
function predictsBurnIn(stream: MediaStream | undefined): boolean {
  if (!stream) return false;
  const codec = stream.codec?.toLowerCase();
  return stream.isTextSubtitle === false || codec === 'ass' || codec === 'ssa';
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
  /** Progress must be reported once this stream plays (after a restart). */
  reportOnPlay: boolean;
}

interface LoadRequest {
  readonly stage: FallbackStage;
  readonly positionSeconds: number;
  readonly status: PlayerStatus;
  /** URL of a failed attempt: an identical plan skips to the next stage. */
  readonly failedUrl?: string | undefined;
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
  let autoStartedInARow = 0;
  /** Track choices made before the item details arrived. */
  let selectionOverride: { audio?: number; subtitle?: number } = {};
  let suspendedState:
    | {
        item: MediaItem;
        position: number;
        playWhenReady: boolean;
        audio: number | undefined;
        subtitle: number;
      }
    | undefined;

  // Stream: one per load (stage, restart for seek/track change).
  let loadGen = 0;
  let loadAbort = new AbortController();
  let stream: StreamState | undefined;
  let pendingSeek: number | undefined;
  let watchdog: unknown;

  // Subtitles rendered by the client.
  let subtitleGen = 0;
  let cueIndex: CueIndex | undefined;
  let cueIndexFor = -1;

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
    enqueue('progress report', () => api.reportProgress(state));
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
      enqueue('stopped report', () => api.reportStopped(state));
    }
    reporting = { started: false, plan: undefined, lastPaused: false };
    for (const id of [...encodingSessions]) {
      encodingSessions.delete(id);
      enqueue('stopTranscoding', () => api.stopTranscoding(id));
    }
  };

  /** Drops the current stream (no reports). */
  const dropStream = (): void => {
    loadGen++;
    loadAbort.abort();
    loadAbort = new AbortController();
    cancelTimer(watchdog);
    watchdog = undefined;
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
    subtitleGen++;
    cancelTimer(scrubTimer);
    scrubTimer = undefined;
    backend.unload();
  };

  const duration = (): number | undefined => snapshot.durationSeconds;

  const userInput = (): void => {
    autoStartedInARow = 0;
  };

  const armWatchdog = (gen: number): void => {
    cancelTimer(watchdog);
    watchdog = undefined;
    watchdog = clock.setTimeout(() => {
      watchdog = undefined;
      if (stream?.gen === gen && !stream.progressed && snapshot.playWhenReady) {
        streamFailed('startTimeout', 'No playback progress after loading');
      }
    }, settings().startTimeoutMs ?? 20_000);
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
    settings().autoplayNextEpisode && !nextUpCancelled && !askStillWatching();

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
      nextUp = {
        episode: nextEpisode,
        visible: card?.visible ?? false,
        countdownSeconds: card?.remainingSeconds,
      };
    }
    set({
      ...patch,
      positionSeconds: position,
      activeCues: updateCues(position),
      activeSegment: activeSegment(segments, position),
      skipOffer: nextUp?.visible && skipOffer?.segment.type === 'Outro' ? undefined : skipOffer,
      nextUp,
    });
    if (due) startNextEpisode(true);
  };

  // ------------------------------------------------------------ subtitles

  const loadTextSubtitle = (index: number): void => {
    const plan = stream?.plan;
    const external = plan?.externalSubtitles.find((s) => s.index === index);
    if (!external) return;
    if (cueIndex && cueIndexFor === index) {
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
    set({ subtitle: { index, status: 'loading' }, activeCues: [] });
    api.fetchText(external.url, itemAbort.signal).then(
      (text) => {
        if (disposed || gen !== subtitleGen || session !== itemSession) return;
        cueIndex = createCueIndex(parseWebVtt(text).cues);
        cueIndexFor = index;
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

  // ------------------------------------------------------------ stream loading

  const fail = (error: PlayerError): void => {
    const position = snapshot.positionSeconds;
    finishReporting({ failed: true, positionSeconds: position });
    dropStream();
    backend.unload();
    set({ status: 'error', error, seekTargetSeconds: undefined, scrub: undefined });
  };

  const failFromException = (error: unknown): void => {
    if (error instanceof PlaybackError) {
      fail({ code: 'notPlayable', message: error.message, cause: error });
    } else {
      fail({
        code: 'requestFailed',
        message: error instanceof Error ? error.message : String(error),
        cause: error,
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
    const wanted = { audio: selection.audio, subtitle: selection.subtitle };
    set({
      status: request.status,
      stage: request.stage,
      positionSeconds: position,
      seekTargetSeconds: request.status === 'seeking' ? position : undefined,
      bufferedSeconds: position,
    });

    const config = settings();
    const deviceProfile = buildDeviceProfile(caps, {
      ...config.deviceProfile,
      ...(config.maxStreamingBitrate !== undefined
        ? { maxStreamingBitrate: config.maxStreamingBitrate }
        : {}),
    });
    const source = item.mediaSources.find((s) => s.id === mediaSourceId) ?? item.mediaSources[0];
    const selected = source?.streams.find(
      (s) => s.type === 'subtitle' && s.index === selection.subtitle,
    );
    const request0 = (burnIn: boolean): Promise<PlaybackPlan> =>
      api.getPlaybackInfo(item.id, {
        deviceProfile,
        mediaSourceId,
        startSeconds: position,
        audioStreamIndex: selection.audio,
        subtitleStreamIndex: burnIn ? selection.subtitle : -1,
        maxStreamingBitrate: config.maxStreamingBitrate,
        ...STAGE_OPTIONS[request.stage],
        signal,
      });

    let plan: PlaybackPlan;
    try {
      const burnIn = selection.subtitle >= 0 && predictsBurnIn(selected);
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
    } catch (error) {
      if (gen !== loadGen || isDisposed() || isAbortError(error)) return;
      failFromException(error);
      return;
    }

    // Tracks changed while the request was in flight: ask again with them.
    if (selection.audio !== wanted.audio || selection.subtitle !== wanted.subtitle) {
      pendingSeek ??= queuedSeek;
      await loadStream({ ...request, positionSeconds: position });
      return;
    }

    if (request.failedUrl !== undefined && plan.url === request.failedUrl) {
      // Same stream as the one that failed: no point in loading it again.
      const next = nextFallbackStage(request.stage, plan);
      if (next) {
        await loadStream({ ...request, stage: next });
      } else {
        fail({ code: 'playbackFailed', message: 'All playback methods failed' });
      }
      return;
    }

    const seekMode = seekModeOf(plan);
    const offset = seekMode === 'native' ? 0 : plan.startSeconds;
    stream = {
      gen,
      plan,
      stage: request.stage,
      offset,
      seekMode,
      loaded: false,
      progressed: false,
      firstPosition: undefined,
      seeking: undefined,
      reportOnPlay: reporting.started,
    };
    if (usesServerEncoding(plan) && plan.playSessionId) encodingSessions.add(plan.playSessionId);
    if (selection.audio === undefined && plan.audioStream) selection.audio = plan.audioStream.index;

    set({
      plan,
      stage: request.stage,
      attempts: [...snapshot.attempts, { stage: request.stage, method: plan.method }],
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
    armWatchdog(gen);
  };

  const streamFailed = (code: VideoErrorCode | 'startTimeout', detail?: string): void => {
    const current = stream;
    if (!current) return;
    const attempts = [...snapshot.attempts];
    const last = attempts[attempts.length - 1];
    if (last) {
      attempts[attempts.length - 1] = {
        ...last,
        error: detail === undefined ? { code } : { code, detail },
      };
    }
    set({ attempts });
    const next = nextFallbackStage(current.stage, current.plan);
    log(`stream failed (${code}) at stage ${current.stage}`, detail);
    if (!next) {
      fail({
        code: 'playbackFailed',
        message: `Playback failed (${code}${detail ? `: ${detail}` : ''})`,
      });
      return;
    }
    const position = current.seeking ?? snapshot.positionSeconds;
    void loadStream({
      stage: next,
      positionSeconds: position,
      status: 'loading',
      failedUrl: current.plan.url,
    });
  };

  // ------------------------------------------------------------ backend events

  const onLoaded = (current: StreamState, durationSeconds: number): void => {
    current.loaded = true;
    if (snapshot.durationSeconds === undefined && Number.isFinite(durationSeconds)) {
      set({ durationSeconds: current.offset + durationSeconds });
    }
    if (snapshot.rate !== 1) backend.setRate(snapshot.rate);
    const queued = pendingSeek;
    pendingSeek = undefined;
    const startPosition =
      current.offset + (current.seekMode === 'native' ? current.plan.startSeconds : 0);
    if (snapshot.playWhenReady) {
      // A restart for a seek stays `seeking` until it plays.
      set({ status: snapshot.status === 'seeking' ? 'seeking' : 'ready' });
      backend.play();
    } else {
      cancelTimer(watchdog);
      watchdog = undefined;
      applyPosition(startPosition, { status: 'paused', seekTargetSeconds: undefined });
    }
    if (queued !== undefined && Math.abs(queued - startPosition) > 0.5) {
      seekTo(queued);
    } else if (!snapshot.playWhenReady && current.reportOnPlay) {
      // Restarted while paused (seek/track change): nothing will "play", report now.
      current.reportOnPlay = false;
      reporting.plan = current.plan;
      reportProgress();
    }
  };

  const onPlaying = (current: StreamState): void => {
    if (!snapshot.playWhenReady) {
      backend.pause();
      return;
    }
    if (current.seeking !== undefined) return; // `seeked` settles the state
    set({ status: 'playing', seekTargetSeconds: undefined });
    if (!reporting.started) {
      reporting = { started: true, plan: current.plan, lastPaused: false };
      current.reportOnPlay = false;
      const state = reportState();
      enqueue('start report', () => api.reportStart(state));
      scheduleProgress();
    } else if (current.reportOnPlay || reporting.lastPaused) {
      // After a restart the server learns the new play session from this progress.
      current.reportOnPlay = false;
      reporting.plan = current.plan;
      reportProgress();
    }
  };

  const onPaused = (): void => {
    const status = snapshot.status;
    if (status === 'ended' || status === 'seeking' || status === 'loading') return;
    // While waiting for `playing`, a pause means `play()` was refused (autoplay policy):
    // show the paused state so the user can start it.
    set(status === 'ready' ? { status: 'paused', playWhenReady: false } : { status: 'paused' });
    if (reporting.started && !reporting.lastPaused) reportProgress();
  };

  const onSeeked = (current: StreamState, backendPosition: number): void => {
    if (current.seeking === undefined) return;
    current.seeking = undefined;
    const position = current.offset + backendPosition;
    applyPosition(position, {
      status: snapshot.playWhenReady ? 'playing' : 'paused',
      seekTargetSeconds: undefined,
    });
    reportProgress();
  };

  const onTimeUpdate = (current: StreamState, backendPosition: number, buffered: number): void => {
    if (current.seeking !== undefined || !Number.isFinite(backendPosition)) return;
    if (snapshot.status === 'seeking' || snapshot.status === 'loading') {
      if (!current.loaded) return;
    }
    const position = current.offset + backendPosition;
    if (!current.progressed) {
      current.firstPosition ??= backendPosition;
      if (backendPosition - current.firstPosition >= 0.5) {
        current.progressed = true;
        cancelTimer(watchdog);
        watchdog = undefined;
      }
    }
    applyPosition(position, { bufferedSeconds: Math.max(position, current.offset + buffered) });
  };

  const onEnded = (): void => {
    if (!stream) return;
    const end = snapshot.durationSeconds ?? snapshot.positionSeconds;
    finishReporting({ positionSeconds: end });
    dropStream();
    const autoplay =
      nextEpisode !== undefined && settings().autoplayNextEpisode && !nextUpCancelled;
    const ask = autoplay && askStillWatching();
    set({
      status: 'ended',
      positionSeconds: end,
      skipOffer: undefined,
      scrub: undefined,
      stillWatchingPrompt: ask,
      nextUp: nextEpisode
        ? { episode: nextEpisode, visible: true, countdownSeconds: undefined }
        : undefined,
    });
    if (autoplay && !ask) startNextEpisode(true);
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
        onPaused();
        return;
      case 'waiting':
        if (snapshot.status === 'playing') set({ status: 'buffering' });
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
        streamFailed(event.code, event.detail);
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
    segments = [];
    skipTracker = undefined;
    nextEpisode = undefined;
    nextUpTracker = undefined;
    nextUpStart = undefined;
    nextUpCancelled = false;
    cueIndex = undefined;
    cueIndexFor = -1;
    suspendedState = undefined;
    mediaSourceId = options.mediaSourceId;
    set({
      ...INITIAL,
      status: 'loading',
      item: provided,
      playWhenReady: options.paused !== true,
      rate: snapshot.rate,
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
      ? selectDefaultTracks(source, config.tracks)
      : { audioStreamIndex: undefined, subtitleStreamIndex: -1 };
    selection = {
      audio: selectionOverride.audio ?? options.audioStreamIndex ?? defaults.audioStreamIndex,
      subtitle:
        selectionOverride.subtitle ?? options.subtitleStreamIndex ?? defaults.subtitleStreamIndex,
    };
    set({
      item,
      durationSeconds: source?.durationSeconds ?? item.durationSeconds,
      positionSeconds: startSeconds,
      audioStreamIndex: selection.audio,
      subtitle: { index: selection.subtitle, status: selection.subtitle >= 0 ? 'pending' : 'off' },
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

  const startNextEpisode = (auto: boolean): void => {
    const next = nextEpisode;
    if (!next || isDisposed()) return;
    autoStartedInARow = auto ? autoStartedInARow + 1 : 0;
    void beginItem(next, {}, true);
  };

  // ------------------------------------------------------------ seeking

  const clampPosition = (seconds: number): number => {
    const max = duration();
    const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    return max !== undefined ? Math.min(clamped, max) : clamped;
  };

  const seekTo = (target: number): void => {
    const current = stream;
    if (!current?.loaded) {
      pendingSeek = target;
      set({ seekTargetSeconds: target, positionSeconds: target });
      return;
    }
    if (current.seekMode === 'native') {
      current.seeking = target;
      set({ status: 'seeking', seekTargetSeconds: target, positionSeconds: target });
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
      suspendedState = { ...suspendedState, position: target };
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
    const streams = current.plan.mediaSource.streams;
    const embedded = streams.filter((s) => s.type === 'audio' && !s.isExternal);
    const position = embedded.findIndex((s) => s.index === index);
    if (position < 0 && !streams.some((s) => s.type === 'audio' && s.index === index)) return;
    const native =
      current.loaded &&
      current.plan.method === 'directPlay' &&
      capabilities?.canSwitchAudioTracks === true &&
      position >= 0 &&
      backend.setAudioTrack?.(position) === true;
    selection.audio = index;
    if (native) {
      set({ audioStreamIndex: index });
      reportProgress();
      return;
    }
    set({ audioStreamIndex: index });
    void loadStream({
      stage: current.stage,
      positionSeconds: current.seeking ?? snapshot.positionSeconds,
      status: 'loading',
    });
  };

  const selectSubtitleTrack = (index: number): void => {
    if (disposed) return;
    userInput();
    const normalized = index < 0 ? -1 : index;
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
        suspendedState = { ...suspendedState, playWhenReady: true };
      }
      if (snapshot.playWhenReady) return;
      set({ playWhenReady: true });
      if (stream?.loaded) {
        backend.play();
        if (!stream.progressed) armWatchdog(stream.gen);
      }
    },

    pause() {
      if (disposed) return;
      userInput();
      if (snapshot.status === 'suspended' && suspendedState) {
        suspendedState = { ...suspendedState, playWhenReady: false };
      }
      if (!snapshot.playWhenReady) return;
      set({ playWhenReady: false });
      cancelTimer(watchdog);
      watchdog = undefined;
      if (stream?.loaded) backend.pause();
    },

    togglePlay() {
      if (snapshot.playWhenReady && snapshot.status !== 'ended') controller.pause();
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
        (end === undefined || target >= end - 1)
      ) {
        startNextEpisode(false);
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
      startNextEpisode(false);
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

    confirmStillWatching() {
      if (disposed) return;
      autoStartedInARow = 0;
      if (!snapshot.stillWatchingPrompt) return;
      set({ stillWatchingPrompt: false });
      startNextEpisode(false);
    },

    notifyUserActivity() {
      userInput();
    },

    retry() {
      if (disposed || snapshot.status !== 'error' || !snapshot.item) return;
      userInput();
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
    },

    suspend() {
      if (disposed) return;
      const status = snapshot.status;
      const item = snapshot.item;
      if (
        !item ||
        status === 'idle' ||
        status === 'error' ||
        status === 'ended' ||
        status === 'suspended'
      ) {
        return;
      }
      const position = stream?.seeking ?? pendingSeek ?? snapshot.positionSeconds;
      const saved = {
        item,
        position,
        playWhenReady: snapshot.playWhenReady,
        audio: selection.audio,
        subtitle: selection.subtitle,
      };
      endItem({ positionSeconds: position });
      suspendedState = saved;
      set({
        status: 'suspended',
        positionSeconds: position,
        seekTargetSeconds: undefined,
        scrub: undefined,
        activeCues: [],
      });
    },

    resume() {
      if (disposed || snapshot.status !== 'suspended' || !suspendedState) return;
      const saved = suspendedState;
      void beginItem(
        saved.item,
        {
          startSeconds: saved.position,
          paused: !saved.playWhenReady,
          mediaSourceId,
          audioStreamIndex: saved.audio,
          subtitleStreamIndex: saved.subtitle,
        },
        true,
      );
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
