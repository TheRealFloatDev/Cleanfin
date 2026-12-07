/* eslint-disable @typescript-eslint/unbound-method -- asserting vi.fn() mocks, never calling them unbound */
import type { PlayerSnapshot } from '@cleanfin/core';
import { describe, expect, it, vi } from 'vitest';
import { createPlayerInput, isPlaying, type PlayerInputDeps } from './input';

type Snap = {
  -readonly [
    K in
      | 'status'
      | 'playWhenReady'
      | 'scrub'
      | 'positionSeconds'
      | 'seekTargetSeconds'
      | 'durationSeconds'
  ]: PlayerSnapshot[K];
};

function setup(initial: Partial<Snap> = {}, options: { pinned?: boolean } = {}) {
  const snap: Snap = {
    status: 'playing',
    playWhenReady: true,
    scrub: undefined,
    positionSeconds: 100,
    seekTargetSeconds: undefined,
    durationSeconds: 1000,
    ...initial,
  };
  let osdVisible = false;
  let dimmed = false;
  let clock = 0;
  const controller = {
    get: () => snap as PlayerSnapshot,
    play: vi.fn(),
    pause: vi.fn(),
    togglePlay: vi.fn(),
    seek: vi.fn((seconds: number) => {
      snap.seekTargetSeconds = seconds;
    }),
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
      dimmed = false;
    }),
    dimmed: () => dimmed,
    hide: vi.fn(() => {
      if (options.pinned === true) return false;
      osdVisible = false;
      return true;
    }),
  };
  const deps: PlayerInputDeps = {
    controller,
    osd,
    openPanel: vi.fn(),
    exit: vi.fn(),
    feedback: vi.fn(),
    toggleStats: vi.fn(),
    now: () => clock,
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
    dim: () => {
      osdVisible = false;
      dimmed = true;
    },
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

const scrubbing = { scrub: { positionSeconds: 60, originSeconds: 10 } } as Partial<Snap>;

describe('player keys', () => {
  it('a Left/Right tap shows the OSD and seeks ±10 s at once (no scrub delay)', () => {
    const { input, controller, osd, tick } = setup();
    expect(input.direction('right')).toBe(true);
    expect(osd.show).toHaveBeenCalled();
    expect(controller.seek).toHaveBeenCalledWith(110);
    expect(controller.scrubStep).not.toHaveBeenCalled();
    tick(800);
    input.direction('left'); // from the pending target
    expect(controller.seek).toHaveBeenLastCalledWith(100);
    tick(100);
    input.direction('right'); // direction change: another tap
    expect(controller.seek).toHaveBeenLastCalledWith(110);
    expect(controller.scrubStep).not.toHaveBeenCalled();
  });

  it('holding Left/Right (repeats) continues as an accelerating scrub committed after a rest', () => {
    const { input, controller, snap, tick } = setup();
    input.direction('right');
    expect(controller.seek).toHaveBeenCalledTimes(1);
    tick(400); // first key repeat
    input.direction('right');
    expect(controller.scrubStep).toHaveBeenCalledWith(1);
    expect(controller.scrubRelease).toHaveBeenCalledTimes(1);
    snap.scrub = { positionSeconds: 130, originSeconds: 100 } as Snap['scrub'];
    tick(5000); // still scrubbing: every step continues it
    input.direction('right');
    expect(controller.scrubStep).toHaveBeenCalledTimes(2);
    expect(controller.seek).toHaveBeenCalledTimes(1);
  });

  it('a tap never seeks into the last 5 s (no accidental end / next episode)', () => {
    const near = setup({ positionSeconds: 990 });
    near.input.direction('right');
    expect(near.controller.seek).toHaveBeenCalledWith(995);
    const past = setup({ positionSeconds: 997 });
    past.input.direction('right');
    expect(past.controller.seek).not.toHaveBeenCalled();
    const start = setup({ positionSeconds: 4 });
    start.input.direction('left');
    expect(start.controller.seek).toHaveBeenCalledWith(0);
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

  it('2b. leaves when the OSD cannot hide (pinned while loading / reconnecting / suspended)', () => {
    for (const status of ['loading', 'ready', 'suspended', 'buffering'] as const) {
      const { input, deps, setOsd } = setup({ status }, { pinned: true });
      setOsd(true);
      expect(input.back()).toBe(true);
      expect(deps.exit).toHaveBeenCalledTimes(1);
    }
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
    expect(controller.seek).toHaveBeenLastCalledWith(110);
    input.media('rewind');
    expect(controller.seek).toHaveBeenLastCalledWith(100);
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

describe('dimmed pause (pause idle)', () => {
  const paused = { status: 'paused', playWhenReady: false } as Partial<Snap>;

  it('every other key only brings the controls back', () => {
    const { input, controller, deps, osd, dim } = setup(paused);
    const keys: (() => unknown)[] = [
      () => input.direction('left'),
      () => input.direction('right'),
      () => input.direction('up'),
      () => input.direction('down'),
      () => input.back(),
      () => {
        input.longSelect();
      },
      () => input.media('pause'),
      () => input.media('stop'),
      () => input.media('fastForward'),
      () => input.media('rewind'),
    ];
    for (const key of keys) {
      dim();
      key();
      expect(osd.dimmed()).toBe(false);
      expect(osd.visible()).toBe(true);
    }
    expect(osd.show).toHaveBeenCalledTimes(keys.length);
    expect(controller.seek).not.toHaveBeenCalled();
    expect(controller.scrubStep).not.toHaveBeenCalled();
    expect(controller.pause).not.toHaveBeenCalled();
    expect(controller.togglePlay).not.toHaveBeenCalled();
    expect(deps.openPanel).not.toHaveBeenCalled();
    expect(deps.exit).not.toHaveBeenCalled();
    expect(deps.toggleStats).not.toHaveBeenCalled();
    expect(controller.notifyUserActivity).toHaveBeenCalledTimes(keys.length);
  });

  it('OK, Play and Play/Pause resume at once', () => {
    const { input, controller, deps, osd, dim } = setup(paused);
    dim();
    input.select();
    expect(controller.togglePlay).toHaveBeenCalledTimes(1);
    expect(deps.feedback).toHaveBeenLastCalledWith('play');
    expect(osd.dimmed()).toBe(false);
    dim();
    input.media('playPause');
    expect(controller.togglePlay).toHaveBeenCalledTimes(2);
    dim();
    input.media('play');
    expect(controller.play).toHaveBeenCalledTimes(1);
    expect(osd.dimmed()).toBe(false);
  });
});

describe('isPlaying', () => {
  it('follows the user intent, not buffering', () => {
    expect(isPlaying({ status: 'buffering', playWhenReady: true })).toBe(true);
    expect(isPlaying({ status: 'paused', playWhenReady: false })).toBe(false);
    expect(isPlaying({ status: 'ended', playWhenReady: true })).toBe(false);
  });
});
