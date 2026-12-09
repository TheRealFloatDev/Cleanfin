/* eslint-disable @typescript-eslint/unbound-method -- asserting vi.fn() mocks, never calling them unbound */
import type {
  MediaItem,
  NextUpOffer,
  PlayerController,
  PlayerControllerDeps,
  PlayerSnapshot,
  SkipOffer,
  StartOptions,
  VideoBackend,
} from '@cleanfin/core';
import { compareDomOrder, createFocusManager, FocusProvider } from '@cleanfin/focus';
import { setReducedMotion } from '@cleanfin/ui';
import { render } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootstrap, type AppServices } from '../../bootstrap';
import { I18nProvider } from '../../i18n';
import { PlatformProvider } from '../../platform/context';
import { defaultPlayerServices, playerServices } from '../../player/services';
import { PAUSE_IDLE_MS } from '../../player/osd';
import { createRouter, RouterProvider, RouterView, type RouterInternals } from '../../router';
import { SessionProvider } from '../../session';
import { SettingsProvider } from '../../settings';
import { makeProfile } from '../../test-utils';
import type { ScreenParams } from '../params';
import { screens } from '../registry';
import { HOLD_LINGER_MS } from './BufferIndicator';
import { SPINNER_DELAY_MS } from './PlayerScreen';

const images = { tags: {}, backdropTags: [], blurHashes: {}, parentBackdropTags: [] };

const episode = {
  id: 'ep1',
  kind: 'Episode',
  name: 'Pilot',
  seriesName: 'The Show',
  parentIndexNumber: 1,
  indexNumber: 1,
  images,
  chapters: [],
  mediaSources: [],
} as unknown as MediaItem;

const nextEpisode = { ...episode, id: 'ep2', name: 'Second', indexNumber: 2 } as MediaItem;

const baseSnapshot: PlayerSnapshot = {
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

/** A controller whose snapshot the test drives; every command is a spy. */
function fakeController() {
  let snapshot = baseSnapshot;
  const listeners = new Set<(s: PlayerSnapshot) => void>();
  const set = (patch: Partial<PlayerSnapshot>): void => {
    snapshot = { ...snapshot, ...patch };
    for (const l of [...listeners]) l(snapshot);
  };
  const controller = {
    get: () => snapshot,
    subscribe: (l: (s: PlayerSnapshot) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    start: vi.fn<(item: MediaItem | string, options?: StartOptions) => Promise<void>>(() =>
      Promise.resolve(),
    ),
    play: vi.fn(() => {
      set({ playWhenReady: true, status: 'playing' });
    }),
    pause: vi.fn(() => {
      set({ playWhenReady: false, status: 'paused' });
    }),
    togglePlay: vi.fn(() => {
      if (snapshot.playWhenReady) controller.pause();
      else controller.play();
    }),
    seek: vi.fn(),
    seekBy: vi.fn(),
    setRate: vi.fn(),
    scrubStep: vi.fn(),
    scrubRelease: vi.fn(),
    scrubCommit: vi.fn(() => false),
    scrubCancel: vi.fn(() => false),
    selectAudioTrack: vi.fn(),
    selectSubtitleTrack: vi.fn(),
    setMaxBitrateOverride: vi.fn<(bitsPerSecond: number | undefined) => void>((bps) => {
      set({ maxBitrateOverride: bps });
    }),
    skipSegment: vi.fn(),
    dismissSkip: vi.fn(),
    playNext: vi.fn(),
    dismissNextUp: vi.fn(() => {
      set({ nextUp: undefined });
    }),
    holdNextUp: vi.fn(),
    flushReports: vi.fn(() => Promise.resolve()),
    confirmStillWatching: vi.fn(),
    notifyUserActivity: vi.fn(),
    retry: vi.fn(),
    suspend: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(() => Promise.resolve()),
  };
  return { controller: controller as typeof controller & PlayerController, set };
}

const fakeBackend = (): VideoBackend => ({
  load: vi.fn(),
  unload: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  seek: vi.fn(),
  setRate: vi.fn(),
  currentTime: 0,
  duration: NaN,
  subscribe: () => () => undefined,
  destroy: vi.fn(),
});

const tick = (ms = 0): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Presses a key; waits a frame (D-pad moves run once per animation frame). */
async function press(key: string): Promise<void> {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
  await tick(20);
}

let dispose: (() => void) | undefined;
let services: AppServices | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  (services?.platform as { dispose?: () => void } | undefined)?.dispose?.();
  services = undefined;
  Object.assign(playerServices, defaultPlayerServices);
});

