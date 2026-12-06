// Regression tests from the player review (commit 6982575). Former "BUG:"
// cases assert the fixed behaviour; former "DOC:" cases were adapted where
// the behaviour changed on purpose; "OK:" cases pin behaviour that was checked.
import { describe, expect, it } from 'vitest';
import type { MediaSegment } from '../playback/segments';
import { episodeItem, flush, last, WEBOS_CAPS } from '../testing/player-fakes';
import type { BackendAudioTrack } from './backend';
import { subtitleUrlOffsetSeconds } from './controller';
import { customItem, reportsOf, requestsOf, setup } from './review-helpers';

const outro = (start: number, end: number): MediaSegment => ({
  id: 'o',
  itemId: 'ep1',
  type: 'Outro',
  startSeconds: start,
  endSeconds: end,
});

const playbackInfos = (calls: readonly string[]): string[] =>
  calls.filter((c) => c.startsWith('playbackInfo'));

describe('reporting', () => {
  it('reports start when `playing` arrives while a queued seek is in flight (playing → seeked)', async () => {
    const t = setup();
    const release = t.fake.hold('getPlaybackInfo');
    const started = t.controller.start('ep1');
    await flush();
    t.controller.seek(300); // user presses Right while the spinner shows
    release();
    await started;
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    expect(t.backend.commands.slice(-2)).toEqual(['play', 'seek 300']);
    // <video>: play() + seek → `playing` may fire before `seeked`.
    t.backend.emit({ type: 'playing' });
    t.backend.emit({ type: 'seeked', positionSeconds: 300 });
    t.playTo(300, 330);
    t.clock.advance(30_000);
    await flush();
    expect(t.controller.get().status).toBe('playing');
    await t.controller.stop();
    const reports = reportsOf(t.fake.calls);
    expect(reports[0]).toMatch(/^start ep1 ps1 pos=300 /);
    expect(reports.filter((r) => r.startsWith('start'))).toHaveLength(1);
    expect(reports.some((r) => r.startsWith('stopped ep1'))).toBe(true);
  });

  it('reports start when the user seeks between `loaded` and `playing` (status ready)', async () => {
    const t = setup();
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.controller.seek(500);
    t.backend.emit({ type: 'playing' });
    t.backend.emit({ type: 'seeked', positionSeconds: 500 });
    t.playTo(500, 520);
    await t.controller.stop();
    expect(reportsOf(t.fake.calls)[0]).toMatch(/^start ep1/);
  });

  it('accepts the other order too (seeked → playing): exactly one start', async () => {
    const t = setup();
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.controller.seek(500);
    t.backend.emit({ type: 'seeked', positionSeconds: 500 });
    t.backend.emit({ type: 'playing' });
    t.playTo(500, 520);
    await t.controller.stop();
    const reports = reportsOf(t.fake.calls);
    expect(reports.filter((r) => r.startsWith('start'))).toEqual([
      'start ep1 ps1 pos=500 paused=false a=1 s=-1',
    ]);
  });

  it('OK: start → pause → seek → stop sequence', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 100);
    t.controller.pause();
    t.backend.emit({ type: 'paused' });
    t.controller.seek(700);
    t.backend.emit({ type: 'seeked', positionSeconds: 700 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 700, bufferedSeconds: 710 });
    await t.controller.stop();
    expect(reportsOf(t.fake.calls)).toEqual([
      'start ep1 ps1 pos=0 paused=false a=1 s=-1',
      'progress ep1 ps1 pos=100 paused=true a=1 s=-1',
      'progress ep1 ps1 pos=700 paused=true a=1 s=-1',
      'stopped ep1 ps1 pos=700 paused=true a=1 s=-1',
    ]);
  });

  it('OK: stop while a fallback remux is loading stops its transcode', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 50);
    t.backend.emit({ type: 'error', code: 'decode' }); // after progress: reload direct once
    await flush();
    t.backend.emit({ type: 'error', code: 'decode' }); // → remux
    await flush();
    expect(t.backend.loads).toHaveLength(3); // remux handed to the backend
    await t.controller.stop();
    expect(reportsOf(t.fake.calls).slice(-2)).toEqual([
      'stopped ep1 ps1 pos=50 paused=false a=1 s=-1',
      'stopTranscoding ps3',
    ]);
  });

  it('"play next" on the card reports the item as watched to the end', async () => {
    const t = setup({ segments: { ep1: [outro(1200, 1400)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1199);
    t.backend.emit({ type: 'seeked', positionSeconds: 1199 });
    t.playTo(1199, 1201);
    await flush();
    expect(t.controller.get().nextUp?.visible).toBe(true);
    t.controller.playNext();
    await flush();
    const stopped = t.fake.reports.find((r) => r.kind === 'stopped');
    // Jellyfin marks played only at >= MaxResumePct (90 % by default).
    expect(stopped?.positionSeconds).toBe(1400);
  });

  it('skipping the outro into the next episode reports the item as watched', async () => {
    const t = setup({ segments: { ep1: [outro(1200, 1400)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1198);
    t.backend.emit({ type: 'seeked', positionSeconds: 1198 });
    t.playTo(1198, 1202);
    await flush();
    // The card covers the skip button in the snapshot; the command still works.
    t.controller.skipSegment();
    await flush();
    expect(t.fake.reports.find((r) => r.kind === 'stopped')?.positionSeconds).toBe(1400);
    expect(t.fake.calls).toContain('getItem ep2');
  });

  it('after cancelling the card, skipping the outro only seeks (no next episode)', async () => {
    const t = setup({ segments: { ep1: [outro(1200, 1300)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1198);
    t.backend.emit({ type: 'seeked', positionSeconds: 1198 });
    t.playTo(1198, 1201);
    await flush();
    t.controller.dismissNextUp();
    t.playTo(1202, 1202);
    expect(t.controller.get().skipOffer?.segment.type).toBe('Outro');
    t.controller.skipSegment();
    await flush();
    expect(t.controller.get().status).toBe('seeking');
    expect(t.controller.get().seekTargetSeconds).toBe(1300);
    expect(t.fake.calls).not.toContain('getItem ep2');
  });

  it('next-up countdown autoplay reports the item as watched to the end', async () => {
    const t = setup({ segments: { ep1: [outro(1200, 1400)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1195);
    t.backend.emit({ type: 'seeked', positionSeconds: 1195 });
    t.controller.dismissSkip();
    t.playTo(1195, 1215);
    await flush();
    const stopped = t.fake.reports.find((r) => r.kind === 'stopped');
    expect(stopped?.positionSeconds).toBe(1400);
  });

  it('cancelling the card and stopping later reports the real position', async () => {
    const t = setup({ segments: { ep1: [outro(1200, 1400)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1199);
    t.backend.emit({ type: 'seeked', positionSeconds: 1199 });
    t.playTo(1199, 1205);
    t.controller.dismissNextUp();
    t.playTo(1206, 1230);
    await t.controller.stop();
    expect(t.fake.reports.find((r) => r.kind === 'stopped')?.positionSeconds).toBe(1230);
  });

  it('"play next" in the middle of an episode keeps the real position', async () => {
    const t = setup({ next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.playTo(1, 300);
    await flush();
    t.controller.playNext();
    await flush();
    expect(t.fake.reports.find((r) => r.kind === 'stopped')?.positionSeconds).toBe(300);
  });

  it('pings a transcode that was loaded paused until playback is reported', async () => {
    const t = setup({ planKind: () => 'transcodeHls' });
    await t.controller.start('ep1', { paused: true });
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.fake.take();
    t.clock.advance(25_000);
    await flush();
    // No premature `start`: only the keep-alive ping (resets the server's kill timer).
    expect(t.fake.take()).toEqual(['ping ps1', 'ping ps1']);
    t.controller.play();
    t.backend.emit({ type: 'playing' });
    t.playTo(0, 2);
    t.clock.advance(25_000);
    await flush();
    const calls = t.fake.take();
    expect(calls[0]).toMatch(/^start ep1 ps1/);
    expect(calls.filter((c) => c.startsWith('ping'))).toEqual([]);
  });

  it('does not ping direct play', async () => {
    const t = setup();
    await t.controller.start('ep1', { paused: true });
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.clock.advance(60_000);
    await flush();
    expect(t.fake.calls.filter((c) => c.startsWith('ping'))).toEqual([]);
  });

  it('tolerates the `pause` <video> fires right before `ended`', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1390, 1399.6);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 1399.6, bufferedSeconds: 1400 });
    const before = t.fake.reports.length;
    t.backend.emit({ type: 'paused' });
    expect(t.controller.get().status).toBe('playing');
    t.backend.emit({ type: 'ended' });
    await flush();
    expect(t.controller.get().status).toBe('ended');
    expect(t.fake.reports.slice(before).map((r) => `${r.kind} ${r.isPaused}`)).toEqual([
      'stopped false',
    ]);
  });

  it('a `pause` near the end without `ended` is applied after a short grace period', async () => {
    const t = setup();
    await t.startPlaying();
    t.backend.emit({ type: 'timeupdate', positionSeconds: 1399.5, bufferedSeconds: 1400 });
    t.backend.emit({ type: 'paused' });
    expect(t.controller.get().status).toBe('playing');
    t.clock.advance(1500);
    expect(t.controller.get().status).toBe('paused');
  });
});

describe('fallback chain / recovery', () => {
  it('a transient network error after long direct play reloads the same stage', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 1000);
    t.fake.take();
    t.backend.emit({ type: 'error', code: 'network', detail: 'server restarted' });
    await flush();
    const req = requestsOf(t.fake.take());
    expect(req[0]).toBe('playbackInfo ep1 direct start=1000 a=1 s=-1');
    expect(t.controller.get()).toMatchObject({
      status: 'loading',
      stage: 'direct',
      recovery: { attempt: 1, maxAttempts: 3, reason: 'network', retryAtMs: undefined },
    });
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.playTo(1000, 1002);
    expect(t.controller.get()).toMatchObject({ status: 'playing', recovery: undefined });
  });

  it('network errors separated by playback never escalate (was: second error → transcode)', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 1000);
    t.backend.emit({ type: 'error', code: 'network' });
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.playTo(1000, 1100);
    t.backend.emit({ type: 'error', code: 'network' });
    await flush();
    expect(t.controller.get().stage).toBe('direct');
    expect(t.fake.playbackRequests.every((r) => r.allowVideoStreamCopy !== false)).toBe(true);
    expect(t.controller.get().recovery?.attempt).toBe(1); // budget refilled after 30 s of playback
  });

  it('persistent network errors: backoff, direct → remux, then a final error (never a video transcode)', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 500);
    const failAndWait = async (ms: number): Promise<void> => {
      t.backend.emit({ type: 'error', code: 'network' });
      await flush();
      t.clock.advance(ms);
      await flush();
    };
    await failAndWait(0); // attempt 1: immediate
    await failAndWait(0);
    // attempt 2 waits for the backoff (2 s)
    expect(t.controller.get().recovery).toMatchObject({ attempt: 2, retryAtMs: 2000 });
    expect(t.backend.loads).toHaveLength(2);
    t.clock.advance(2000);
    await flush();
    expect(t.backend.loads).toHaveLength(3);
    await failAndWait(4000); // attempt 3 after 4 s
    expect(t.backend.loads).toHaveLength(4);
    expect(t.controller.get().stage).toBe('direct');
    await failAndWait(0); // budget exhausted → remux (keeps the video stream)
    expect(t.controller.get().stage).toBe('remux');
    for (const wait of [0, 2000, 4000]) await failAndWait(wait);
    expect(t.controller.get().stage).toBe('remux');
    await failAndWait(0);
    expect(t.controller.get()).toMatchObject({
      status: 'error',
      error: { code: 'playbackFailed', reason: 'network' },
      recovery: undefined,
    });
    expect(t.fake.playbackRequests.some((r) => r.allowVideoStreamCopy === false)).toBe(false);
    // retry() starts over.
    t.controller.retry();
    await flush();
    expect(t.controller.get()).toMatchObject({ status: 'loading', stage: 'direct' });
  });

  it('a request failure while reconnecting counts as another attempt, not a final error', async () => {
    let down = false;
    const t = setup({
      api: (api) => ({
        getPlaybackInfo: (id, o) =>
          down ? Promise.reject(new TypeError('Failed to fetch')) : api.getPlaybackInfo(id, o),
      }),
    });
    await t.startPlaying();
    t.playTo(1, 200);
    down = true;
    t.backend.emit({ type: 'error', code: 'network' });
    await flush();
    expect(t.controller.get()).toMatchObject({ status: 'loading', recovery: { attempt: 2 } });
    down = false;
    t.clock.advance(2000);
    await flush();
    expect(t.controller.get().status).toBe('loading');
    expect(last(t.backend.loads)?.startSeconds).toBe(200);
  });

  it('uses the optional error fields: `fatal` escalates at once, `transient` reloads', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 100);
    t.backend.emit({ type: 'error', code: 'unknown', transient: true, httpStatus: 503 });
    await flush();
    expect(t.controller.get()).toMatchObject({ stage: 'direct', recovery: { reason: 'network' } });
    expect(t.controller.get().attempts[0]?.error).toEqual({
      code: 'unknown',
      reason: 'network',
      httpStatus: 503,
    });
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.playTo(100, 102);
    t.backend.emit({ type: 'error', code: 'notSupported', fatal: true });
    await flush();
    expect(t.controller.get().stage).toBe('remux');
    // A client error (403) is not retried.
    t.backend.emit({ type: 'error', code: 'network', httpStatus: 403 });
    await flush();
    expect(t.controller.get()).toMatchObject({ status: 'error', error: { reason: 'network' } });
  });

  it('a decode error at the start moves to the next stage at once', async () => {
    const t = setup();
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    expect(t.controller.get()).toMatchObject({ stage: 'remux', recovery: undefined });
  });

  it('slow 4K remux start: no load timeout at 20 s; one reload before escalating', async () => {
    // Server chooses a remux (HLS) at stage "direct"; ffmpeg needs long for the first segment.
    const t = setup({
      planKind: (_id, o) => (o.enableDirectStream === false ? undefined : 'remuxHls'),
    });
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'waiting' });
    t.clock.advance(20_000);
    await flush();
    expect(t.controller.get()).toMatchObject({ stage: 'direct', status: 'loading' });
    // Data keeps arriving: the watchdog starts over.
    t.clock.advance(30_000);
    t.backend.emit({ type: 'progress', loadedBytes: 1_000_000 });
    t.clock.advance(50_000);
    await flush();
    expect(t.backend.loads).toHaveLength(1);
    t.clock.advance(10_000);
    await flush();
    // 60 s without anything: the same stage once more ...
    expect(t.backend.loads).toHaveLength(2);
    expect(t.controller.get()).toMatchObject({
      stage: 'direct',
      recovery: { attempt: 1, reason: 'loadTimeout' },
    });
    expect(t.controller.get().attempts[0]?.error).toMatchObject({
      code: 'startTimeout',
      reason: 'loadTimeout',
    });
    t.clock.advance(60_000);
    await flush();
    // ... then the next stage.
    expect(t.controller.get().stage).toBe('transcode');
  });

  it('direct play: load timeout (30 s by default) escalates without a reload', async () => {
    const t = setup();
    await t.controller.start('ep1');
    await flush();
    t.clock.advance(29_999);
    expect(t.controller.get().stage).toBe('direct');
    t.clock.advance(1);
    await flush();
    expect(t.controller.get().stage).toBe('remux');
  });

  it('stall watchdog: buffering without progress reloads at the same position', async () => {
    const t = setup({ settings: { stallTimeoutMs: 15_000 } });
    await t.startPlaying();
    t.playTo(1, 600);
    t.backend.emit({ type: 'waiting' });
    expect(t.controller.get().status).toBe('buffering');
    t.clock.advance(10_000);
    t.backend.emit({ type: 'progress' }); // data trickles in: keep waiting
    t.clock.advance(14_999);
    expect(t.backend.loads).toHaveLength(1);
    t.clock.advance(1);
    await flush();
    expect(t.backend.loads).toHaveLength(2);
    expect(last(t.backend.loads)?.startSeconds).toBe(600);
    expect(t.controller.get()).toMatchObject({
      stage: 'direct',
      recovery: { attempt: 1, reason: 'stall' },
    });
  });

  it('stall watchdog: off while paused, cancelled by `playing`', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 50);
    t.backend.emit({ type: 'waiting' });
    t.backend.emit({ type: 'playing' });
    t.clock.advance(120_000);
    t.backend.emit({ type: 'waiting' });
    t.controller.pause();
    t.clock.advance(120_000);
    expect(t.backend.loads).toHaveLength(1);
  });

  it('OK: error while a native seek is in flight falls back at the seek target', async () => {
    const t = setup();
    await t.startPlaying();
    t.controller.seek(900);
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    expect(last(t.fake.playbackRequests)?.startSeconds).toBe(900);
  });

  it('OK: chain terminates (no loop): direct → remux → transcode → error', async () => {
    const t = setup();
    await t.controller.start('ep1');
    await flush();
    for (let i = 0; i < 5; i++) {
      t.backend.emit({ type: 'error', code: 'decode' });
      await flush();
    }
    expect(t.controller.get().status).toBe('error');
    expect(t.fake.playbackRequests).toHaveLength(3);
  });

  it('a decode error that repeats right after each reload does not loop', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 100);
    for (let i = 0; i < 10; i++) {
      t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
      t.backend.emit({ type: 'playing' });
      t.playTo(100, 101); // a second of progress, then the same error
      t.backend.emit({ type: 'error', code: 'decode' });
      await flush();
    }
    expect(t.controller.get().status).toBe('error');
    expect(t.fake.playbackRequests.length).toBeLessThanOrEqual(7);
  });
});

