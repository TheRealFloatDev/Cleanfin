// Buffer hold after a stall (`rebufferTargetSeconds`).
import { describe, expect, it } from 'vitest';
import type { PlayerSettings } from './types';
import { flush } from '../testing/player-fakes';
import { setup } from './review-helpers';

/** Plays to `position` with only `ahead` seconds buffered, then stalls. */
function stallAt(t: ReturnType<typeof setup>, position: number, ahead = 1): void {
  t.backend.emit({
    type: 'timeupdate',
    positionSeconds: position,
    bufferedSeconds: position + ahead,
  });
  t.backend.emit({ type: 'waiting' });
}

const buffered = (t: ReturnType<typeof setup>, end: number): void => {
  t.backend.emit({ type: 'progress', bufferedSeconds: end });
};

async function playing(settings: Partial<PlayerSettings> = {}) {
  const t = setup({ settings: { rebufferTargetSeconds: 10, ...settings } });
  await t.startPlaying();
  t.playTo(2, 99);
  t.backend.take();
  return t;
}

describe('buffer hold after a stall', () => {
  it('is off by default: playback continues as soon as the backend plays again', async () => {
    const t = await playing({ rebufferTargetSeconds: undefined });
    stallAt(t, 100);
    expect(t.controller.get().status).toBe('buffering');
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get()).toMatchObject({ status: 'playing', rebuffer: undefined });
    expect(t.backend.take()).toEqual([]);
  });

  it('holds (paused, still buffering) until the target is buffered, then plays', async () => {
    const t = await playing();
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    expect(t.backend.take()).toEqual(['pause']);
    t.backend.emit({ type: 'paused' }); // the hold's own pause
    expect(t.controller.get()).toMatchObject({
      status: 'buffering',
      playWhenReady: true,
      rebuffer: { targetSeconds: 10, aheadSeconds: 1 },
    });
    buffered(t, 106);
    expect(t.controller.get()).toMatchObject({
      status: 'buffering',
      bufferedSeconds: 106,
      rebuffer: { aheadSeconds: 6 },
    });
    expect(t.backend.take()).toEqual([]);
    buffered(t, 110);
    expect(t.backend.take()).toEqual(['play']);
    expect(t.controller.get()).toMatchObject({ status: 'buffering', rebuffer: undefined });
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    expect(t.backend.take()).toEqual([]);
  });

  it('polls the backend buffer while held (no timeupdate while paused)', async () => {
    const t = await playing();
    let end = 101;
    t.backend.bufferedEnd = () => end;
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    end = 105;
    t.clock.advance(500);
    expect(t.controller.get().rebuffer?.aheadSeconds).toBe(5);
    end = 111;
    t.clock.advance(500);
    expect(t.backend.take()).toEqual(['play']);
  });

  it('does not hold when the buffer already reaches the target or the end', async () => {
    const t = await playing({ rebufferTargetSeconds: 30 });
    stallAt(t, 100, 31);
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    stallAt(t, 1395, 5); // buffered to the end (1400)
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    expect(t.backend.take()).toEqual([]);
  });

  it('releases once the buffered range reaches the end of the stream', async () => {
    const t = await playing({ rebufferTargetSeconds: 30 });
    stallAt(t, 1380);
    t.backend.emit({ type: 'playing' });
    expect(t.backend.take()).toEqual(['pause']);
    buffered(t, 1400);
    expect(t.backend.take()).toEqual(['play']);
  });

  it('play during a hold resumes at once (also OK = togglePlay)', async () => {
    const t = await playing();
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    t.controller.play();
    expect(t.backend.take()).toEqual(['play']);
    expect(t.controller.get().rebuffer).toBeUndefined();
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');

    stallAt(t, 200);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    t.controller.togglePlay();
    expect(t.backend.take()).toEqual(['play']);
    expect(t.controller.get().playWhenReady).toBe(true);
  });

  it('pause during a hold pauses (reported), and play then plays without holding', async () => {
    const t = await playing();
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    t.fake.take();
    t.controller.pause();
    expect(t.controller.get()).toMatchObject({
      status: 'paused',
      playWhenReady: false,
      rebuffer: undefined,
    });
    expect(t.backend.take()).toEqual([]);
    await Promise.resolve();
    expect(t.fake.take().some((c) => c.startsWith('progress') && c.includes('paused=true'))).toBe(
      true,
    );
    t.controller.play();
    expect(t.backend.take()).toEqual(['play']);
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
  });

  it('a seek during a hold ends it; a stall after a user seek is not held', async () => {
    const t = await playing();
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    t.controller.seek(300);
    expect(t.backend.take()).toEqual(['play', 'seek 300']);
    expect(t.controller.get().rebuffer).toBeUndefined();
    t.backend.emit({ type: 'waiting' });
    t.backend.emit({ type: 'seeked', positionSeconds: 300 });
    expect(t.controller.get().status).toBe('buffering');
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    expect(t.backend.take()).toEqual([]);
  });

  it('no hold for waiting during the initial load', async () => {
    const t = setup({ settings: { rebufferTargetSeconds: 10 } });
    await t.controller.start('ep1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'waiting' });
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    expect(t.backend.commands).not.toContain('pause');
  });

  it('a stagnant hold resumes after 15 s without taking its level as a cap', async () => {
    const t = await playing({ rebufferTargetSeconds: 20 });
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    buffered(t, 106); // 6 s, then nothing more
    t.clock.advance(14_900);
    expect(t.backend.take()).toEqual([]);
    t.clock.advance(200);
    expect(t.backend.take()).toEqual(['play']);
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    // One stagnant hold may be a slow network: the next one waits for the full target.
    stallAt(t, 200);
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().rebuffer).toEqual({ targetSeconds: 20, aheadSeconds: 1 });
  });

  it('two holds that stop growing at about the same level make it the cap', async () => {
    const t = await playing({ rebufferTargetSeconds: 20 });
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    buffered(t, 106);
    t.clock.advance(15_000);
    t.backend.emit({ type: 'playing' });
    stallAt(t, 200);
    t.backend.emit({ type: 'playing' });
    buffered(t, 207); // 7 s: within 1.5 s of the first hold
    t.clock.advance(15_000);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    // The next hold stops just under the cap (6 s).
    stallAt(t, 300);
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().rebuffer).toEqual({ targetSeconds: 5, aheadSeconds: 1 });
    t.backend.take();
    buffered(t, 305);
    expect(t.backend.take()).toEqual(['play']);
  });

  it('holds that stop at different levels (slow network) store no cap', async () => {
    const t = await playing({ rebufferTargetSeconds: 20 });
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    buffered(t, 106);
    t.clock.advance(15_000);
    t.backend.emit({ type: 'playing' });
    stallAt(t, 200);
    t.backend.emit({ type: 'playing' });
    buffered(t, 212); // 12 s
    t.clock.advance(15_000);
    t.backend.emit({ type: 'playing' });
    stallAt(t, 300);
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().rebuffer?.targetSeconds).toBe(20);
  });

  it('slow HLS segments (6 s each, 9 s to download) keep the hold going', async () => {
    const t = await playing({ rebufferTargetSeconds: 30 });
    let end = 100;
    t.backend.bufferedEnd = () => end;
    stallAt(t, 100, 0);
    end = 106; // one segment arrived: playable again
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    for (let s = 1; s <= 4; s++) {
      t.clock.advance(9000);
      end = 106 + s * 6;
      expect(t.backend.take()).toEqual([]);
    }
    t.clock.advance(500);
    expect(t.backend.take()).toEqual(['play']);
    expect(t.logs).toContain('buffer hold ended (target reached) at 30.0 s ahead');
  });

  it('download progress without growth (a slow segment on its way) is not stagnation', async () => {
    const t = await playing({ rebufferTargetSeconds: 20, stallTimeoutMs: 60_000 });
    stallAt(t, 100, 6);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    for (let i = 0; i < 20; i++) {
      t.clock.advance(1000);
      buffered(t, 106); // bytes arrive, the segment is not complete yet
    }
    expect(t.backend.take()).toEqual([]);
    buffered(t, 112);
    t.clock.advance(14_900);
    expect(t.backend.take()).toEqual([]);
    t.clock.advance(200);
    expect(t.backend.take()).toEqual(['play']);
  });

  it('a hold never lasts longer than 4 x the target (at most 60 s)', async () => {
    const t = await playing({ rebufferTargetSeconds: 10, stallTimeoutMs: 120_000 });
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    // Very slow growth: +0.2 s per second, the target is never reached in time.
    for (let i = 1; i < 40; i++) {
      t.clock.advance(1000);
      buffered(t, 101 + i * 0.2);
    }
    expect(t.backend.take()).toEqual([]);
    t.clock.advance(1000);
    expect(t.backend.take()).toEqual(['play']);
    expect(t.logs.some((l) => l.startsWith('buffer hold ended (maximum hold time)'))).toBe(true);
  });

  it('the stall watchdog does not reload while the buffer grows, but does for a dead connection', async () => {
    const t = await playing({ rebufferTargetSeconds: 30, stallTimeoutMs: 30_000 });
    const loads = t.backend.loads.length;
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    // 45 s of slow growth (+2 s every 5 s): longer than the stall timeout.
    for (let i = 1; i <= 9; i++) {
      t.clock.advance(5000);
      buffered(t, 101 + i * 2);
    }
    expect(t.backend.loads).toHaveLength(loads);
    expect(t.controller.get()).toMatchObject({
      status: 'buffering',
      rebuffer: { aheadSeconds: 19 },
    });
    // Then nothing arrives anymore: released after 15 s, reloaded 30 s after the last data.
    t.clock.advance(14_900);
    expect(t.controller.get().rebuffer).toBeDefined();
    t.clock.advance(100);
    expect(t.controller.get().rebuffer).toBeUndefined();
    expect(t.backend.loads).toHaveLength(loads);
    t.clock.advance(14_000);
    expect(t.backend.loads).toHaveLength(loads);
    t.clock.advance(1000);
    expect(t.controller.get().recovery).toMatchObject({ reason: 'stall' });
  });

  it('progress events keep a hold, but a dead connection still reloads after the stall timeout', async () => {
    const t = await playing({ stallTimeoutMs: 30_000 });
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    for (let i = 0; i < 59; i++) {
      t.clock.advance(500);
      buffered(t, 101); // events, but no growth
    }
    expect(t.controller.get()).toMatchObject({ status: 'buffering', recovery: undefined });
    // 30 s after the hold began (not after the last event).
    t.clock.advance(500);
    expect(t.controller.get().recovery).toMatchObject({ reason: 'stall' });
  });

  it('no buffer level from the backend: released after 2 s, no more holds for this stream', async () => {
    const t = await playing();
    for (let i = 0; i < 3; i++) {
      const p = 100 + i * 20;
      // The backend reports nothing buffered ahead (buffered == position).
      stallAt(t, p, 0);
      t.backend.emit({ type: 'playing' });
      const commands = t.backend.take();
      if (i === 0) {
        expect(commands).toEqual(['pause']);
        t.clock.advance(1500);
        expect(t.backend.take()).toEqual([]);
        t.clock.advance(500);
        expect(t.backend.take()).toEqual(['play']);
        expect(t.controller.get()).toMatchObject({
          bufferLevelUnknown: true,
          rebuffer: undefined,
        });
        t.backend.emit({ type: 'playing' });
      } else {
        expect(commands).toEqual([]);
      }
      expect(t.controller.get().status).toBe('playing');
      t.playTo(p + 1, p + 10);
    }
    // A new stream measures again.
    t.controller.setMaxBitrateOverride(4_000_000);
    await flush();
    expect(t.controller.get().bufferLevelUnknown).toBeUndefined();
  });

  it('a backend that pauses during a hold (not the hold itself) leaves playback paused', async () => {
    const t = await playing();
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    expect(t.backend.take()).toEqual(['pause']);
    t.backend.emit({ type: 'paused' }); // the hold's own pause
    expect(t.controller.get()).toMatchObject({ status: 'buffering', playWhenReady: true });
    t.backend.emit({ type: 'paused' }); // the platform paused the video
    expect(t.controller.get()).toMatchObject({
      status: 'paused',
      playWhenReady: false,
      rebuffer: undefined,
    });
    buffered(t, 120);
    t.clock.advance(20_000);
    expect(t.backend.take()).toEqual([]);
  });

  it('a track change during a hold ends it', async () => {
    const t = await playing();
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.controller.selectSubtitleTrack(5); // needs burn-in: restart
    expect(t.controller.get()).toMatchObject({ status: 'loading', rebuffer: undefined });
  });
});