async function mount(params: ScreenParams['player'] = { itemId: 'ep1' }) {
  const fake = fakeController();
  let deps: PlayerControllerDeps | undefined;
  playerServices.createBackend = fakeBackend;
  playerServices.createController = (d) => {
    deps = d;
    return fake.controller;
  };
  const s = await bootstrap({ window });
  services = s;
  s.profileStore.saveProfile(makeProfile('anna'));
  s.profileStore.setActiveProfile('srv1:anna');
  const screensaver = vi.spyOn(s.platform, 'setScreensaverEnabled');
  const invalidate = vi.spyOn(s.queryClient, 'invalidateQueries');
  const manager = createFocusManager({ compareOrder: compareDomOrder });
  const router: RouterInternals<ScreenParams> = createRouter<ScreenParams>({
    initial: { screen: 'home' },
    schedule: (cb) => {
      cb();
    },
    selectGuardMs: 0,
  });
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(
    () => (
      <PlatformProvider
        services={{
          platform: s.platform,
          device: s.device,
          capabilityOverrides: s.capabilityOverrides,
        }}
      >
        <SettingsProvider store={s.settings}>
          <I18nProvider locale={() => 'en'}>
            <FocusProvider manager={manager} mapKey={(e) => s.platform.mapKey(e)}>
              <SessionProvider
                store={s.profileStore}
                device={s.device}
                client={s.client}
                queryClient={s.queryClient}
              >
                <RouterProvider router={router}>
                  <RouterView router={router} screens={screens} />
                </RouterProvider>
              </SessionProvider>
            </FocusProvider>
          </I18nProvider>
        </SettingsProvider>
      </PlatformProvider>
    ),
    host,
  );
  await tick();
  router.push('player', params);
  await tick();
  const q = (id: string): HTMLElement | null => host.querySelector(`[data-testid="${id}"]`);
  const focused = (): string | null | undefined =>
    host.querySelector('[data-focused]')?.getAttribute('data-testid');
  const top = (): string | null => {
    const list = host.querySelectorAll('.cf-screen:not(.cf-screen--inactive)');
    return list[list.length - 1]?.getAttribute('data-screen') ?? null;
  };
  const playing = async (): Promise<void> => {
    fake.set({
      status: 'playing',
      item: episode,
      durationSeconds: 1800,
      positionSeconds: 60,
      playWhenReady: true,
    });
    await tick();
  };
  return {
    ...fake,
    deps: () => deps,
    host,
    router,
    q,
    focused,
    top,
    playing,
    screensaver,
    invalidate,
    manager,
  };
}

const osdVisible = (host: HTMLElement): boolean =>
  host.querySelector('.osd')?.classList.contains('is-visible') ?? false;