describe('lifecycle', () => {
  it('suspend() during the initial load of an id releases everything; resume() starts it', async () => {
    const t = setup({ positionSeconds: 400 });
    const release = t.fake.hold('getItem');
    const started = t.controller.start('ep1');
    t.controller.suspend(); // app hidden while the spinner shows
    expect(t.controller.get().status).toBe('suspended');
    release();
    await started;
    await flush();
    expect(t.backend.loads).toHaveLength(0);
    t.controller.resume();
    await flush();
    // The original start (resume position) is used.
    expect(last(t.fake.playbackRequests)?.startSeconds).toBe(400);
    expect(t.backend.loads).toHaveLength(1);
  });

  it('retry() after a failed getItem (started by id) starts again', async () => {
    let fail = true;
    const t = setup({
      api: (api) => ({
        getItem: (id, signal) => {
          if (fail) return Promise.reject(new TypeError('Failed to fetch'));
          return api.getItem(id, signal);
        },
      }),
    });
    await t.controller.start('ep1', { startSeconds: 77 });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'error',
      error: { code: 'requestFailed', reason: 'network' },
    });
    fail = false;
    t.controller.retry();
    await flush();
    expect(t.controller.get().status).not.toBe('error');
    expect(last(t.fake.playbackRequests)?.startSeconds).toBe(77);
  });

  it('OK: two start() calls in a row: only the second loads', async () => {
    const t = setup();
    const release = t.fake.hold('getPlaybackInfo');
    const a = t.controller.start('ep1');
    await flush();
    const b = t.controller.start('ep2');
    await flush();
    release();
    await Promise.all([a, b]);
    await flush();
    expect(t.backend.loads.map((l) => l.url)).toEqual([expect.stringContaining('/ep2/')]);
  });

  it('OK: events after stop() are ignored, double ended is harmless', async () => {
    const t = setup({ next: { ep1: 'ep2' }, settings: { autoplayNextEpisode: false } });
    await t.startPlaying();
    await flush();
    t.backend.emit({ type: 'ended' });
    t.backend.emit({ type: 'ended' });
    await flush();
    expect(t.fake.reports.filter((r) => r.kind === 'stopped')).toHaveLength(1);
    await t.controller.stop();
    const before = t.snapshots.length;
    t.backend.emit({ type: 'playing' });
    expect(t.snapshots.length).toBe(before);
    expect(t.clock.pending).toBe(0);
  });

  it('OK: suspend during an audio-change restart, then resume', async () => {
    const t = setup({ planKind: () => 'remuxHls' });
    await t.startPlaying();
    t.playTo(1, 200);
    const release = t.fake.hold('getPlaybackInfo');
    t.controller.selectAudioTrack(2);
    t.controller.suspend();
    release();
    await flush();
    expect(reportsOf(t.fake.calls).slice(-2)).toEqual([
      'stopTranscoding ps1',
      'stopped ep1 ps1 pos=200 paused=false a=2 s=-1',
    ]);
    t.controller.resume();
    await flush();
    expect(last(t.fake.playbackRequests)).toMatchObject({ startSeconds: 200, audioStreamIndex: 2 });
  });
});

