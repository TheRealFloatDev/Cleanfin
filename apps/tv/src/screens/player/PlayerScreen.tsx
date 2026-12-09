import {
  getItemImageUrl,
  reportPlaybackStopped,
  type MediaCapabilities,
  type MediaItem,
  type PlayerController,
  type StartOptions,
} from '@cleanfin/core';
import {
  createFocusable,
  FocusGroup,
  useFocusedNode,
  useFocusManager,
  useInputMode,
  useMediaHandler,
  type WheelInput,
} from '@cleanfin/focus';
import { Artwork, Dialog, IconPause, IconPlay } from '@cleanfin/ui';
import { useQueryClient } from '@tanstack/solid-query';
import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
  untrack,
  type JSX,
} from 'solid-js';
import { useI18n } from '../../i18n';
import { createPlayerInput, type PlayerDirection } from '../../player/input';
import { createOsdVisibility } from '../../player/osd';
import { shouldFocusSkip } from '../../player/skip';
import { playerServices, type PlayerBackend } from '../../player/services';
import { playerSettingsFrom } from '../../player/settings';
import { createPlayerState } from '../../player/state';
import type { StatsDevice, StatsInput } from '../../player/stats';
import { usePlatform } from '../../platform/context';
import {
  onScreenActivate,
  onScreenDeactivate,
  useRouter,
  useScreen,
  type ScreenProps,
} from '../../router';
import { useActiveSession } from '../../session';
import { useSettings } from '../../settings';
import type { ScreenParams } from '../params';
import { BufferIndicator } from './BufferIndicator';
import { ErrorOverlay } from './ErrorOverlay';
import { NextUpCard } from './NextUpCard';
import { Osd } from './Osd';
import { PlayerPanel, type PanelTab } from './PlayerPanel';
import { SCRUB_BAR_ID } from './ScrubBar';
import { SkipButton } from './SkipButton';
import { StatsOverlay } from './StatsOverlay';
import { SubtitleRenderer } from './SubtitleRenderer';
import './player.css';

/** Spinner only for waits longer than this (a quick seek shows nothing). */
export const SPINNER_DELAY_MS = 600;
/** How long the "subtitles stay off" notice is shown. */
export const NOTICE_MS = 6000;
/** Wheel: one step per this much scrolling (pixels; lines × 40). */
const WHEEL_STEP_PX = 120;
const WHEEL_SEEK_SECONDS = 10;
const SURFACE_ID = 'player-surface';

/** `WebosPlatform.getSystemInfo` (duck-typed: the browser platform has none). */
interface SystemInfoSource {
  getSystemInfo?: () => Promise<{
    webosVersion: number;
    chromium: number | null;
    modelName: string | null;
    firmwareVersion: string | null;
  }>;
}

/**
 * The player: full-screen `<video>` (lowest layer), subtitles, OSD, skip
 * button, next-up card, panel, stats and error overlays.
 *
 * One controller per screen instance. Snapshot fields are bound one signal
 * each (`createPlayerState`), so a position update only touches the OSD –
 * and nothing at all while the OSD is hidden.
 */