describe('PlayerScreen', () => {
  it('starts the item (with resume) and binds the controller to the screen', async () => {
    const t = await mount();
    expect(t.top()).toBe('player');
    expect(t.controller.start).toHaveBeenCalledWith('ep1', {
      resume: true,
      startSeconds: undefined,
      mediaSourceId: undefined,
    });
    expect(t.deps()?.settings).toBeTypeOf('function');
    await t.playing();
    expect(t.q('player-title')?.textContent).toBe('S1 · E1 – Pilot');
    expect(t.focused()).toBe('player-surface');
  });

  it('starts from the beginning when asked', async () => {
    const t = await mount({ itemId: 'ep1', startFromBeginning: true, mediaSourceId: 'ms' });
    expect(t.controller.start).toHaveBeenCalledWith('ep1', {
      resume: false,
      startSeconds: 0,
      mediaSourceId: 'ms',
    });
  });

  it('maps keys: OK toggles, Left/Right seek, Down opens the panel, Back closes it', async () => {
    const t = await mount();
    await t.playing();
    await press('Enter');
    expect(t.controller.togglePlay).toHaveBeenCalledTimes(1);
    expect(t.q('player-feedback')?.getAttribute('data-kind')).toBe('pause');
    await press('Enter');
    await press('ArrowRight'); // a tap seeks +10 s at once
    expect(t.controller.seek).toHaveBeenCalledWith(70);
    expect(t.controller.scrubStep).not.toHaveBeenCalled();
    await tick(600);
    await press('ArrowDown');
    await tick();
    expect(t.q('player-panel')).not.toBeNull();
    // The panel covers the next-up card: its countdown is held meanwhile.
    expect(t.controller.holdNextUp).toHaveBeenLastCalledWith(true);
    // The panel owns the keys now: Left/Right move between tabs, not seeking.
    await press('ArrowRight');
    expect(t.controller.seek).toHaveBeenCalledTimes(1);
    await press('Escape');
    await tick(400);
    expect(t.q('player-panel')).toBeNull();
    expect(t.controller.holdNextUp).toHaveBeenLastCalledWith(false);
    expect(t.top()).toBe('player');
  });

  it('panel: a speed change applies at once and the panel stays open', async () => {
    const t = await mount();
    await t.playing();
    await press('ArrowDown');
    await tick();
    for (let i = 0; i < 5; i++) await press('ArrowRight'); // → Speed tab
    await tick();
    expect(t.q('player-speed-menu')).not.toBeNull();
    await press('ArrowDown'); // into the list (on "Normal")
    await press('ArrowDown'); // 1.25×
    await press('Enter');
    expect(t.controller.setRate).toHaveBeenCalledWith(1.25);
    expect(t.q('player-panel')).not.toBeNull();
  });

  it('panel: the quality tab lists the source and lower steps; a choice keeps the panel', async () => {
    const t = await mount();
    await t.playing();
    t.set({
      item: {
        ...episode,
        mediaSources: [
          {
            id: 'ep1',
            bitrate: 8_000_000,
            streams: [{ type: 'video', index: 0, width: 1920, height: 1080 }],
          },
        ],
      } as unknown as MediaItem,
    });
    await press('ArrowDown');
    await tick();
    const tabs = [...t.host.querySelectorAll('.panel__tab')].map((el) => el.textContent);
    expect(tabs.map((label) => label.slice(0, label.length / 2)).join(' · ')).toBe(
      'Info · Chapters · Audio · Subtitles · Quality · Speed',
    );
    for (let i = 0; i < 4; i++) await press('ArrowRight'); // → Quality tab
    await tick();
    const menu = t.q('player-quality-menu');
    expect(menu?.textContent).toContain('Automatic');
    expect(menu?.textContent).toContain('Original · 1080p · 8 Mbit/s');
    expect(menu?.textContent).toContain('720p · 4 Mbit/s');
    expect(menu?.textContent).not.toContain('1080p · 10 Mbit/s');
    await press('ArrowDown'); // into the list (on "Automatic")
    await press('ArrowDown'); // 720p · 4 Mbit/s
    await press('Enter');
    expect(t.controller.setMaxBitrateOverride).toHaveBeenCalledWith(4_000_000);
    await tick();
    expect(t.q('player-panel')).not.toBeNull();
    expect(t.focused()).toBeDefined();
    // The server refused: a short notice, playback goes on.
    t.set({
      maxBitrateOverride: undefined,
      qualityNotice: {
        id: 1,
        kind: 'rejected',
        requestedBitrate: 4_000_000,
        restoredBitrate: undefined,
      },
    });
    await tick();
    expect(t.q('player-notice')?.textContent).toBe('The server doesn’t allow this quality.');
    expect(t.q('player-quality-menu')).not.toBeNull();
  });

  it('Back: hides the OSD while playing, then leaves and cleans up', async () => {
    const t = await mount();
    await t.playing();
    await press('ArrowUp');
    expect(osdVisible(t.host)).toBe(true);
    await press('Escape');
    expect(osdVisible(t.host)).toBe(false);
    expect(t.top()).toBe('player');
    await press('Escape');
    await tick();
    expect(t.top()).toBe('home');
    expect(t.controller.stop).toHaveBeenCalledTimes(1);
    expect(t.screensaver).toHaveBeenLastCalledWith(true);
    await tick();
    expect(t.invalidate).toHaveBeenCalledWith({ queryKey: ['profile', 'srv1:anna'] });
  });

  it('a pointer resting on the scrub bar does not keep the OSD and preview up', async () => {
    const t = await mount();
    await t.playing();
    const bar = t.q('player-scrubbar');
    if (!bar) throw new Error('no scrub bar');
    // jsdom has no layout: give the bar its stage geometry.
    bar.getBoundingClientRect = () => ({ left: 96, width: 1728 }) as DOMRect;
    const move = (x: number): void => {
      bar.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: x, clientY: 980 }));
      bar.dispatchEvent(new MouseEvent('mouseenter', { clientX: x, clientY: 980 }));
      bar.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: 980 }));
    };
    move(900);
    await tick();
    expect(osdVisible(t.host)).toBe(true);
    expect(t.host.querySelector('.osd')?.classList.contains('is-previewing')).toBe(true);
    // Moving keeps it up …
    await tick(2000);
    move(910);
    await tick(2000);
    expect(osdVisible(t.host)).toBe(true);
    // … a repeated event at the same spot (layout changed under the pointer) does not.
    move(910);
    // At rest: hidden after the normal idle time, the preview with it.
    await tick(1300);
    expect(osdVisible(t.host)).toBe(false);
    expect(t.host.querySelector('.osd')?.classList.contains('is-previewing')).toBe(false);
  }, 10_000);

  it('keeps the OSD while paused and leaves on Back', async () => {
    const t = await mount();
    await t.playing();
    await press('Enter'); // pause
    await tick();
    expect(osdVisible(t.host)).toBe(true);
    await press('Escape');
    await tick();
    expect(t.top()).toBe('home');
  });

  describe('pause idle (OLED care)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Playing, then paused with OK; fake timers (advancing with real time for the ticks). */
    async function pausedAndIdle() {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const t = await mount();
      await t.playing();
      await press('Enter'); // pause
      await tick();
      expect(osdVisible(t.host)).toBe(true);
      const root = t.q('screen-player');
      expect(root?.classList.contains('is-dimmed')).toBe(false);
      await vi.advanceTimersByTimeAsync(PAUSE_IDLE_MS + 100);
      await tick();
      return { ...t, dimmed: () => root?.classList.contains('is-dimmed') === true };
    }

    it(`after ${String(PAUSE_IDLE_MS / 1000)} s paused: OSD hidden, picture dimmed; the screensaver stays allowed`, async () => {
      const t = await pausedAndIdle();
      expect(t.dimmed()).toBe(true);
      expect(osdVisible(t.host)).toBe(false);
      expect(t.q('player-dim')).not.toBeNull();
      expect(t.screensaver).toHaveBeenLastCalledWith(true);
    });

    it('an arrow key only reveals the controls (no seek, no panel), then idles again', async () => {
      const t = await pausedAndIdle();
      await press('ArrowRight');
      expect(t.dimmed()).toBe(false);
      expect(osdVisible(t.host)).toBe(true);
      expect(t.controller.seek).not.toHaveBeenCalled();
      expect(t.controller.scrubStep).not.toHaveBeenCalled();
      await press('ArrowDown'); // no longer dimmed: Down opens the panel …
      await tick();
      expect(t.q('player-panel')).not.toBeNull();
      // … and with the panel open nothing dims.
      await vi.advanceTimersByTimeAsync(PAUSE_IDLE_MS * 2);
      await tick();
      expect(t.dimmed()).toBe(false);
      await press('Escape');
      await tick(400);
      expect(t.q('player-panel')).toBeNull();
      await vi.advanceTimersByTimeAsync(PAUSE_IDLE_MS + 100);
      await tick();
      expect(t.dimmed()).toBe(true);
    });

    it('Down while dimmed does not open the panel', async () => {
      const t = await pausedAndIdle();
      await press('ArrowDown');
      await tick();
      expect(t.q('player-panel')).toBeNull();
      expect(t.dimmed()).toBe(false);
    });

    it('Back while dimmed only reveals; the next Back leaves', async () => {
      const t = await pausedAndIdle();
      await press('Escape');
      await tick();
      expect(t.top()).toBe('player');
      expect(t.dimmed()).toBe(false);
      expect(osdVisible(t.host)).toBe(true);
      expect(t.controller.stop).not.toHaveBeenCalled();
      await press('Escape');
      await tick();
      expect(t.top()).toBe('home');
    });

    it('OK resumes directly', async () => {
      const t = await pausedAndIdle();
      await press('Enter');
      await tick();
      expect(t.controller.togglePlay).toHaveBeenCalledTimes(2);
      expect(t.controller.play).toHaveBeenCalledTimes(1);
      expect(t.dimmed()).toBe(false);
      expect(t.q('screen-player')?.getAttribute('data-status')).toBe('playing');
    });

    it('a real pointer movement only reveals', async () => {
      const t = await pausedAndIdle();
      t.q('screen-player')?.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 500, clientY: 500 }),
      );
      await tick();
      expect(t.dimmed()).toBe(false);
      expect(osdVisible(t.host)).toBe(true);
      expect(t.controller.play).not.toHaveBeenCalled();
    });

    it('never dims while buffering, with a skip offer or the "still watching?" prompt', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const t = await mount();
      await t.playing();
      const root = t.q('screen-player');
      const idle = async (): Promise<void> => {
        await vi.advanceTimersByTimeAsync(PAUSE_IDLE_MS * 2);
        await tick();
      };
      t.set({ status: 'buffering', playWhenReady: false });
      await idle();
      expect(root?.classList.contains('is-dimmed')).toBe(false);
      expect(osdVisible(t.host)).toBe(true);
      t.set({ status: 'paused', stillWatchingPrompt: true });
      await idle();
      expect(root?.classList.contains('is-dimmed')).toBe(false);
      t.set({ stillWatchingPrompt: false, status: 'error' });
      await idle();
      expect(root?.classList.contains('is-dimmed')).toBe(false);
    });
  });

  it('turns the screensaver off while playing', async () => {
    const t = await mount();
    await t.playing();
    expect(t.screensaver).toHaveBeenLastCalledWith(false);
    t.set({ status: 'paused', playWhenReady: false });
    await tick();
    expect(t.screensaver).toHaveBeenLastCalledWith(true);
  });

  it('skip button: appears focused, OK skips', async () => {
    const t = await mount();
    await t.playing();
    const offer: SkipOffer = {
      segment: { id: 's', itemId: 'ep1', type: 'Intro', startSeconds: 10, endSeconds: 70 },
      targetSeconds: 70,
      shownAtSeconds: 10.2,
      hideAtSeconds: 18,
    };
    // Playback ran into the intro from its start.
    t.set({ positionSeconds: 10.4, skipOffer: offer });
    await tick();
    expect(t.q('player-skip')?.textContent).toContain('Skip Intro');
    expect(t.focused()).toBe('player-skip');
    await press('Enter');
    expect(t.controller.skipSegment).toHaveBeenCalledTimes(1);
    expect(t.controller.togglePlay).not.toHaveBeenCalled();
    // Left/Right still seek while it has focus.
    await press('ArrowLeft');
    expect(t.controller.seek.mock.calls[0]?.[0]).toBeCloseTo(0.4);
    // Once it is gone the D-pad belongs to the surface again (not the bar).
    t.set({ skipOffer: undefined });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.q('player-skip')).toBeNull();
    expect(t.focused()).toBe('player-surface');
  });

  it('skip button: a seek into the middle of the intro does not take focus', async () => {
    const t = await mount();
    await t.playing();
    t.set({
      positionSeconds: 40,
      skipOffer: {
        segment: { id: 's', itemId: 'ep1', type: 'Intro', startSeconds: 10, endSeconds: 70 },
        targetSeconds: 70,
        shownAtSeconds: 40,
        hideAtSeconds: 48,
      },
    });
    await tick();
    expect(t.q('player-skip')).not.toBeNull();
    expect(t.focused()).toBe('player-surface');
  });

  it('skip button: a seek to the intro start does not take focus while the seek is pending', async () => {
    const t = await mount();
    await t.playing();
    // The controller offers the skip at seek time (position = target) with the target still set.
    t.set({
      positionSeconds: 10,
      seekTargetSeconds: 10,
      skipOffer: {
        segment: { id: 's', itemId: 'ep1', type: 'Intro', startSeconds: 10, endSeconds: 70 },
        targetSeconds: 70,
        shownAtSeconds: 10,
        hideAtSeconds: 18,
      },
    });
    await tick();
    expect(t.q('player-skip')).not.toBeNull();
    expect(t.focused()).toBe('player-surface');
    // Confirmed by playback: still no focus jump.
    t.set({ positionSeconds: 10.3, seekTargetSeconds: undefined });
    await tick();
    expect(t.focused()).toBe('player-surface');
  });

  it('next up: countdown card, "Play Now" focused, "Watch Credits" dismisses', async () => {
    const t = await mount();
    await t.playing();
    const offer: NextUpOffer = { episode: nextEpisode, visible: true, countdownSeconds: 8 };
    t.set({ nextUp: offer });
    await tick();
    expect(t.q('player-nextup')?.textContent).toContain('S1 · E2 – Second');
    expect(t.q('player-nextup-countdown')).not.toBeNull();
    expect(t.focused()).toBe('player-nextup-play');
    await press('Enter');
    expect(t.controller.playNext).toHaveBeenCalledTimes(1);
    await press('ArrowDown');
    expect(t.focused()).toBe('player-nextup-credits');
    expect(t.q('player-nextup-credits')?.textContent).toBe('Watch Credits');
    await press('Enter');
    expect(t.controller.dismissNextUp).toHaveBeenCalledTimes(1);
    expect(t.controller.playNext).toHaveBeenCalledTimes(1); // no extra autoplay
  });

  describe('next up countdown display', () => {
    let clock = 0;
    beforeEach(() => {
      clock = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => clock);
    });
    afterEach(() => {
      vi.restoreAllMocks();
      setReducedMotion(false);
    });

    const label = (t: { q: (id: string) => HTMLElement | null }): string =>
      t.q('player-nextup')?.querySelector('.nextup__eyebrow')?.textContent ?? '';
    const bar = (t: { q: (id: string) => HTMLElement | null }): number =>
      Number(
        /scaleX\(([\d.]+)\)/.exec(t.q('player-nextup-countdown-fill')?.style.transform ?? '')?.[1],
      );

    it('runs down smoothly between coarse updates; label and bar agree; holds while paused', async () => {
      const t = await mount();
      await t.playing();
      t.set({ nextUp: { episode: nextEpisode, visible: true, countdownSeconds: 8 } });
      await tick();
      expect(label(t)).toBe('Next episode in 8 seconds');
      expect(bar(t)).toBe(1); // starts full
      clock += 1000;
      t.set({ nextUp: { episode: nextEpisode, visible: true, countdownSeconds: 7.2 } }); // jitter
      clock += 1500;
      await tick(40); // a few frames
      // Ran on in real time (8 - 2.5 s), not stuck at the last report.
      expect(bar(t)).toBeCloseTo(5.5 / 8);
      expect(label(t)).toBe('Next episode in 6 seconds');
      // Paused: no further movement.
      t.set({ status: 'paused', playWhenReady: false });
      await tick();
      clock += 3000;
      await tick(40);
      expect(bar(t)).toBeCloseTo(5.5 / 8);
      expect(label(t)).toBe('Next episode in 6 seconds');
      // Playing again: on from the same value.
      t.set({ status: 'playing', playWhenReady: true });
      await tick();
      clock += 500;
      await tick(40);
      expect(bar(t)).toBeCloseTo(5 / 8);
      expect(label(t)).toBe('Next episode in 5 seconds');
    });

    it('reduced motion: the bar steps in whole seconds, matching the label', async () => {
      const t = await mount();
      setReducedMotion(true); // after mount: the settings provider applies its own on start
      await t.playing();
      t.set({ nextUp: { episode: nextEpisode, visible: true, countdownSeconds: 8 } });
      await tick();
      clock += 1000;
      t.set({ nextUp: { episode: nextEpisode, visible: true, countdownSeconds: 7 } });
      clock += 300;
      await tick(40);
      expect(label(t)).toBe('Next episode in 7 seconds');
      expect(bar(t)).toBe(7 / 8);
    });
  });

  it('next up: keys at the card edges fall through to the player; the card moves above the OSD', async () => {
    const t = await mount();
    await t.playing();
    t.set({ nextUp: { episode: nextEpisode, visible: true, countdownSeconds: 8 } });
    await tick();
    expect(t.focused()).toBe('player-nextup-play');
    expect(t.host.querySelector('.subs')?.classList.contains('subs--narrow')).toBe(true);
    await press('ArrowLeft'); // seeks back
    expect(t.controller.seek).toHaveBeenCalledWith(50);
    expect(t.focused()).toBe('player-nextup-play');
    await press('ArrowUp'); // shows the OSD, the card moves up
    expect(osdVisible(t.host)).toBe(true);
    expect(t.host.querySelector('.nextup-slot')?.classList.contains('is-raised')).toBe(true);
    await press('ArrowDown');
    expect(t.focused()).toBe('player-nextup-credits');
    await press('ArrowDown'); // Down on the last button opens the panel
    await tick();
    expect(t.q('player-panel')).not.toBeNull();
  });

  it('next up without autoplay shows no countdown; Back on the card cancels', async () => {
    const t = await mount();
    await t.playing();
    t.set({ nextUp: { episode: nextEpisode, visible: true, countdownSeconds: undefined } });
    await tick();
    expect(t.q('player-nextup')).not.toBeNull();
    expect(t.q('player-nextup-countdown')).toBeNull();
    expect(t.q('player-nextup-credits')?.textContent).toBe('Watch Credits');
    await press('Escape');
    expect(t.controller.dismissNextUp).toHaveBeenCalledTimes(1);
    expect(t.top()).toBe('player');
    // Focus goes back to the surface, not to another button.
    expect(t.focused()).toBe('player-surface');
  });

  it('leaves when the item ended and nothing follows', async () => {
    const t = await mount();
    await t.playing();
    t.set({ status: 'ended', playWhenReady: true });
    await tick();
    expect(t.top()).toBe('home');
    expect(t.controller.stop).toHaveBeenCalled();
  });

  it('asks "Are you still watching?"', async () => {
    const t = await mount();
    await t.playing();
    t.set({
      status: 'ended',
      stillWatchingPrompt: true,
      nextUp: { episode: nextEpisode, visible: false, countdownSeconds: undefined },
    });
    await tick();
    expect(t.host.textContent).toContain('Are you still watching?');
    await press('Enter');
    expect(t.controller.confirmStillWatching).toHaveBeenCalledTimes(1);
  });

  it('shows the final error with retry (restart when the item never loaded) and back', async () => {
    const t = await mount();
    t.set({
      status: 'error',
      error: { code: 'requestFailed', message: 'Network request failed' },
    });
    await tick();
    expect(t.q('player-error')?.textContent).toContain('Can’t Play This Title');
    // The controller restarts from the original arguments itself.
    await press('Enter'); // "Try Again" is focused
    expect(t.controller.retry).toHaveBeenCalledTimes(1);
    expect(t.controller.start).toHaveBeenCalledTimes(1);
    await press('Escape');
    await tick();
    expect(t.top()).toBe('home');
  });

  it('error message follows the cause (HTTP status of the attempts)', async () => {
    const t = await mount();
    t.set({
      status: 'error',
      error: { code: 'playbackFailed', message: 'x', reason: 'network' },
      attempts: [
        { stage: 'direct', method: 'directPlay', error: { code: 'network', httpStatus: 404 } },
      ],
    });
    await tick();
    expect(t.q('player-error')?.textContent).toContain('could not find the stream (HTTP 404)');
  });

  it('shows a determinate ring with the progress of a buffer hold', async () => {
    const t = await mount();
    await t.playing();
    t.set({ status: 'buffering', rebuffer: { targetSeconds: 20, aheadSeconds: 6.7 } });
    await tick(700);
    const busy = t.q('player-busy');
    expect(busy?.classList.contains('is-visible')).toBe(true);
    expect(busy?.getAttribute('data-mode')).toBe('progress');
    const bar = t.host.querySelector('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute('aria-label')).toBe('Buffering');
    expect(bar?.getAttribute('aria-valuemin')).toBe('0');
    expect(bar?.getAttribute('aria-valuemax')).toBe('20');
    expect(bar?.getAttribute('aria-valuenow')).toBe('6');
    expect(bar?.getAttribute('aria-valuetext')).toBe('6 of 20 seconds buffered');
    expect(bar?.getAttribute('data-progress')).toBe('0.335');
    expect(t.q('player-buffer-value')?.textContent).toBe('6 / 20 s');
    expect(bar?.textContent).toBe('Buffering6 / 20 s');
    // The spinner layer has faded out (and is hidden from assistive tech);
    // no "…" next to the numbers.
    const layers = t.host.querySelectorAll('.busy-layer');
    expect(layers[0]?.classList.contains('is-active')).toBe(false);
    expect(layers[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(layers[1]?.classList.contains('is-active')).toBe(true);
    expect(t.host.querySelector('[role="status"]')).toBeNull();
    expect(bar?.textContent).not.toContain('…');
    // The arc covers the buffered fraction of the circumference.
    const arc = t.host.querySelector('.busy__arc--progress');
    const circumference = Number(arc?.getAttribute('stroke-dasharray'));
    expect(Number(arc?.getAttribute('stroke-dashoffset'))).toBeCloseTo(circumference * 0.665, 3);
  });

  it('a buffer hold never shows less progress when the buffer level dips', async () => {
    const t = await mount();
    await t.playing();
    t.set({ status: 'buffering', rebuffer: { targetSeconds: 10, aheadSeconds: 5.2 } });
    await tick(700);
    t.set({ rebuffer: { targetSeconds: 10, aheadSeconds: 3.9 } });
    await tick();
    const bar = t.host.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-valuenow')).toBe('5');
    expect(bar?.getAttribute('data-progress')).toBe('0.520');
    expect(t.q('player-buffer-value')?.textContent).toBe('5 / 10 s');
    t.set({ rebuffer: { targetSeconds: 10, aheadSeconds: 7.5 } });
    await tick();
    expect(bar?.getAttribute('data-progress')).toBe('0.750');
    expect(t.q('player-buffer-value')?.textContent).toBe('7 / 10 s');
  });

  it('clamps the progress of a buffer hold to 0..1', async () => {
    const t = await mount();
    await t.playing();
    t.set({ status: 'buffering', rebuffer: { targetSeconds: 10, aheadSeconds: -2 } });
    await tick(700);
    const bar = (): Element | null => t.host.querySelector('[role="progressbar"]');
    expect(bar()?.getAttribute('data-progress')).toBe('0.000');
    expect(bar()?.getAttribute('aria-valuenow')).toBe('0');
    // An empty ring shows no dot of the round line cap.
    expect(t.host.querySelector('.busy__arc--progress')?.classList.contains('is-empty')).toBe(true);
    t.set({ rebuffer: { targetSeconds: 10, aheadSeconds: 14.2 } });
    await tick();
    expect(bar()?.getAttribute('data-progress')).toBe('1.000');
    expect(bar()?.getAttribute('aria-valuenow')).toBe('10');
    expect(t.q('player-buffer-value')?.textContent).toBe('10 / 10 s');
    expect(
      Number(t.host.querySelector('.busy__arc--progress')?.getAttribute('stroke-dashoffset')),
    ).toBe(0);
  });

  it('keeps the hold view briefly after the hold ends, then spins again', async () => {
    const t = await mount();
    await t.playing();
    t.set({ status: 'buffering', rebuffer: { targetSeconds: 10, aheadSeconds: 9.6 } });
    await tick(700);
    // Released: the status stays `buffering` until the first frame plays.
    t.set({ rebuffer: undefined });
    await tick();
    expect(t.q('player-busy')?.getAttribute('data-mode')).toBe('progress');
    expect(t.host.querySelector('[role="progressbar"]')).not.toBeNull();
    await tick(HOLD_LINGER_MS + 50);
    expect(t.q('player-busy')?.getAttribute('data-mode')).toBe('spinner');
    expect(t.host.querySelector('[role="progressbar"]')).toBeNull();
    // Cross-fade, no jump: the pill keeps its last values while it fades out
    // and the bare ring fades in on its own layer.
    const layers = t.host.querySelectorAll('.busy-layer');
    expect(layers[0]?.classList.contains('is-active')).toBe(true);
    expect(layers[1]?.classList.contains('is-active')).toBe(false);
    expect(t.q('player-buffer-value')?.textContent).toBe('9 / 10 s');
    // A new hold starts from its own progress.
    t.set({ rebuffer: { targetSeconds: 10, aheadSeconds: 1.2 } });
    await tick();
    expect(t.host.querySelector('[role="progressbar"]')?.getAttribute('data-progress')).toBe(
      '0.120',
    );
    t.set({ status: 'playing', rebuffer: undefined });
    await tick();
    expect(t.q('player-busy')?.classList.contains('is-visible')).toBe(false);
  });

  it('loading and seeking show the spinning ring without text, after a delay', async () => {
    const t = await mount();
    await t.playing();
    t.set({ status: 'seeking' });
    await tick();
    expect(t.q('player-busy')?.classList.contains('is-visible')).toBe(false);
    await tick(SPINNER_DELAY_MS + 100);
    const busy = t.q('player-busy');
    expect(busy?.classList.contains('is-visible')).toBe(true);
    expect(busy?.getAttribute('data-mode')).toBe('spinner');
    const status = busy?.querySelector('[role="status"]');
    expect(status?.getAttribute('aria-label')).toBe('Loading…');
    // Ring only: no dark backing, a halo under the stroke instead.
    expect(status?.classList.contains('has-text')).toBe(false);
    expect(status?.classList.contains('is-bare')).toBe(true);
    expect(status?.querySelector('.busy__halo')).not.toBeNull();
    expect(t.host.querySelector('.busy__ring--spin')).not.toBeNull();
    expect(t.host.querySelector('[role="progressbar"]')).toBeNull();
    expect(t.q('player-adjusting')).toBeNull();
    t.set({ status: 'playing' });
    await tick();
    expect(t.q('player-busy')?.classList.contains('is-visible')).toBe(false);
  });

  it('shows "Reconnecting… (2 of 3)" at once while the controller reconnects', async () => {
    const t = await mount();
    await t.playing();
    t.set({
      status: 'buffering',
      recovery: { attempt: 2, maxAttempts: 3, reason: 'network', retryAtMs: undefined },
    });
    await tick();
    expect(t.q('player-busy')?.classList.contains('is-visible')).toBe(true);
    expect(t.q('player-busy')?.getAttribute('data-mode')).toBe('spinner');
    expect(t.q('player-adjusting')?.textContent).toBe('Reconnecting… (2 of 3)');
    // Text stays readable on any picture: it keeps the dark pill.
    const spinner = t.q('player-spinner');
    expect(spinner?.classList.contains('has-text')).toBe(true);
    expect(spinner?.classList.contains('is-bare')).toBe(false);
    t.set({
      status: 'loading',
      recovery: undefined,
      fallback: { from: 'direct', to: 'remux', reason: 'decode' },
    });
    await tick();
    expect(t.q('player-adjusting')?.textContent).toBe('Adjusting playback…');
  });

  it('points to subtitles left off to avoid burning them in', async () => {
    const t = await mount();
    await t.playing();
    t.set({ skippedSubtitle: { index: 3, forced: true, reason: 'burnIn' } });
    await tick();
    expect(t.q('player-notice')?.textContent).toContain('Forced subtitles stay off');
  });

  it('screensaver: back on when playback stopped or suspended', async () => {
    const t = await mount();
    await t.playing();
    expect(t.screensaver).toHaveBeenLastCalledWith(false);
    t.set({ status: 'suspended' });
    await tick();
    expect(t.screensaver).toHaveBeenLastCalledWith(true);
    t.set({ status: 'playing' });
    await tick();
    t.set({ status: 'stopped' });
    await tick();
    expect(t.screensaver).toHaveBeenLastCalledWith(true);
  });

  it('wires the persisted stop outbox and calls onPlaybackClosed for every played item', async () => {
    const closed = vi.fn();
    const t = await mount();
    playerServices.onPlaybackClosed = closed;
    expect(t.deps()?.stopOutbox).toBeDefined();
    await t.playing();
    t.set({ item: nextEpisode, status: 'loading' });
    await tick();
    t.set({ status: 'playing' });
    await tick();
    await press('Escape'); // OSD may be hidden already: leaves or hides
    await press('Escape');
    await tick();
    expect(t.top()).toBe('home');
    await tick();
    expect(closed.mock.calls).toEqual([
      ['ep1', undefined],
      ['ep2', undefined],
    ]);
  });

  it('app closed (pagehide): reports the stop right away and tears down', async () => {
    const t = await mount();
    await t.playing();
    window.dispatchEvent(new Event('pagehide'));
    expect(t.controller.suspend).toHaveBeenCalledTimes(1);
    expect(t.controller.flushReports).toHaveBeenCalledTimes(1);
    expect(t.controller.stop).toHaveBeenCalledTimes(1);
  });

  it('re-sends pending stop reports when the network comes back', async () => {
    const t = await mount();
    window.dispatchEvent(new Event('online'));
    expect(t.controller.flushReports).toHaveBeenCalledTimes(1);
  });

  it('suspends in the background and resumes on return', async () => {
    const t = await mount();
    await t.playing();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(t.controller.suspend).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(t.controller.resume).toHaveBeenCalledTimes(1);
  });

  it('does not re-render the OSD texts on position updates while it is hidden', async () => {
    const t = await mount();
    await t.playing();
    await press('ArrowUp');
    await press('Escape'); // hide
    const elapsed = t.q('player-elapsed');
    const before = elapsed?.textContent;
    t.set({ positionSeconds: 300 });
    await tick();
    expect(t.q('player-elapsed')?.textContent).toBe(before);
    await press('ArrowUp');
    await tick();
    expect(t.q('player-elapsed')?.textContent).toBe('5:00');
  });
});
