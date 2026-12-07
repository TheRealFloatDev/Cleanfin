// Per-player quality override (`setMaxBitrateOverride`): restart, persistence, revert.
import { describe, expect, it } from 'vitest';
import { NetworkError } from '../http/errors';
import { PlaybackError } from '../playback/playback-info';
import { flush, last } from '../testing/player-fakes';
import { reportsOf, setup } from './review-helpers';

const LIMIT = 4_000_000;

/** Lets the restarted stream load and play from `at`. */
async function playRestarted(t: ReturnType<typeof setup>, at: number): Promise<void> {
  await flush();
  t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
  t.backend.emit({ type: 'playing' });
  t.backend.emit({ type: 'timeupdate', positionSeconds: at, bufferedSeconds: at + 10 });
  t.backend.emit({ type: 'timeupdate', positionSeconds: at + 1, bufferedSeconds: at + 10 });
  await flush();
}

describe('quality override', () => {
  it('restarts at the position from the first stage with the limit in profile and request', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(2, 100);
    t.fake.take();
    t.controller.setMaxBitrateOverride(LIMIT);
    expect(t.controller.get()).toMatchObject({ status: 'loading', maxBitrateOverride: LIMIT });
    await flush();
    expect(t.fake.take()).toEqual(['playbackInfo ep1 direct start=100 a=1 s=-1']);
    const request = last(t.fake.playbackRequests);
    expect(request?.maxStreamingBitrate).toBe(LIMIT);
    expect(request?.deviceProfile.MaxStreamingBitrate).toBe(LIMIT);
    expect(last(t.backend.loads)?.startSeconds).toBe(100);
  });

  it('uses the setting again for automatic and is a no-op for the same value', async () => {
    const t = setup({ settings: { maxStreamingBitrate: 30_000_000 } });
    await t.startPlaying();
    t.controller.setMaxBitrateOverride(LIMIT);
    await playRestarted(t, 0);
    const loads = t.backend.loads.length;
    t.controller.setMaxBitrateOverride(LIMIT);
    await flush();
    expect(t.backend.loads).toHaveLength(loads);
    t.controller.setMaxBitrateOverride(undefined);
    await flush();
    expect(last(t.fake.playbackRequests)?.maxStreamingBitrate).toBe(30_000_000);
    expect(t.controller.get().maxBitrateOverride).toBeUndefined();
  });

  it('lower limit lets the server transcode; automatic returns to direct play', async () => {
    const t = setup({
      planKind: (_id, o) =>
        o.maxStreamingBitrate !== undefined && o.maxStreamingBitrate < 10_000_000
          ? 'transcodeHls'
          : undefined,
    });
    await t.startPlaying();
    expect(t.controller.get().plan?.method).toBe('directPlay');
    t.controller.setMaxBitrateOverride(LIMIT);
    await playRestarted(t, 0);
    expect(t.controller.get()).toMatchObject({ stage: 'direct', plan: { method: 'transcode' } });
    t.controller.setMaxBitrateOverride(undefined);
    await flush();
    expect(t.controller.get()).toMatchObject({ stage: 'direct', plan: { method: 'directPlay' } });
  });

  it('keeps tracks and rate, stops the old transcode and reports the new play session', async () => {
    const t = setup({ planKind: () => 'transcodeHls' });
    await t.startPlaying();
    t.controller.selectSubtitleTrack(3);
    t.controller.setRate(1.5);
    t.playTo(2, 50);
    await flush();
    t.fake.take();
    t.backend.take();
    t.controller.setMaxBitrateOverride(LIMIT);
    await playRestarted(t, 50);
    const calls = t.fake.take();
    expect(calls).toContain('stopTranscoding ps1');
    expect(calls).toContain('playbackInfo ep1 direct start=50 a=1 s=-1');
    expect(reportsOf(calls)).toContain('progress ep1 ps2 pos=50 paused=false a=1 s=3');
    expect(t.backend.take()).toContain('rate 1.5');
    expect(t.controller.get()).toMatchObject({
      status: 'playing',
      rate: 1.5,
      audioStreamIndex: 1,
      subtitle: { index: 3 },
    });
  });

  it('stays for the next episode', async () => {
    const t = setup({ next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.setMaxBitrateOverride(LIMIT);
    await playRestarted(t, 0);
    t.controller.playNext();
    await flush();
    expect(last(t.fake.playbackRequests)?.maxStreamingBitrate).toBe(LIMIT);
    expect(t.controller.get()).toMatchObject({ item: { id: 'ep2' }, maxBitrateOverride: LIMIT });
  });

  it('a change before the stream exists applies to the request in flight', async () => {
    const t = setup();
    const release = t.fake.hold('getPlaybackInfo');
    void t.controller.start('ep1');
    await flush();
    t.controller.setMaxBitrateOverride(LIMIT);
    release();
    await flush();
    const requests = t.fake.playbackRequests;
    expect(requests).toHaveLength(2);
    expect(last(requests)?.maxStreamingBitrate).toBe(LIMIT);
  });

  it('server refuses the quality: previous limit and stage at the same position, notice set', async () => {
    const t = setup({
      api: (api) => ({
        getPlaybackInfo: (id, o) =>
          o.maxStreamingBitrate === LIMIT
            ? Promise.reject(new PlaybackError('NotAllowed'))
            : api.getPlaybackInfo(id, o),
      }),
    });
    await t.startPlaying();
    t.playTo(2, 300);
    t.fake.take();
    t.controller.setMaxBitrateOverride(LIMIT);
    await flush();
    const snapshot = t.controller.get();
    expect(snapshot.status).not.toBe('error');
    expect(snapshot.error).toBeUndefined();
    expect(snapshot.maxBitrateOverride).toBeUndefined();
    expect(snapshot.qualityNotice).toMatchObject({
      kind: 'rejected',
      requestedBitrate: LIMIT,
      restoredBitrate: undefined,
    });
    expect(last(t.fake.playbackRequests)?.maxStreamingBitrate).toBeUndefined();
    expect(last(t.backend.loads)?.startSeconds).toBe(300);
    await playRestarted(t, 300);
    expect(t.controller.get()).toMatchObject({ status: 'playing', positionSeconds: 301 });
    const firstId = t.controller.get().qualityNotice?.id;
    // A second refusal is a new notice.
    t.controller.setMaxBitrateOverride(LIMIT);
    await flush();
    expect(t.controller.get().qualityNotice?.id).not.toBe(firstId);
  });

  it('a stream failure after a quality change falls back to the next stage with the new limit', async () => {
    const t = setup({
      // The server direct-streams at the limit; the TV cannot play that.
      planKind: (_id, o) =>
        o.maxStreamingBitrate === LIMIT && o.enableDirectPlay !== false ? 'remuxHls' : undefined,
    });
    await t.startPlaying();
    t.playTo(2, 120);
    t.controller.setMaxBitrateOverride(LIMIT);
    await flush();
    // Client-side failure (not the server refusing): normal fallback, limit kept.
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    expect(t.controller.get()).toMatchObject({
      maxBitrateOverride: LIMIT,
      qualityNotice: undefined,
      fallback: { from: 'direct', to: 'transcode' },
      stage: 'transcode',
    });
    expect(last(t.fake.playbackRequests)?.maxStreamingBitrate).toBe(LIMIT);
    expect(last(t.backend.loads)?.startSeconds).toBe(120);
  });

  it('back to automatic after direct play failed on the device restarts at the stage that worked', async () => {
    const t = setup({
      planKind: (_id, o) =>
        o.maxStreamingBitrate !== undefined && o.maxStreamingBitrate < 10_000_000
          ? 'transcodeHls'
          : undefined,
    });
    await t.controller.start('ep1');
    await flush();
    // Direct play does not work on this TV: remux.
    t.backend.emit({ type: 'error', code: 'decode' });
    await playRestarted(t, 0);
    expect(t.controller.get()).toMatchObject({ stage: 'remux', status: 'playing' });
    t.playTo(2, 100);
    t.controller.setMaxBitrateOverride(LIMIT);
    await playRestarted(t, 100);
    expect(t.controller.get()).toMatchObject({ status: 'playing', maxBitrateOverride: LIMIT });
    t.playTo(102, 200);
    t.fake.take();
    t.controller.setMaxBitrateOverride(undefined);
    await flush();
    // No pointless direct-play attempt: remux, as before the change.
    expect(t.fake.take()).toContain('playbackInfo ep1 remux start=200 a=1 s=-1');
    expect(t.controller.get()).toMatchObject({
      stage: 'remux',
      plan: { method: 'directStream' },
      maxBitrateOverride: undefined,
      qualityNotice: undefined,
    });
    await playRestarted(t, 200);
    expect(t.controller.get()).toMatchObject({ status: 'playing', maxBitrateOverride: undefined });
  });

  it('automatic failing in the backend falls back instead of reverting to the lower limit', async () => {
    const t = setup({
      planKind: (_id, o) =>
        o.maxStreamingBitrate !== undefined && o.maxStreamingBitrate < 10_000_000
          ? 'transcodeHls'
          : undefined,
    });
    await t.startPlaying();
    t.controller.setMaxBitrateOverride(LIMIT);
    await playRestarted(t, 0);
    t.playTo(2, 100);
    t.controller.setMaxBitrateOverride(undefined);
    await flush();
    expect(t.controller.get()).toMatchObject({ stage: 'direct', plan: { method: 'directPlay' } });
    // The TV cannot decode direct play of this file (never tried before).
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    expect(t.controller.get()).toMatchObject({
      stage: 'remux',
      maxBitrateOverride: undefined,
      qualityNotice: undefined,
    });
  });

  it('the stage memory is per item', async () => {
    const t = setup({ next: { ep1: 'ep2' } });
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'error', code: 'decode' });
    await playRestarted(t, 0);
    expect(t.controller.get().stage).toBe('remux');
    t.controller.playNext();
    await playRestarted(t, 0);
    expect(t.controller.get()).toMatchObject({ item: { id: 'ep2' }, stage: 'direct' });
    t.fake.take();
    t.controller.setMaxBitrateOverride(LIMIT);
    await flush();
    expect(t.fake.take()).toContain('playbackInfo ep2 direct start=1 a=1 s=-1');
  });

  it('a network failure during a quality change reconnects with the new limit, never reverts', async () => {
    let offline = false;
    const t = setup({
      settings: { maxRecoveryAttempts: 2, recoveryBackoffMs: 1000 },
      api: (api) => ({
        getPlaybackInfo: (id, o) =>
          offline ? Promise.reject(new NetworkError('offline')) : api.getPlaybackInfo(id, o),
      }),
    });
    await t.startPlaying();
    t.playTo(2, 100);
    offline = true;
    t.controller.setMaxBitrateOverride(LIMIT);
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'loading',
      maxBitrateOverride: LIMIT,
      qualityNotice: undefined,
      recovery: { reason: 'network' },
    });
    // Still offline through every attempt: an error, but no revert or "server refused".
    for (let i = 0; i < 6; i++) {
      t.clock.advance(5000);
      await flush();
    }
    expect(t.controller.get()).toMatchObject({
      status: 'error',
      maxBitrateOverride: LIMIT,
      qualityNotice: undefined,
    });
    expect(t.logs.filter((l) => l.startsWith('reconnecting (network)'))).toHaveLength(4);
  });

  it('a network failure during a quality change recovers with the new limit once reachable', async () => {
    let offline = false;
    const t = setup({
      settings: { recoveryBackoffMs: 1000 },
      api: (api) => ({
        getPlaybackInfo: (id, o) =>
          offline ? Promise.reject(new NetworkError('offline')) : api.getPlaybackInfo(id, o),
      }),
    });
    await t.startPlaying();
    t.playTo(2, 100);
    offline = true;
    t.controller.setMaxBitrateOverride(LIMIT);
    await flush();
    offline = false;
    t.clock.advance(5000);
    await playRestarted(t, 100);
    expect(t.controller.get()).toMatchObject({
      status: 'playing',
      maxBitrateOverride: LIMIT,
      qualityNotice: undefined,
    });
    expect(last(t.fake.playbackRequests)?.maxStreamingBitrate).toBe(LIMIT);
  });

  it('a change made while paused is done once its stream loaded (a later refusal does not revert it)', async () => {
    let refuse = false;
    const t = setup({
      api: (api) => ({
        getPlaybackInfo: (id, o) =>
          refuse ? Promise.reject(new PlaybackError('NotAllowed')) : api.getPlaybackInfo(id, o),
      }),
    });
    await t.startPlaying();
    t.playTo(2, 100);
    t.controller.pause();
    t.backend.emit({ type: 'paused' });
    t.controller.setMaxBitrateOverride(LIMIT);
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    expect(t.controller.get()).toMatchObject({ status: 'paused', maxBitrateOverride: LIMIT });
    // Later, unrelated: a burn-in restart the server refuses.
    refuse = true;
    t.controller.selectSubtitleTrack(5);
    await flush();
    expect(t.controller.get().qualityNotice).toBeUndefined();
    expect(t.controller.get().maxBitrateOverride).toBe(LIMIT);
  });

  it('a change while a restart request is pending can still be reverted when refused', async () => {
    const t = setup({
      planKind: () => 'progressive',
      api: (api) => ({
        getPlaybackInfo: (id, o) =>
          o.maxStreamingBitrate === LIMIT
            ? Promise.reject(new PlaybackError('NotAllowed'))
            : api.getPlaybackInfo(id, o),
      }),
    });
    await t.startPlaying();
    t.playTo(2, 100);
    const release = t.fake.hold('getPlaybackInfo');
    t.controller.seek(500); // progressive transcode: restart (no stream meanwhile)
    await flush();
    t.controller.setMaxBitrateOverride(LIMIT);
    release();
    await flush();
    expect(t.controller.get()).toMatchObject({
      maxBitrateOverride: undefined,
      qualityNotice: { kind: 'rejected', requestedBitrate: LIMIT },
    });
    expect(t.controller.get().status).not.toBe('error');
    expect(last(t.backend.loads)?.startSeconds).toBe(0);
    expect(last(t.backend.loads)?.url).toContain('StartTimeTicks=5000000000');
  });

  it('a change before the first stream loaded applies to the pending load from the right stage', async () => {
    const t = setup();
    await t.controller.start('ep1');
    await flush();
    // The first stream fails on the device before loading; the remux request is pending.
    const release = t.fake.hold('getPlaybackInfo');
    t.backend.emit({ type: 'error', code: 'notSupported' });
    await flush();
    t.fake.take();
    t.controller.setMaxBitrateOverride(LIMIT);
    release();
    await flush();
    // Re-asked with the limit, still past the stage that failed.
    expect(t.fake.take()).toEqual([
      'playbackInfo ep1 remux start=0 a=1 s=-1',
    ]);
    expect(last(t.fake.playbackRequests)?.maxStreamingBitrate).toBe(LIMIT);
    expect(t.controller.get()).toMatchObject({ stage: 'remux', maxBitrateOverride: LIMIT });
  });

  it('a played quality change is the new baseline (later failures take the normal path)', async () => {
    const t = setup({
      planKind: (_id, o) => (o.maxStreamingBitrate === LIMIT ? 'transcodeHls' : undefined),
    });
    await t.startPlaying();
    t.controller.setMaxBitrateOverride(LIMIT);
    await playRestarted(t, 0);
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    expect(t.controller.get().qualityNotice).toBeUndefined();
    expect(t.controller.get().maxBitrateOverride).toBe(LIMIT);
  });
});