export function PlayerScreen(props: ScreenProps<ScreenParams['player']>): JSX.Element {
  const i18n = useI18n();
  const platform = usePlatform();
  const settingsStore = useSettings();
  const session = useActiveSession();
  const router = useRouter();
  const screen = useScreen();
  const queryClient = useQueryClient();
  const inputMode = useInputMode();
  const focusManager = useFocusManager();
  const focusedNode = useFocusedNode();
  const pointerMode = (): boolean => inputMode() === 'pointer';
  // eslint-disable-next-line solid/reactivity -- params of a screen never change
  const params = props.params;

  // ---- video + controller -------------------------------------------------
  const video = document.createElement('video');
  video.className = 'player__video';
  video.setAttribute('playsinline', '');
  video.setAttribute('preload', 'auto');
  video.setAttribute('data-testid', 'player-video');

  const [capabilities, setCapabilities] = createSignal<MediaCapabilities>();
  const backend: PlayerBackend = playerServices.createBackend(video, platform);
  const controller: PlayerController = playerServices.createController({
    session,
    backend,
    getCapabilities: () => {
      const result = platform.getMediaCapabilities();
      void result.then(setCapabilities, () => undefined);
      return result;
    },
    settings: () => playerSettingsFrom(settingsStore.settings, i18n.locale()),
    // Stops survive a closed app / dead connection and are re-sent later.
    stopOutbox: playerServices.stopOutbox(session.profileId, platform.storage, (stopState) =>
      reportPlaybackStopped(session, stopState, { keepalive: true }),
    ),
  });
  const state = createPlayerState(controller);

  const startOptions = (): StartOptions => ({
    resume: params.startFromBeginning !== true,
    startSeconds: params.startFromBeginning === true ? 0 : undefined,
    mediaSourceId: params.mediaSourceId,
  });

  // ---- teardown -------------------------------------------------------------
  /** Items that played on this screen (`id` → series id), for `onPlaybackClosed`. */
  const played = new Map<string, string | undefined>();
  createEffect(() => {
    const item = state.item();
    if (item && state.status() === 'playing' && !played.has(item.id)) {
      played.set(item.id, item.seriesId);
    }
  });
  let tornDown = false;
  const [closed, setClosed] = createSignal(false);
  const teardown = (): void => {
    if (tornDown) return;
    tornDown = true;
    setClosed(true);
    platform.setScreensaverEnabled(true);
    void controller.stop().then(() => {
      void queryClient.invalidateQueries({ queryKey: session.key() });
      for (const [itemId, seriesId] of played) {
        try {
          playerServices.onPlaybackClosed(itemId, seriesId);
        } catch (error) {
          console.warn('[cleanfin/player] onPlaybackClosed failed', error);
        }
      }
    });
  };
  onCleanup(teardown);

  let exiting = false;
  const exit = (): void => {
    if (exiting) return;
    exiting = true;
    if (!router.back()) teardown();
  };

  onScreenDeactivate(() => {
    if (untrack(screen.phase) === 'leaving') teardown();
    else controller.pause();
  });

  onMount(() => {
    void controller.start(params.itemId, startOptions());
  });

  // App in the background: release the stream (reports progress), restart on return.
  onCleanup(
    platform.visibility.subscribe((visibility) => {
      if (tornDown) return;
      if (visibility === 'hidden') controller.suspend();
      else controller.resume();
    }),
  );

  // App closed (webOS: the page goes away): report the stop with a keepalive
  // request right away; the persisted outbox re-sends it if that fails.
  const onPageHide = (event: Event): void => {
    if (tornDown) return;
    controller.suspend();
    void controller.flushReports();
    // Kept in the back/forward cache (browser): `resume()` on return.
    if (!(event as Partial<PageTransitionEvent>).persisted) teardown();
  };
  const onOnline = (): void => {
    void controller.flushReports();
  };
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onPageHide);
  window.addEventListener('online', onOnline);
  onCleanup(() => {
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('beforeunload', onPageHide);
    window.removeEventListener('online', onOnline);
  });

  // ---- derived state ----------------------------------------------------------
  const status = state.status;
  const [panelOpen, setPanelOpen] = createSignal(false);
  const [panelTab, setPanelTab] = createSignal<PanelTab>('info');
  const [statsVisible, setStatsVisible] = createSignal(
    untrack(() => settingsStore.settings.advanced.statsOverlay),
  );
  const [hoverSeconds, setHoverSeconds] = createSignal<number>();
  const nextUpVisible = (): boolean => state.nextUp()?.visible === true;
  const failed = (): boolean => status() === 'error';
  const nextUpShown = (): boolean =>
    nextUpVisible() && !panelOpen() && !failed() && !state.stillWatchingPrompt();

  // A plain pause (nothing else on screen, nothing loading): the controls stay
  // for a while, then hide and the still frame dims (OLED care). Any other
  // pause (buffering, seeking, a prompt, a skip offer …) keeps the OSD pinned.
  const plainPause = (): boolean =>
    !state.playWhenReady() &&
    status() === 'paused' &&
    state.recovery() === undefined &&
    state.skipOffer() === undefined &&
    !nextUpVisible() &&
    !state.stillWatchingPrompt();
  const osd = createOsdVisibility({
    pinned: () =>
      panelOpen() ||
      state.scrub() !== undefined ||
      (!state.playWhenReady() && !plainPause()) ||
      status() === 'idle' ||
      status() === 'loading' ||
      status() === 'ready' ||
      status() === 'ended' ||
      status() === 'suspended',
    paused: plainPause,
    pauseIdleAfterMs: devPauseIdleMs(),
  });
  // A pointer resting on the bar does not pin the OSD (moving it is activity):
  // once the OSD hides after its idle time, the trickplay preview goes too.
  createEffect(
    on(osd.visible, (visible) => {
      if (!visible) setHoverSeconds(undefined);
    }),
  );
  // Hidden behind the panel and dialogs (pinned meanwhile, so it is back when they close).
  const osdShown = (): boolean =>
    osd.visible() && !failed() && !panelOpen() && !state.stillWatchingPrompt();

  // The bar is a pointer target. When focus repair lands on it with keys
  // (e.g. the skip button vanished), hand the D-pad back to the surface so
  // OK / long OK keep their surface meaning.
  createEffect(
    on(focusedNode, (node) => {
      if (node?.id !== SCRUB_BAR_ID || untrack(inputMode) !== 'keys') return;
      focusManager.focus(SURFACE_ID, 'restore');
    }),
  );

  // Screensaver off only while something plays (or is about to).
  createEffect(() => {
    if (closed()) return;
    const s = status();
    const active =
      state.playWhenReady() &&
      s !== 'error' &&
      s !== 'ended' &&
      s !== 'stopped' &&
      s !== 'suspended' &&
      s !== 'idle';
    platform.setScreensaverEnabled(!active);
  });

  // The panel covers the next-up card: hold its countdown (and the autoplay at
  // the end) while open; the card comes back with a fresh countdown.
  createEffect(
    on(
      panelOpen,
      (open) => {
        if (closed()) return;
        controller.holdNextUp(open);
      },
      { defer: true },
    ),
  );

  // Played to the end and nothing more to offer: leave.
  createEffect(() => {
    if (status() === 'ended' && !nextUpVisible() && !state.stillWatchingPrompt()) exit();
  });

  // Delayed spinner for loading / buffering / seeking.
  const busy = (): boolean => {
    const s = status();
    return s === 'idle' || s === 'loading' || s === 'ready' || s === 'buffering' || s === 'seeking';
  };
  const [spinner, setSpinner] = createSignal(false);
  createEffect(
    on(busy, (isBusy) => {
      setSpinner(false);
      if (!isBusy) return;
      const id = window.setTimeout(() => setSpinner(true), SPINNER_DELAY_MS);
      onCleanup(() => {
        window.clearTimeout(id);
      });
    }),
  );

  // Backdrop until the very first frame of this screen's playback.
  const [started, setStarted] = createSignal(false);
  createEffect(() => {
    const s = status();
    if (s === 'playing' || s === 'paused' || s === 'buffering' || s === 'seeking') setStarted(true);
  });
  const backdrop = createMemo(() => {
    const item = state.item();
    return item
      ? getItemImageUrl(session.api, item, 'Backdrop', { maxWidth: 1920, quality: 80 })
      : undefined;
  });

  // Next to the spinner: a reconnect (same stage, "2 of 3") or a fallback to
  // the next stage after a failed attempt. (A buffer hold shows its own
  // progress ring instead, see `BufferIndicator`.)
  const busyText = (): string | undefined => {
    const recovery = state.recovery();
    if (recovery) {
      return i18n.t('player.reconnecting', {
        attempt: recovery.attempt,
        max: recovery.maxAttempts,
      });
    }
    if (state.fallback() && (status() === 'loading' || status() === 'ready')) {
      return i18n.t('player.adjusting');
    }
    return undefined;
  };
  // Reconnecting shows at once (no delay: the user should know what happens).
  const reconnecting = (): boolean => state.recovery() !== undefined;

  // Short notices: "subtitles stay off" (they would need burning in), and a
  // quality the server refused (the previous one plays on).
  const [notice, setNotice] = createSignal<{ kind: 'subtitle' | 'quality'; text: string }>();
  let noticeTimer: number | undefined;
  const showNotice = (kind: 'subtitle' | 'quality', text: string): void => {
    window.clearTimeout(noticeTimer);
    setNotice({ kind, text });
    noticeTimer = window.setTimeout(() => {
      setNotice(undefined);
    }, NOTICE_MS);
  };
  onCleanup(() => {
    window.clearTimeout(noticeTimer);
  });
  createEffect(
    on(state.skippedSubtitle, (skipped) => {
      if (skipped) {
        showNotice(
          'subtitle',
          i18n.t(skipped.forced ? 'player.skippedForcedSubtitle' : 'player.skippedSubtitle'),
        );
      } else if (untrack(notice)?.kind === 'subtitle') {
        window.clearTimeout(noticeTimer);
        setNotice(undefined);
      }
    }),
  );
  createEffect(
    on(state.qualityNotice, (refused) => {
      if (refused) showNotice('quality', i18n.t('player.quality.rejected'));
    }),
  );

  // Short play/pause symbol in the middle.
  const [feedback, setFeedback] = createSignal<{ kind: 'play' | 'pause'; n: number }>();
  let feedbackTimer: number | undefined;
  const showFeedback = (kind: 'play' | 'pause'): void => {
    setFeedback({ kind, n: (untrack(feedback)?.n ?? 0) + 1 });
    window.clearTimeout(feedbackTimer);
    feedbackTimer = window.setTimeout(() => {
      setFeedback(undefined);
    }, 700);
  };
  onCleanup(() => {
    window.clearTimeout(feedbackTimer);
  });

  // ---- input ------------------------------------------------------------------
  const toggleStats = (): void => {
    setStatsVisible((v) => !v);
  };
  const openPanel = (): void => {
    if (failed() || untrack(state.item) === undefined) return;
    setPanelOpen(true);
  };
  const closePanel = (): void => {
    setPanelOpen(false);
    osd.show();
  };
  const input = createPlayerInput({
    controller,
    osd,
    openPanel,
    exit,
    feedback: showFeedback,
    toggleStats,
  });
  const direction = (dir: PlayerDirection): boolean => input.direction(dir);

  useMediaHandler((action) => {
    if (failed() || panelOpen()) {
      // In the panel only play/pause/stop act (scrubbing would be invisible).
      if (action === 'stop') return input.media(action);
      if (action === 'play' || action === 'pause' || action === 'playPause') {
        return input.media(action);
      }
      return false;
    }
    return input.media(action);
  });

  let lastActivity = 0;
  let lastPointer = '';
  const onPointerMove = (e: MouseEvent): void => {
    // A synthetic move (layout changed under a resting pointer) is no activity.
    const at = `${String(e.clientX)},${String(e.clientY)}`;
    if (at === lastPointer) return;
    lastPointer = at;
    osd.show();
    const now = Date.now();
    if (now - lastActivity > 1000) {
      lastActivity = now;
      controller.notifyUserActivity();
    }
  };

  let wheelAccumulated = 0;
  const onWheel = (wheel: WheelInput): boolean => {
    // Dimmed pause: scrolling only brings the controls back.
    if (osd.dimmed()) {
      wheelAccumulated = 0;
      osd.show();
      return true;
    }
    const primary = Math.abs(wheel.deltaX) > Math.abs(wheel.deltaY) ? wheel.deltaX : wheel.deltaY;
    const px =
      wheel.deltaMode === 1 ? primary * 40 : wheel.deltaMode === 2 ? primary * 800 : primary;
    if (wheelAccumulated !== 0 && Math.sign(px) !== Math.sign(wheelAccumulated)) {
      wheelAccumulated = 0;
    }
    wheelAccumulated += px;
    if (Math.abs(wheelAccumulated) >= WHEEL_STEP_PX) {
      const steps = Math.trunc(wheelAccumulated / WHEEL_STEP_PX);
      wheelAccumulated -= steps * WHEEL_STEP_PX;
      controller.seekBy(steps * WHEEL_SEEK_SECONDS);
      osd.show();
    }
    return true;
  };

  // The controller restarts from the original `start()` arguments when the
  // item details never arrived.
  const retry = (): void => {
    controller.retry();
  };

  // ---- stats ------------------------------------------------------------------
  const [systemInfo, setSystemInfo] = createSignal<Partial<StatsDevice>>({});
  createEffect(() => {
    if (!statsVisible()) return;
    const source = platform as unknown as SystemInfoSource;
    if (typeof source.getSystemInfo !== 'function') return;
    void source.getSystemInfo().then((info) => {
      setSystemInfo({
        webosVersion: info.webosVersion,
        chromium: info.chromium,
        model: info.modelName,
        firmware: info.firmwareVersion,
      });
    });
  });
  const readStats = (): StatsInput => {
    const quality = videoQuality(video);
    return {
      snapshot: controller.get(),
      capabilities: capabilities(),
      engine: backend.engine?.(),
      video: {
        width: video.videoWidth,
        height: video.videoHeight,
        droppedFrames: quality?.dropped,
        totalFrames: quality?.total,
      },
      device: {
        platformId: platform.id,
        userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent,
        ...systemInfo(),
      },
      appVersion: __APP_VERSION__,
      serverVersion: session.profile.server.version,
      maxBitrate: settingsStore.settings.maxBitrate,
      rebufferSeconds: settingsStore.settings.advanced.rebufferSeconds,
    };
  };

  const imageUrl = (episode: MediaItem): string | undefined =>
    getItemImageUrl(session.api, episode, 'Thumb', { maxWidth: 480 });

  onScreenActivate(() => {
    osd.show();
  });

  return (
    <FocusGroup
      class="player"
      classList={{ 'is-idle': !osdShown() && !panelOpen(), 'is-dimmed': osd.dimmed() }}
      data-testid="screen-player"
      data-status={status()}
      orientation="free"
      preferredChild={SURFACE_ID}
      rememberLast={false}
      onBack={() => input.back()}
      onWheel={onWheel}
      onMouseMove={onPointerMove}
    >
      {video}
      <div class="player__dim" data-testid="player-dim" />
      <Show when={!started()}>
        <div class="player__backdrop">
          <Show when={backdrop()}>
            {(src) => <Artwork src={src()} width={1920} height={1080} radius={0} />}
          </Show>
          <div class="player__backdrop-scrim" />
        </div>
      </Show>
      <Surface
        onDirection={direction}
        onSelect={() => {
          input.select();
        }}
        onLongSelect={() => {
          input.longSelect();
        }}
      />
      <SubtitleRenderer
        cues={state.activeCues}
        style={settingsStore.settings.subtitleStyle}
        raised={osdShown()}
        narrow={nextUpShown()}
      />
      <Show when={notice()}>
        {(current) => (
          <div
            class="player__notice"
            data-testid="player-notice"
            data-kind={current().kind}
            role="status"
          >
            {current().text}
          </div>
        )}
      </Show>
      <Show when={feedback()} keyed>
        {(f) => (
          <div class="player__feedback" data-testid="player-feedback" data-kind={f.kind}>
            {f.kind === 'play' ? <IconPlay size={64} /> : <IconPause size={64} />}
          </div>
        )}
      </Show>
      <BufferIndicator
        visible={(spinner() || reconnecting()) && !failed()}
        hold={state.rebuffer()}
        text={busyText()}
      />
      <Osd
        state={state}
        visible={osdShown()}
        hoverSeconds={hoverSeconds()}
        onHover={setHoverSeconds}
        onPointerSeek={(seconds) => {
          controller.seek(seconds);
          osd.show();
        }}
        onBarSelect={() => {
          input.select();
        }}
        onDirection={direction}
        pointerMode={pointerMode}
      />
      <SkipButton
        offer={panelOpen() || failed() ? undefined : state.skipOffer()}
        raised={osdShown()}
        autoFocus={() =>
          !panelOpen() &&
          shouldFocusSkip(untrack(state.skipOffer), controller.get().positionSeconds, {
            scrubbing: controller.get().scrub !== undefined,
            seeking: controller.get().seekTargetSeconds !== undefined,
          })
        }
        onSkip={() => {
          controller.skipSegment();
        }}
        onDirection={direction}
      />
      <NextUpCard
        offer={state.nextUp()}
        visible={nextUpShown()}
        // Paused, buffering, seeking or held behind the panel: the countdown stands.
        running={status() === 'playing' && !panelOpen()}
        raised={osdShown()}
        imageUrl={imageUrl}
        autoFocus={() => !panelOpen()}
        onDirection={direction}
        onPlay={() => {
          controller.playNext();
        }}
        onCancel={() => {
          controller.dismissNextUp();
          // Back to the surface (OK = play/pause), not to whatever button
          // focus repair would find (e.g. "Skip Credits", which would end the item).
          focusManager.focus(SURFACE_ID, 'restore');
        }}
      />
      <StatsOverlay visible={statsVisible()} read={readStats} />
      <PlayerPanel
        open={panelOpen()}
        tab={panelTab()}
        onTab={setPanelTab}
        onClose={closePanel}
        state={state}
        api={session.api}
        statsVisible={statsVisible()}
        onToggleStats={toggleStats}
        onSeek={(seconds) => {
          controller.seek(seconds);
        }}
        onAudio={(index) => {
          controller.selectAudioTrack(index);
        }}
        onSubtitle={(index) => {
          controller.selectSubtitleTrack(index);
        }}
        onRate={(rate) => {
          controller.setRate(rate);
        }}
        maxBitrate={settingsStore.settings.maxBitrate}
        onQuality={(bitsPerSecond) => {
          controller.setMaxBitrateOverride(bitsPerSecond);
        }}
      />
      <ErrorOverlay
        error={failed() ? state.error() : undefined}
        attempts={state.attempts()}
        onRetry={retry}
        onBack={exit}
      />
      <Dialog
        open={state.stillWatchingPrompt()}
        title={i18n.t('player.stillWatching')}
        message={
          state.nextUp()
            ? i18n.t('player.stillWatchingBody', {
                title: episodeTitle(state.nextUp()?.episode),
              })
            : undefined
        }
        actions={[
          {
            label: i18n.t('player.continueWatching'),
            icon: IconPlay,
            preferred: true,
            onSelect: () => {
              controller.confirmStillWatching();
            },
          },
          { label: i18n.t('player.stop'), onSelect: exit },
        ]}
        onClose={exit}
      />
    </FocusGroup>
  );
}