describe('audio tracks', () => {
  it('direct play selects the initially chosen (non-default) audio track after loading', async () => {
    // ep1: 1 = eng (container default), 2 = ger. User prefers German.
    const t = setup({ settings: { tracks: { subtitleMode: 'off', audioLanguage: 'de' } } });
    await t.controller.start('ep1');
    await flush();
    expect(t.fake.playbackRequests[0]?.audioStreamIndex).toBe(2);
    expect(t.controller.get().plan?.method).toBe('directPlay');
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    // The <video> element plays the container default (English) unless told otherwise.
    expect(t.backend.commands.slice(-2)).toEqual(['audioTrack 1', 'play']);
  });

  it('direct play: if the backend refuses the initial track, remux with it', async () => {
    const t = setup({ settings: { tracks: { subtitleMode: 'off', audioLanguage: 'de' } } });
    t.backend.audioTrackSupport = false;
    await t.controller.start('ep1', { startSeconds: 60 });
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    await flush();
    expect(playbackInfos(t.fake.calls)).toEqual([
      'playbackInfo ep1 direct start=60 a=2 s=-1',
      'playbackInfo ep1 remux start=60 a=2 s=-1',
    ]);
    expect(t.backend.commands).not.toContain('play');
  });

  it('no direct play when a non-default track is wanted and the backend cannot switch', async () => {
    const t = setup({
      settings: { tracks: { subtitleMode: 'off', audioLanguage: 'de' } },
      caps: { ...WEBOS_CAPS, canSwitchAudioTracks: false },
    });
    await t.controller.start('ep1');
    await flush();
    expect(playbackInfos(t.fake.calls)).toEqual(['playbackInfo ep1 remux start=0 a=2 s=-1']);
    expect(t.controller.get().stage).toBe('remux');
  });

  it('switching natively to a codec the TV cannot decode restarts on the server (DTS on webOS 6)', async () => {
    const item = customItem('m1', [
      { Index: 0, Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160 },
      { Index: 1, Type: 'Audio', Codec: 'eac3', Language: 'eng', Channels: 6, IsDefault: true },
      { Index: 2, Type: 'Audio', Codec: 'dts', Profile: 'DTS-HD MA', Language: 'ger', Channels: 8 },
    ]);
    const t = setup({ items: [item] });
    await t.startPlaying('m1');
    expect(t.controller.get().audioTracks.find((a) => a.index === 2)?.requiresTranscode).toBe(true);
    t.fake.take();
    t.controller.selectAudioTrack(2);
    await flush();
    expect(t.backend.commands).not.toContain('audioTrack 1');
    expect(last(t.fake.playbackRequests)).toMatchObject({
      audioStreamIndex: 2,
      enableDirectPlay: false,
    });
  });

  it('maps tracks with getAudioTracks() (language + position) and passes a hint', async () => {
    const t = setup();
    const calls: [number, unknown][] = [];
    // The platform hides nothing but orders differently: [ger, eng].
    const list: BackendAudioTrack[] = [
      { id: 'a', language: 'de', enabled: false },
      { id: 'b', language: 'en', enabled: true },
    ];
    Object.assign(t.backend, {
      getAudioTracks: () => list,
      setAudioTrack: (position: number, hint?: unknown) => {
        calls.push([position, hint]);
        return true;
      },
    });
    await t.startPlaying();
    t.controller.selectAudioTrack(2);
    expect(calls).toEqual([[0, { language: 'deu', id: 'a', streamIndex: 2 }]]);
    expect(t.controller.get().audioStreamIndex).toBe(2);
  });

  it('unmappable getAudioTracks() list → server restart instead of a wrong track', async () => {
    const t = setup();
    Object.assign(t.backend, {
      getAudioTracks: (): BackendAudioTrack[] => [{ id: 'x', language: 'fr', enabled: true }],
    });
    await t.startPlaying();
    t.playTo(1, 30);
    t.controller.selectAudioTrack(2);
    await flush();
    expect(t.backend.commands).not.toContain('audioTrack 1');
    expect(last(playbackInfos(t.fake.calls))).toBe('playbackInfo ep1 remux start=30 a=2 s=-1');
  });

  it('`audioTrackFailed` after an accepted switch → server restart with the track', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 80);
    t.controller.selectAudioTrack(2);
    expect(t.backend.commands).toContain('audioTrack 1');
    t.backend.emit({ type: 'audioTrackFailed', position: 1, detail: 'no decoder' });
    await flush();
    expect(last(playbackInfos(t.fake.calls))).toBe('playbackInfo ep1 remux start=80 a=2 s=-1');
  });
});

