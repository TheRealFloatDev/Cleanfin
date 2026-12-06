// Controller fixes from the player UI review: next-up identity / hold /
// cancel, buffering after a seek, fallback state, stop report outbox.
import { describe, expect, it } from 'vitest';
import { NetworkError } from '../http/errors';
import type { MediaSegment } from '../playback/segments';
import { flush } from '../testing/player-fakes';
import { reportsOf, setup } from './review-helpers';

const outro = (start: number, end: number): MediaSegment => ({
  id: 'o',
  itemId: 'x',
  type: 'Outro',
  startSeconds: start,
  endSeconds: end,
});

describe('next up', () => {
  it('keeps the offer object while nothing about it changes (no UI update per tick)', async () => {
    const t = setup({ next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.playTo(2, 3);
    const first = t.controller.get().nextUp;
    expect(first).toMatchObject({ visible: false, episode: { id: 'ep2' } });
    t.playTo(4, 20);
    expect(t.controller.get().nextUp).toBe(first);
    // Countdown ticks do change it.
    t.controller.seek(1375);
    t.backend.emit({ type: 'seeked', positionSeconds: 1375 });
    const shown = t.controller.get().nextUp;
    expect(shown?.visible).toBe(true);
    t.playTo(1376, 1376);
    expect(t.controller.get().nextUp).not.toBe(shown);
  });

  it('holding the card stops the countdown and the autoplay at the end; release restarts it', async () => {
    const t = setup({ segments: { ep1: [outro(1300, 1400)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1300);
    t.backend.emit({ type: 'seeked', positionSeconds: 1300 });
    t.playTo(1300, 1305);
    expect(t.controller.get().nextUp?.countdownSeconds).toBe(5);
    t.controller.holdNextUp(true); // panel opened
    expect(t.controller.get().nextUp).toMatchObject({ visible: true, countdownSeconds: undefined });
    t.playTo(1306, 1330); // more than the countdown
    await flush();
    expect(t.fake.calls).not.toContain('getItem ep2');
    t.controller.holdNextUp(false); // panel closed: a full countdown again
    expect(t.controller.get().nextUp?.countdownSeconds).toBe(10);
    t.playTo(1331, 1341);
    await flush();
    expect(t.fake.calls).toContain('getItem ep2');
  });

  it('ending while held keeps the card for a choice instead of starting the next episode', async () => {
    const t = setup({ next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.holdNextUp(true);
    t.controller.seek(1390);
    t.backend.emit({ type: 'seeked', positionSeconds: 1390 });
    t.playTo(1390, 1399);
    t.backend.emit({ type: 'ended' });
    await flush();
    expect(t.controller.get()).toMatchObject({ status: 'ended', nextUp: { visible: true } });
    expect(t.fake.calls).not.toContain('getItem ep2');
    t.controller.playNext();
    await flush();
    expect(t.fake.calls).toContain('getItem ep2');
  });
});

describe('buffering after a seek', () => {
  it('a seek whose data is still missing continues as buffering, not playing', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(2, 5);
    t.controller.seek(600);
    expect(t.controller.get().status).toBe('seeking');
    t.backend.emit({ type: 'waiting' });
    t.backend.emit({ type: 'seeked', positionSeconds: 600 });
    expect(t.controller.get().status).toBe('buffering');
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
  });

  it('a seek that never gets data is reloaded by the stall watchdog', async () => {
    const t = setup({ settings: { stallTimeoutMs: 10_000 } });
    await t.startPlaying();
    t.playTo(2, 5);
    t.controller.seek(600);
    t.backend.emit({ type: 'waiting' });
    t.clock.advance(10_000);
    await flush();
    expect(t.controller.get().recovery).toMatchObject({ reason: 'stall', attempt: 1 });
  });
});

describe('fallback state', () => {
  it('is set while the next stage loads and cleared once it plays', async () => {
    const t = setup();
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'error', code: 'notSupported', fatal: true });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'loading',
      stage: 'remux',
      fallback: { from: 'direct', to: 'remux', reason: 'notSupported' },
      recovery: undefined,
    });
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.playTo(0, 2);
    expect(t.controller.get().fallback).toBeUndefined();
  });

  it('a reconnect is a recovery, not a fallback', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(2, 40);
    t.backend.emit({ type: 'error', code: 'network', transient: true, httpStatus: 503 });
    await flush();
    expect(t.controller.get().recovery).toMatchObject({ attempt: 1, reason: 'network' });
    expect(t.controller.get().fallback).toBeUndefined();
    expect(t.controller.get().attempts[0]?.error).toMatchObject({ httpStatus: 503 });
  });
});

describe('stop report outbox', () => {
  it('a stop that failed offline is sent again after the next successful report', async () => {
    let offline = true;
    const t = setup({
      api: (api) => ({
        reportStopped: (state) =>
          offline ? Promise.reject(new NetworkError('offline')) : api.reportStopped(state),
      }),
    });
    await t.startPlaying();
    t.playTo(2, 30);
    // Next item: ep1 is stopped (fails), ep2 starts.
    await t.controller.start('ep2');
    await flush();
    expect(reportsOf(t.fake.calls).some((c) => c.startsWith('stopped ep1'))).toBe(false);
    offline = false;
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    await flush();
    await flush();
    const reports = reportsOf(t.fake.calls);
    expect(reports.filter((c) => c.startsWith('stopped ep1'))).toHaveLength(1);
    expect(reports.find((c) => c.startsWith('stopped ep1'))).toContain('pos=30');
  });

  it('flushReports sends a recorded stop at once, ahead of a stuck report queue', async () => {
    let releaseProgress: () => void = () => undefined;
    let progressCalls = 0;
    const t = setup({
      api: (api) => ({
        reportProgress: (state) => {
          progressCalls++;
          if (progressCalls > 1) return api.reportProgress(state);
          // The first progress report hangs (slow server).
          return new Promise<void>((resolve) => {
            releaseProgress = resolve;
          });
        },
      }),
    });
    await t.startPlaying();
    t.playTo(2, 12);
    t.controller.pause();
    t.backend.emit({ type: 'paused' }); // progress report → hangs
    await flush();
    expect(progressCalls).toBe(1);
    t.controller.suspend(); // app hidden: stop is queued behind the hanging report
    await flush();
    expect(reportsOf(t.fake.calls).some((c) => c.startsWith('stopped'))).toBe(false);
    await t.controller.flushReports(); // pagehide
    expect(reportsOf(t.fake.calls).filter((c) => c.startsWith('stopped'))).toHaveLength(1);
    releaseProgress();
    await flush();
    await flush();
    // Not sent a second time by the queue.
    expect(reportsOf(t.fake.calls).filter((c) => c.startsWith('stopped'))).toHaveLength(1);
  });
});
