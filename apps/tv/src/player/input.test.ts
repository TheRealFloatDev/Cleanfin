/* eslint-disable @typescript-eslint/unbound-method -- asserting vi.fn() mocks, never calling them unbound */
import type { PlayerSnapshot } from '@cleanfin/core';
import { describe, expect, it, vi } from 'vitest';
import { createPlayerInput, isPlaying, type PlayerInputDeps } from './input';

type Snap = Pick<PlayerSnapshot, 'status' | 'playWhenReady' | 'scrub'>;

function setup(initial: Partial<Snap> = {}) {
  const snap: Snap = { status: 'playing', playWhenReady: true, scrub: undefined, ...initial };
  let osdVisible = false;
  const controller = {
    get: () => snap as PlayerSnapshot,
    play: vi.fn(),
    pause: vi.fn(),
    togglePlay: vi.fn(),
    scrubStep: vi.fn(),
    scrubRelease: vi.fn(),
    scrubCommit: vi.fn(() => snap.scrub !== undefined),
    scrubCancel: vi.fn(() => snap.scrub !== undefined),
    notifyUserActivity: vi.fn(),
  };
  const osd = {
    visible: () => osdVisible,
    show: vi.fn(() => {
      osdVisible = true;
    }),
    hide: vi.fn(() => {
      osdVisible = false;
    }),
  };
  const deps: PlayerInputDeps = {
    controller,
    osd,
    openPanel: vi.fn(),
    exit: vi.fn(),
    feedback: vi.fn(),
    toggleStats: vi.fn(),
  };
  const input = createPlayerInput(deps);
  return {
    input,
    deps,
    controller,
    osd,
    snap,
    setOsd: (v: boolean) => {
      osdVisible = v;
    },
  };
}

const scrubbing = { scrub: { positionSeconds: 60, originSeconds: 10 } } as Partial<Snap>;

describe('player keys', () => {
  it('OSD hidden: Left/Right show the OSD and scrub (commit after a rest)', () => {
    const { input, controller, osd } = setup();
    expect(input.direction('right')).toBe(true);
    expect(osd.show).toHaveBeenCalled();
    expect(controller.scrubStep).toHaveBeenCalledWith(1);
    expect(controller.scrubRelease).toHaveBeenCalledTimes(1);
    input.direction('left');
    expect(controller.scrubStep).toHaveBeenLastCalledWith(-1);
  });

  it('Up shows the OSD, Down opens the panel', () => {
    const { input, deps, osd } = setup();
    input.direction('up');
    expect(osd.show).toHaveBeenCalledTimes(1);
    expect(deps.openPanel).not.toHaveBeenCalled();
    input.direction('down');
    expect(deps.openPanel).toHaveBeenCalledTimes(1);
  });

  it('Down does not open the panel while scrubbing', () => {
    const { input, deps } = setup(scrubbing);
    input.direction('down');
    expect(deps.openPanel).not.toHaveBeenCalled();
  });

  it('OK toggles play/pause with feedback; while scrubbing it commits', () => {
    const playing = setup();
    playing.input.select();
    expect(playing.controller.togglePlay).toHaveBeenCalledTimes(1);
    expect(playing.deps.feedback).toHaveBeenCalledWith('pause');

    const paused = setup({ status: 'paused', playWhenReady: false });
    paused.input.select();
    expect(paused.deps.feedback).toHaveBeenCalledWith('play');

    const scrub = setup(scrubbing);
    scrub.input.select();
    expect(scrub.controller.scrubCommit).toHaveBeenCalled();
    expect(scrub.controller.togglePlay).not.toHaveBeenCalled();
  });

  it('long OK toggles the stats overlay', () => {
    const { input, deps } = setup();
    input.longSelect();
    expect(deps.toggleStats).toHaveBeenCalledTimes(1);
  });

  it('every direction counts as user activity', () => {
    const { input, controller } = setup();
    input.direction('up');
    input.direction('left');
    expect(controller.notifyUserActivity).toHaveBeenCalledTimes(2);
  });
});

describe('Back order', () => {
  it('1. cancels a running scrub', () => {
    const { input, controller, deps } = setup(scrubbing);
    expect(input.back()).toBe(true);
    expect(controller.scrubCancel).toHaveBeenCalled();
    expect(deps.exit).not.toHaveBeenCalled();
  });

  it('2. hides a visible OSD while playing', () => {
    const { input, osd, deps, setOsd } = setup();
    setOsd(true);
    input.back();
    expect(osd.hide).toHaveBeenCalled();
    expect(deps.exit).not.toHaveBeenCalled();
  });

  it('3. leaves the player when the OSD is hidden', () => {
    const { input, deps } = setup();
    input.back();
    expect(deps.exit).toHaveBeenCalledTimes(1);
  });

  it('3. leaves the player when paused (OSD visible)', () => {
    const { input, deps, setOsd } = setup({ status: 'paused', playWhenReady: false });
    setOsd(true);
    input.back();
    expect(deps.exit).toHaveBeenCalledTimes(1);
  });
});

describe('media keys', () => {
  it('maps play, pause, play/pause, stop, FF and RW', () => {
    const { input, controller, deps } = setup();
    input.media('play');
    expect(controller.play).toHaveBeenCalled();
    input.media('pause');
    expect(controller.pause).toHaveBeenCalled();
    input.media('playPause');
    expect(controller.togglePlay).toHaveBeenCalled();
    input.media('fastForward');
    expect(controller.scrubStep).toHaveBeenLastCalledWith(1);
    input.media('rewind');
    expect(controller.scrubStep).toHaveBeenLastCalledWith(-1);
    input.media('stop');
    expect(deps.exit).toHaveBeenCalled();
  });

  it('play/pause commits a running scrub instead of toggling', () => {
    const { input, controller } = setup(scrubbing);
    input.media('playPause');
    expect(controller.scrubCommit).toHaveBeenCalled();
    expect(controller.togglePlay).not.toHaveBeenCalled();
  });
});

describe('isPlaying', () => {
  it('follows the user intent, not buffering', () => {
    expect(isPlaying({ status: 'buffering', playWhenReady: true })).toBe(true);
    expect(isPlaying({ status: 'paused', playWhenReady: false })).toBe(false);
    expect(isPlaying({ status: 'ended', playWhenReady: true })).toBe(false);
  });
});
