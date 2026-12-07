// Buffer hold after a stall (`rebufferTargetSeconds`).
import { describe, expect, it } from 'vitest';
import type { PlayerSettings } from './types';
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

  it('a stagnant buffer releases after 8 s and its level becomes the cap for later holds', async () => {
    const t = await playing({ rebufferTargetSeconds: 20 });
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.backend.take();
    buffered(t, 106); // 6 s, then nothing more
    t.clock.advance(7900);
    expect(t.backend.take()).toEqual([]);
    t.clock.advance(200);
    expect(t.backend.take()).toEqual(['play']);
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    // The next hold stops just under the observed cap.
    stallAt(t, 200);
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().rebuffer).toEqual({ targetSeconds: 5, aheadSeconds: 1 });
    t.backend.take();
    buffered(t, 205);
    expect(t.backend.take()).toEqual(['play']);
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
    // Then nothing arrives anymore: released after 8 s, reloaded 30 s after the last data.
    t.clock.advance(8000);
    expect(t.controller.get().rebuffer).toBeUndefined();
    expect(t.backend.loads).toHaveLength(loads);
    t.clock.advance(21_000);
    expect(t.backend.loads).toHaveLength(loads);
    t.clock.advance(1000);
    expect(t.controller.get().recovery).toMatchObject({ reason: 'stall' });
  });

  it('progress events alone do not keep a held dead connection alive', async () => {
    const t = await playing({ stallTimeoutMs: 30_000 });
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    for (let i = 0; i < 15; i++) {
      t.clock.advance(500);
      buffered(t, 101); // events, but no growth
    }
    t.clock.advance(500); // 8 s: released
    expect(t.controller.get().rebuffer).toBeUndefined();
    // 30 s after the hold began (not after the last event).
    t.clock.advance(21_900);
    expect(t.controller.get().recovery).toBeUndefined();
    t.clock.advance(100);
    expect(t.controller.get().recovery).toMatchObject({ reason: 'stall' });
  });

  it('a track change during a hold ends it', async () => {
    const t = await playing();
    stallAt(t, 100);
    t.backend.emit({ type: 'playing' });
    t.controller.selectSubtitleTrack(5); // needs burn-in: restart
    expect(t.controller.get()).toMatchObject({ status: 'loading', rebuffer: undefined });
  });
});