describe('subtitle defaults (policy)', () => {
  const m2 = () =>
    customItem('m2', [
      { Index: 0, Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160 },
      { Index: 1, Type: 'Audio', Codec: 'eac3', Language: 'ger', Channels: 6, IsDefault: true },
      { Index: 2, Type: 'Audio', Codec: 'eac3', Language: 'eng', Channels: 6 },
      {
        Index: 3,
        Type: 'Subtitle',
        Codec: 'pgssub',
        Language: 'ger',
        IsForced: true,
        IsTextSubtitleStream: false,
      },
      { Index: 4, Type: 'Subtitle', Codec: 'pgssub', Language: 'ger', IsTextSubtitleStream: false },
    ]);
  const tracks = {
    audioLanguage: 'de',
    subtitleLanguage: 'de',
    subtitleMode: 'foreignAudio',
  } as const;

  it('a forced PGS chosen by default is not burned in automatically (4K remux stays direct)', async () => {
    const t = setup({ items: [m2()], settings: { tracks } });
    await t.controller.start('m2');
    await flush();
    // The reviewer's original test also expected index 3 in the request, which
    // contradicts direct play (a PGS subtitle in the request means burn-in).
    expect(t.fake.playbackRequests[0]?.subtitleStreamIndex).toBe(-1);
    expect(t.controller.get()).toMatchObject({
      plan: { method: 'directPlay' },
      subtitle: { index: -1, status: 'off' },
      skippedSubtitle: { index: 3, forced: true, reason: 'burnIn' },
    });
    // An explicit choice still works (and clears the notice).
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.controller.selectSubtitleTrack(3);
    await flush();
    expect(last(t.fake.playbackRequests)?.subtitleStreamIndex).toBe(3);
    expect(t.controller.get()).toMatchObject({
      subtitle: { index: 3, status: 'burnedIn' },
      skippedSubtitle: undefined,
    });
  });

  it('autoSelectBurnIn: true restores the old behaviour', async () => {
    const t = setup({ items: [m2()], settings: { tracks: { ...tracks, autoSelectBurnIn: true } } });
    await t.controller.start('m2');
    await flush();
    expect(t.fake.playbackRequests[0]?.subtitleStreamIndex).toBe(3);
    expect(t.controller.get().skippedSubtitle).toBeUndefined();
  });

  it('when the video is transcoded anyway, the skipped subtitle is burned in after all', async () => {
    const t = setup({ items: [m2()], settings: { tracks }, planKind: () => 'transcodeHls' });
    await t.controller.start('m2');
    await flush();
    expect(t.fake.playbackRequests.map((r) => r.subtitleStreamIndex)).toEqual([-1, 3]);
    expect(t.controller.get()).toMatchObject({
      subtitle: { index: 3, status: 'burnedIn' },
      skippedSubtitle: undefined,
    });
  });
});