function episodeTitle(item: MediaItem | undefined): string {
  return item?.name ?? '';
}

/**
 * Development only: `?devPauseIdle=<ms>` shortens the pause idle time (browser
 * checks). `undefined` (the default `PAUSE_IDLE_MS`) in production bundles.
 */
function devPauseIdleMs(): number | undefined {
  if (!import.meta.env.DEV || typeof location === 'undefined') return undefined;
  const ms = Number(new URLSearchParams(location.search).get('devPauseIdle'));
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

/** Invisible full-screen focus leaf: owns the D-pad while nothing else is focused. */
function Surface(props: {
  onDirection: (dir: PlayerDirection) => boolean;
  onSelect: () => void;
  onLongSelect: () => void;
}): JSX.Element {
  const focusable = createFocusable({
    id: SURFACE_ID,
    onDirection: (dir) => props.onDirection(dir),
    onSelect: () => {
      props.onSelect();
    },
    onLongSelect: () => {
      props.onLongSelect();
    },
  });
  return <div ref={focusable.ref} class="player__surface" data-testid="player-surface" />;
}

/** Dropped/total frames (standard API, else the old WebKit counters). */
function videoQuality(video: HTMLVideoElement): { dropped: number; total: number } | undefined {
  if (typeof video.getVideoPlaybackQuality === 'function') {
    const q = video.getVideoPlaybackQuality();
    return { dropped: q.droppedVideoFrames, total: q.totalVideoFrames };
  }
  const legacy = video as HTMLVideoElement & {
    webkitDroppedFrameCount?: number;
    webkitDecodedFrameCount?: number;
  };
  if (typeof legacy.webkitDroppedFrameCount === 'number') {
    return { dropped: legacy.webkitDroppedFrameCount, total: legacy.webkitDecodedFrameCount ?? 0 };
  }
  return undefined;
}
