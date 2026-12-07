import type { PlayerController, PlayerSnapshot } from '@cleanfin/core';

export type PlayerDirection = 'up' | 'down' | 'left' | 'right';
export type PlayerMediaAction = 'play' | 'pause' | 'playPause' | 'stop' | 'fastForward' | 'rewind';

/** A single Left/Right tap seeks this far at once. */
export const TAP_SEEK_SECONDS = 10;
/**
 * A second press of the same direction within this time continues as a hold
 * (the focus layer's key repeat starts after 400 ms, then every ≤ 150 ms).
 */
export const HOLD_WINDOW_MS = 500;
/** Seeking forward never goes closer to the end than this (would end the item). */
export const END_MARGIN_SECONDS = 5;

/** What the key handling needs from the screen. */
export interface PlayerInputDeps {
  readonly controller: Pick<
    PlayerController,
    | 'get'
    | 'play'
    | 'pause'
    | 'togglePlay'
    | 'seek'
    | 'scrubStep'
    | 'scrubRelease'
    | 'scrubCommit'
    | 'scrubCancel'
    | 'notifyUserActivity'
  >;
  /**
   * `hide()` returns whether the OSD is hidden now (it stays while pinned).
   * `dimmed()`: the paused picture is dimmed (pause idle); keys then only wake it.
   */
  readonly osd: { visible(): boolean; show(): void; hide(): boolean; dimmed?(): boolean };
  openPanel(): void;
  /** Leave the player (reports progress via `stop()` on cleanup). */
  exit(): void;
  /** Short play/pause symbol in the middle. */
  feedback(kind: 'play' | 'pause'): void;
  toggleStats(): void;
  /** Clock for tap/hold detection (tests). Default `Date.now`. */
  now?(): number;
}

export interface PlayerInput {
  /** D-pad on the player surface (and the skip button / next-up card edges). Always consumed. */
  direction(dir: PlayerDirection): boolean;
  /** OK on the player surface. */
  select(): void;
  /** Long OK on the player surface: stats overlay. */
  longSelect(): void;
  /** Back (panel and dialogs handle their own Back first). */
  back(): boolean;
  /** Remote media keys and keyboard shortcuts (Space, j/k/l). */
  media(action: PlayerMediaAction): boolean;
}

/** Whether playback runs or is meant to run (not paused by the user). */
export function isPlaying(snapshot: Pick<PlayerSnapshot, 'playWhenReady' | 'status'>): boolean {
  return snapshot.playWhenReady && snapshot.status !== 'paused' && snapshot.status !== 'ended';
}

/**
 * Target of a ±`TAP_SEEK_SECONDS` tap: clamped to [0, duration − margin];
 * `undefined` when it would not move (forward while already past the limit).
 */
export function tapSeekTarget(
  snapshot: Pick<PlayerSnapshot, 'positionSeconds' | 'seekTargetSeconds' | 'durationSeconds'>,
  direction: 1 | -1,
): number | undefined {
  const from = snapshot.seekTargetSeconds ?? snapshot.positionSeconds;
  const duration = snapshot.durationSeconds;
  const limit =
    duration !== undefined && Number.isFinite(duration)
      ? Math.max(0, duration - END_MARGIN_SECONDS)
      : Infinity;
  if (direction > 0) {
    if (from >= limit) return undefined;
    return Math.min(limit, from + TAP_SEEK_SECONDS);
  }
  if (from <= 0) return undefined;
  return Math.max(0, from - TAP_SEEK_SECONDS);
}

/**
 * Key handling of the player (tvOS conventions):
 *
 * | Key           | OSD hidden / visible                     | Scrubbing           |
 * | ------------- | ---------------------------------------- | ------------------- |
 * | Left/Right    | tap: seek ±10 s now; hold: scrub preview | next step           |
 * | Up            | show OSD                                 | –                   |
 * | Down          | open the panel                           | –                   |
 * | OK            | play/pause (+ symbol), show OSD          | seek to the preview |
 * | Back          | OSD can hide: hide it, else leave        | cancel scrub        |
 * | FF/RW         | like Right/Left                          | next step           |
 * | Play/Pause    | play / pause / toggle                    |                     |
 * | Stop          | leave                                    |                     |
 *
 * A hold (the second step of a direction within `HOLD_WINDOW_MS`) starts the
 * accelerating scrub at the tap's target; it is committed after a short rest
 * (release) or with OK. Forward never goes past duration − 5 s.
 * The panel (a modal focus scope) handles its own keys; Back closes it first.
 *
 * Paused and dimmed (pause idle, see `createOsdVisibility`): OK, Play and
 * Play/Pause resume at once; every other key (Back and Stop included) only
 * brings the controls back.
 */
export function createPlayerInput(deps: PlayerInputDeps): PlayerInput {
  const { controller, osd } = deps;
  const now = (): number => (deps.now ? deps.now() : Date.now());
  const scrubbing = (): boolean => controller.get().scrub !== undefined;
  let lastStep: { direction: 1 | -1; at: number } | undefined;

  /** Dimmed: show the controls and swallow the key. Returns whether it did. */
  const wake = (): boolean => {
    if (osd.dimmed?.() !== true) return false;
    controller.notifyUserActivity();
    osd.show();
    return true;
  };

  const step = (direction: 1 | -1): void => {
    osd.show();
    const at = now();
    const held =
      scrubbing() || (lastStep?.direction === direction && at - lastStep.at <= HOLD_WINDOW_MS);
    lastStep = { direction, at };
    if (!held) {
      // A tap seeks at once.
      const target = tapSeekTarget(controller.get(), direction);
      if (target !== undefined) controller.seek(target);
      return;
    }
    controller.scrubStep(direction);
    // Commits after a short rest; every further step restarts that delay.
    controller.scrubRelease();
  };

  const toggle = (): void => {
    const playing = isPlaying(controller.get());
    controller.togglePlay();
    deps.feedback(playing ? 'pause' : 'play');
    osd.show();
  };

  return {
    direction(dir) {
      if (wake()) return true;
      controller.notifyUserActivity();
      if (dir === 'left' || dir === 'right') {
        step(dir === 'right' ? 1 : -1);
      } else if (scrubbing()) {
        osd.show();
      } else if (dir === 'down') {
        deps.openPanel();
      } else {
        osd.show();
      }
      return true;
    },

    select() {
      if (controller.scrubCommit()) {
        osd.show();
        return;
      }
      toggle();
    },

    longSelect() {
      if (wake()) return;
      controller.notifyUserActivity();
      deps.toggleStats();
    },

    back() {
      if (wake()) return true;
      if (controller.scrubCancel()) {
        osd.show();
        return true;
      }
      // Hide the OSD only where it can hide (playing); while loading,
      // reconnecting, suspended … it is pinned: Back leaves instead.
      if (osd.visible() && isPlaying(controller.get()) && osd.hide()) return true;
      deps.exit();
      return true;
    },

    media(action) {
      if (action !== 'play' && action !== 'playPause' && wake()) return true;
      switch (action) {
        case 'play':
          controller.play();
          deps.feedback('play');
          osd.show();
          return true;
        case 'pause':
          controller.pause();
          deps.feedback('pause');
          osd.show();
          return true;
        case 'playPause':
          if (!controller.scrubCommit()) toggle();
          return true;
        case 'stop':
          deps.exit();
          return true;
        case 'fastForward':
          step(1);
          return true;
        case 'rewind':
          step(-1);
          return true;
      }
    },
  };
}