describe('next up', () => {
  it('seeking forward inside the credits restarts the countdown (was: next episode at once)', async () => {
    const t = setup({ segments: { ep1: [outro(1200, 1400)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1199);
    t.backend.emit({ type: 'seeked', positionSeconds: 1199 });
    t.playTo(1199, 1202); // card visible, countdown 10 s running
    await flush();
    t.controller.seek(1330); // user wants the post-credit scene
    t.backend.emit({ type: 'seeked', positionSeconds: 1330 });
    await flush();
    expect(t.fake.calls).not.toContain('getItem ep2');
    expect(t.controller.get().nextUp).toMatchObject({ visible: true, countdownSeconds: 10 });
    t.playTo(1331, 1340);
    await flush();
    expect(t.fake.calls).toContain('getItem ep2');
  });
});

describe('subtitles / misc', () => {
  it('OK: late VTT of a previous selection is dropped', async () => {
    const t = setup({ settings: { tracks: { subtitleMode: 'off' } } });
    await t.startPlaying();
    const release = t.fake.hold('fetchText');
    t.controller.selectSubtitleTrack(3);
    t.controller.selectSubtitleTrack(-1);
    release();
    await flush();
    expect(t.controller.get().subtitle).toEqual({ index: -1, status: 'off' });
  });

  it('restart mode: cues of a stream starting at an offset are mapped to item time and re-fetched per offset', async () => {
    // Jellyfin shifts the cues of progressive transcodes to the stream start.
    const t = setup({
      planKind: () => 'progressive',
      settings: { tracks: { subtitleMode: 'off' } },
      vtt: 'WEBVTT\n\n00:00:05.000 --> 00:00:08.000\nRelative\n',
    });
    await t.startPlaying('ep1', { startSeconds: 600 });
    t.controller.selectSubtitleTrack(3);
    await flush();
    expect(t.fake.calls.filter((c) => c.startsWith('fetchText'))).toEqual([
      'fetchText http://jf/Videos/ep1/ep1/Subtitles/3/6000000000/Stream.vtt',
    ]);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 6, bufferedSeconds: 10 });
    expect(t.controller.get().positionSeconds).toBe(606);
    expect(t.controller.get().activeCues.map((c) => [c.text, c.startSeconds])).toEqual([
      ['Relative', 605],
    ]);
    // Seek (restart at 900): the cached cues of offset 600 are not reused.
    t.controller.seek(900);
    await flush();
    expect(t.fake.calls.filter((c) => c.startsWith('fetchText'))).toHaveLength(2);
    expect(subtitleUrlOffsetSeconds('/Videos/x/y/Subtitles/3/0/Stream.vtt')).toBe(0);
  });

  it('OK: next-up at the last episode: no card, ends normally', async () => {
    const t = setup({ next: {} });
    await t.startPlaying();
    t.backend.emit({ type: 'ended' });
    expect(t.controller.get()).toMatchObject({ status: 'ended', nextUp: undefined });
  });

  it('OK: WEBOS caps referenced', () => {
    expect(WEBOS_CAPS.canSwitchAudioTracks).toBe(true);
    expect(episodeItem('x').mediaSources[0]?.streams.length).toBe(6);
  });
});
