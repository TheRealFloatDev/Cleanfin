import type { PlayerController, PlayerSnapshot } from '@cleanfin/core';

export type PlayerDirection = 'up' | 'down' | 'left' | 'right';
export type PlayerMediaAction = 'play' | 'pause' | 'playPause' | 'stop' | 'fastForward' | 'rewind';

/** What the key handling needs from the screen. */
export interface PlayerInputDeps {
  readonly controller: Pick<
    PlayerController,
    | 'get'
    | 'play'
    | 'pause'
    | 'togglePlay'
    | 'scrubStep'
    | 'scrubRelease'
    | 'scrubCommit'
    | 'scrubCancel'
    | 'notifyUserActivity'
  >;
  readonly osd: { visible(): boolean; show(): void; hide(): void };
  openPanel(): void;
  /** Leave the player (reports progress via `stop()` on cleanup). */
  exit(): void;
  /** Short play/pause symbol in the middle. */
  feedback(kind: 'play' | 'pause'): void;
  toggleStats(): void;
}

export interface PlayerInput {
  /** D-pad on the player surface (and the skip button). Always consumed. */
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
 * Key handling of the player (tvOS conventions):
 *
 * | Key           | OSD hidden / visible            | Scrubbing           |
 * | ------------- | ------------------------------- | ------------------- |
 * | Left/Right    | show OSD, scrub step            | next step           |
 * | Up            | show OSD                        | –                   |
 * | Down          | open the panel                  | –                   |
 * | OK            | play/pause (+ symbol), show OSD | seek to the preview |
 * | Back          | visible & playing: hide OSD, else leave | cancel scrub |
 * | FF/RW         | scrub step                      | next step           |
 * | Play/Pause    | play / pause / toggle           |                     |
 * | Stop          | leave                           |                     |
 *
 * The panel (a modal focus scope) handles its own keys; Back closes it first.
 */
export function createPlayerInput(deps: PlayerInputDeps): PlayerInput {
  const { controller, osd } = deps;
  const scrubbing = (): boolean => controller.get().scrub !== undefined;

  const scrub = (direction: 1 | -1): void => {
    osd.show();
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
      controller.notifyUserActivity();
      if (dir === 'left' || dir === 'right') {
        scrub(dir === 'right' ? 1 : -1);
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
      controller.notifyUserActivity();
      deps.toggleStats();
    },

    back() {
      if (controller.scrubCancel()) {
        osd.show();
        return true;
      }
      if (osd.visible() && isPlaying(controller.get())) {
        osd.hide();
        return true;
      }
      deps.exit();
      return true;
    },

    media(action) {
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
          scrub(1);
          return true;
        case 'rewind':
          scrub(-1);
          return true;
      }
    },
  };
}
