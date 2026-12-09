import { describe, expect, it } from 'vitest';
import type { MediaSegment } from '../playback/segments';
import { trickplayFrame } from '../playback/trickplay';
import { createUserSession } from '../session';
import { TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import {
  createFakeApi,
  episodeItem,
  FakeBackend,
  FakeClock,
  flush,
  last,
  WEBOS_CAPS,
  type PlanKind,
} from '../testing/player-fakes';
import type { PlaybackInfoOptions } from '../playback/playback-info';
import { createPlayerController, nextFallbackStage, resumePositionSeconds } from './controller';
import type { PlayerSettings, PlayerSnapshot } from './types';

const session = createUserSession(
  {
    id: 'srv:u',
    server: { id: 'srv', name: 'S', address: 'http://jf', version: '10.11.0' },
    user: { id: 'u', name: 'U' },
    accessToken: 'tok',
    lastUsedAt: 0,
  },
  { device: TEST_DEVICE, client: TEST_CLIENT },
);

const BASE_SETTINGS: PlayerSettings = {
  tracks: { subtitleMode: 'off', audioLanguage: 'en' },
  autoplayNextEpisode: true,
  stillWatchingAfterEpisodes: 3,
};

const outro = (start: number, end: number): MediaSegment => ({
  id: 'o',
  itemId: 'x',
  type: 'Outro',
  startSeconds: start,
  endSeconds: end,
});

const REPORT = /^(start|progress|stopped|stopTranscoding) /;
/** Report calls (serialised in their own queue) in order. */
const reportsOf = (calls: readonly string[]): string[] => calls.filter((c) => REPORT.test(c));
/** Item/PlaybackInfo/subtitle requests in order. */
const requestsOf = (calls: readonly string[]): string[] => calls.filter((c) => !REPORT.test(c));

const VTT =
  'WEBVTT\n\n00:10:00.000 --> 00:10:05.000\nHello\n\n00:10:04.000 --> 00:10:08.000\nWorld\n';

function setup(
  options: {
    settings?: Partial<PlayerSettings>;
    segments?: Record<string, MediaSegment[]>;
    next?: Record<string, string>;
    planKind?: (itemId: string, o: PlaybackInfoOptions) => PlanKind | undefined;
    positionSeconds?: number;
  } = {},
) {
  const items = [
    episodeItem('ep1', { index: 1, positionSeconds: options.positionSeconds ?? 0 }),
    episodeItem('ep2', { index: 2 }),
    episodeItem('ep3', { index: 3 }),
    episodeItem('ep4', { index: 4 }),
  ];
  const fake = createFakeApi({
    items,
    segments: options.segments,
    next: options.next,
    planKind: options.planKind,
    vtt: VTT,
  });
  const backend = new FakeBackend();
  const clock = new FakeClock();
  const logs: string[] = [];
  const settings: PlayerSettings = { ...BASE_SETTINGS, ...options.settings };
  const controller = createPlayerController({
    session,
    backend,
    clock,
    api: fake.api,
    getCapabilities: () => WEBOS_CAPS,
    settings: () => settings,
    log: (message) => logs.push(message),
  });
  const snapshots: PlayerSnapshot[] = [];
  controller.subscribe((s) => snapshots.push(s));
  const statuses = (): string[] =>
    snapshots.map((s) => s.status).filter((s, i, all) => i === 0 || all[i - 1] !== s);

  /** Starts and plays `id` to `playing` (emits loaded/playing/timeupdate at the start). */
  const startPlaying = async (id = 'ep1', startOptions = {}): Promise<void> => {
    const done = controller.start(id, startOptions);
    await done;
    await flush();
    const source = backend.loads[backend.loads.length - 1];
    backend.emit({ type: 'loaded', durationSeconds: 1400 });
    backend.emit({ type: 'playing' });
    const at = source?.startSeconds ?? 0;
    backend.emit({ type: 'timeupdate', positionSeconds: at, bufferedSeconds: at + 10 });
    backend.emit({ type: 'timeupdate', positionSeconds: at + 1, bufferedSeconds: at + 10 });
    await flush();
  };

  /** Simulates playback in the backend timeline from `from` to `to` (1 s steps). */
  const playTo = (from: number, to: number): void => {
    for (let t = from; t <= to; t++) {
      backend.emit({ type: 'timeupdate', positionSeconds: t, bufferedSeconds: t + 10 });
    }
  };

  return {
    controller,
    backend,
    clock,
    fake,
    snapshots,
    statuses,
    startPlaying,
    playTo,
    logs,
    settings,
  };
}

describe('PlayerController – start and resume', () => {
  it('starts at the resume position with default tracks and reports start', async () => {
    const t = setup({ positionSeconds: 600 });
    await t.startPlaying();
    expect(t.fake.take()).toEqual([
      'getItem ep1',
      'playbackInfo ep1 direct start=600 a=1 s=-1',
      'start ep1 ps1 pos=600 paused=false a=1 s=-1',
    ]);
    expect(t.backend.loads[0]).toEqual({
      url: 'http://jf/Videos/ep1/stream.mkv?static=true&mediaSourceId=ep1&ApiKey=tok',
      kind: 'file',
      mimeType: 'video/x-matroska',
      startSeconds: 600,
    });
    expect(t.backend.commands).toContain('play');
    const s = t.controller.get();
    expect(s).toMatchObject({
      status: 'playing',
      stage: 'direct',
      seekMode: 'native',
      positionSeconds: 601,
      durationSeconds: 1400,
      bufferedSeconds: 610,
      audioStreamIndex: 1,
      subtitle: { index: -1, status: 'off' },
    });
    expect(s.plan?.method).toBe('directPlay');
    expect(s.attempts).toEqual([{ stage: 'direct', method: 'directPlay' }]);
    expect(s.audioTracks.map((a) => a.label)).toEqual([
      'ENG · Dolby Digital+ · 5.1',
      'DEU · Dolby Digital · 5.1',
    ]);
    expect(s.subtitleTracks.map((x) => x.requiresTranscode)).toEqual([false, false, true]);
    expect(s.trickplay && trickplayFrame(s.trickplay, 601).tileIndex).toBe(0);
    expect(t.statuses()).toEqual(['loading', 'ready', 'playing']);
  });

  it('starts from the beginning below/above the resume thresholds or when asked', async () => {
    expect(resumePositionSeconds({ durationSeconds: 1400, userData: undefined })).toBe(0);
    const ud = (positionSeconds: number) => ({
      durationSeconds: 1000,
      userData: { isFavorite: false, played: false, playCount: 0, positionSeconds },
    });
    expect(resumePositionSeconds(ud(5))).toBe(0);
    expect(resumePositionSeconds(ud(950))).toBe(0);
    expect(resumePositionSeconds(ud(500))).toBe(500);
    expect(resumePositionSeconds(ud(30), { minSeconds: 60 })).toBe(0);

    const t = setup({ positionSeconds: 600 });
    await t.controller.start('ep1', { resume: false });
    expect(t.fake.take()).toContain('playbackInfo ep1 direct start=0 a=1 s=-1');
    await t.controller.start('ep1', { startSeconds: 42, audioStreamIndex: 2 });
    expect(t.fake.take()).toContain('playbackInfo ep1 direct start=42 a=2 s=-1');
  });

  it('can start paused', async () => {
    const t = setup();
    await t.controller.start('ep1', { paused: true });
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    expect(t.controller.get()).toMatchObject({ status: 'paused', playWhenReady: false });
    expect(t.backend.commands).not.toContain('play');
    // No start timeout while paused.
    t.clock.advance(60_000);
    expect(t.controller.get().status).toBe('paused');
    t.controller.play();
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    await flush();
    expect(t.fake.calls.filter((c) => c.startsWith('start'))).toHaveLength(1);
  });

  it('selects tracks by preference (foreign audio → subtitles) and loads text subtitles', async () => {
    const t = setup({
      settings: {
        tracks: { audioLanguage: 'en', subtitleLanguage: 'de', subtitleMode: 'foreignAudio' },
      },
    });
    await t.controller.start('ep1', { startSeconds: 601 });
    await flush();
    expect(t.fake.take()).toEqual([
      'getItem ep1',
      'playbackInfo ep1 direct start=601 a=1 s=-1',
      'fetchText http://jf/Videos/ep1/ep1/Subtitles/4/0/Stream.vtt',
    ]);
    expect(t.controller.get().subtitle).toEqual({ index: 4, status: 'ready' });
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 604.5, bufferedSeconds: 610 });
    expect(t.controller.get().activeCues.map((c) => c.text)).toEqual(['Hello', 'World']);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 606, bufferedSeconds: 610 });
    expect(t.controller.get().activeCues.map((c) => c.text)).toEqual(['World']);
  });
});

describe('PlayerController – fallback chain', () => {
  it('direct play → remux → transcode → final error, keeping the position', async () => {
    const t = setup({ positionSeconds: 600 });
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'error', code: 'decode', detail: 'pipeline error' });
    await flush();
    expect(t.controller.get()).toMatchObject({ status: 'loading', stage: 'remux' });
    // (A network error would reload the same stage first; see review.test.ts.)
    t.backend.emit({ type: 'error', code: 'notSupported' });
    await flush();
    expect(t.controller.get().stage).toBe('transcode');
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    const calls = t.fake.take();
    expect(requestsOf(calls)).toEqual([
      'getItem ep1',
      'playbackInfo ep1 direct start=600 a=1 s=-1',
      'playbackInfo ep1 remux start=600 a=1 s=-1',
      'playbackInfo ep1 transcode start=600 a=1 s=-1',
    ]);
    // Each failed transcode session is stopped; never played: no start/stopped.
    expect(reportsOf(calls)).toEqual(['stopTranscoding ps2', 'stopTranscoding ps3']);
    expect(t.backend.loads.map((l) => [l.kind, l.startSeconds])).toEqual([
      ['file', 600],
      ['hls', 600],
      ['hls', 600],
    ]);
    const s = t.controller.get();
    expect(s.status).toBe('error');
    expect(s.error?.code).toBe('playbackFailed');
    expect(s.attempts).toEqual([
      {
        stage: 'direct',
        method: 'directPlay',
        error: { code: 'decode', reason: 'decode', detail: 'pipeline error' },
      },
      {
        stage: 'remux',
        method: 'directStream',
        error: { code: 'notSupported', reason: 'notSupported' },
      },
      { stage: 'transcode', method: 'transcode', error: { code: 'decode', reason: 'decode' } },
    ]);
    // Never played: no start/stopped reports.
    expect(t.fake.reports).toEqual([]);
  });

  it('falls back when nothing progresses within the start timeout', async () => {
    const t = setup({ settings: { startTimeoutMs: 15_000 } });
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 0, bufferedSeconds: 0 });
    t.clock.advance(14_999);
    expect(t.controller.get().stage).toBe('direct');
    t.clock.advance(1);
    await flush();
    expect(t.controller.get().stage).toBe('remux');
    expect(t.controller.get().attempts[0]?.error?.code).toBe('startTimeout');
    // Progress on the remux stops the watchdog.
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.playTo(0, 2);
    t.clock.advance(60_000);
    expect(t.controller.get()).toMatchObject({ stage: 'remux', status: 'playing' });
  });

  it('mid-playback: reloads the stage once, then falls back, keeping the position and the start report', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 100);
    t.fake.take();
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    // After playback had run, the same stage gets one more try first.
    expect(t.fake.take()).toEqual(['playbackInfo ep1 direct start=100 a=1 s=-1']);
    expect(t.controller.get().recovery).toMatchObject({ attempt: 1, maxAttempts: 1 });
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    expect(t.fake.take()).toEqual(['playbackInfo ep1 remux start=100 a=1 s=-1']);
    expect(t.controller.get()).toMatchObject({ positionSeconds: 100, recovery: undefined });
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    await flush();
    // The new play session is reported as progress, not as a new start.
    expect(t.fake.take()).toEqual(['progress ep1 ps3 pos=100 paused=false a=1 s=-1']);
    await t.controller.stop();
    expect(t.fake.take()).toEqual([
      'stopped ep1 ps3 pos=100 paused=false a=1 s=-1',
      'stopTranscoding ps3',
    ]);
  });

  it('skips a stage that yields the same stream and reports failed stops', async () => {
    // The server direct-streams the static file again when direct play is disabled.
    const t = setup({
      planKind: (_id, o) => (o.allowVideoStreamCopy === false ? undefined : 'directPlay'),
    });
    await t.startPlaying();
    t.playTo(1, 50);
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    t.backend.emit({ type: 'error', code: 'decode' }); // the reload fails as well
    await flush();
    expect(t.fake.calls.filter((c) => c.startsWith('playbackInfo'))).toEqual([
      'playbackInfo ep1 direct start=0 a=1 s=-1',
      'playbackInfo ep1 direct start=50 a=1 s=-1',
      'playbackInfo ep1 remux start=50 a=1 s=-1',
      'playbackInfo ep1 transcode start=50 a=1 s=-1',
    ]);
    expect(t.controller.get().stage).toBe('transcode');
    t.backend.emit({ type: 'error', code: 'decode' });
    await flush();
    expect(t.controller.get().status).toBe('error');
    // The last reported play session (ps1) is stopped as failed.
    expect(reportsOf(t.fake.calls)).toEqual([
      'start ep1 ps1 pos=0 paused=false a=1 s=-1',
      'stopped ep1 ps1 pos=50 paused=false a=1 s=-1 failed',
      'stopTranscoding ps4',
    ]);
  });

  it('computes the next stage', () => {
    expect(nextFallbackStage('direct', undefined)).toBe('remux');
    expect(nextFallbackStage('transcode', undefined)).toBeUndefined();
  });

  it('turns server refusals into a final error and can retry', async () => {
    const t = setup();
    const failing = { ...t.fake.api };
    let refuse = true;
    const controller = createPlayerController({
      session,
      backend: t.backend,
      clock: t.clock,
      api: {
        ...failing,
        getPlaybackInfo: (id, o) => {
          if (refuse) {
            const error = new Error('NoCompatibleStream');
            return Promise.reject(Object.assign(error, { name: 'PlaybackError' }));
          }
          return failing.getPlaybackInfo(id, o);
        },
      },
      getCapabilities: () => WEBOS_CAPS,
      settings: BASE_SETTINGS,
      log: () => undefined,
    });
    await controller.start('ep1', { startSeconds: 30 });
    expect(controller.get()).toMatchObject({ status: 'error', error: { code: 'requestFailed' } });
    refuse = false;
    controller.retry();
    await flush();
    expect(controller.get().status).toBe('loading');
    expect(last(t.backend.loads)?.startSeconds).toBe(30);
  });
});

describe('PlayerController – seeking', () => {
  it('seeks in the backend for direct play and reports progress', async () => {
    const t = setup();
    await t.startPlaying();
    t.fake.take();
    t.backend.take();
    t.controller.seek(300);
    expect(t.controller.get()).toMatchObject({
      status: 'seeking',
      positionSeconds: 300,
      seekTargetSeconds: 300,
    });
    // Stale time updates during the seek are ignored.
    t.backend.emit({ type: 'timeupdate', positionSeconds: 2, bufferedSeconds: 3 });
    expect(t.controller.get().positionSeconds).toBe(300);
    t.backend.emit({ type: 'seeked', positionSeconds: 300 });
    await flush();
    expect(t.backend.take()).toEqual(['seek 300']);
    expect(t.controller.get()).toMatchObject({ status: 'playing', seekTargetSeconds: undefined });
    expect(t.fake.take()).toEqual(['progress ep1 ps1 pos=300 paused=false a=1 s=-1']);
    // Clamped to the duration / 0.
    t.controller.seekBy(-1000);
    expect(t.backend.take()).toEqual(['seek 0']);
  });

  it('restarts a progressive transcode at the target and maps the timeline', async () => {
    const t = setup({ planKind: () => 'progressive' });
    await t.startPlaying();
    expect(t.controller.get().seekMode).toBe('restart');
    t.fake.take();
    t.controller.seek(500);
    expect(t.controller.get().status).toBe('seeking');
    await flush();
    expect(t.fake.take().sort()).toEqual([
      'playbackInfo ep1 direct start=500 a=1 s=-1',
      'stopTranscoding ps1',
    ]);
    const source = last(t.backend.loads);
    expect(source?.startSeconds).toBe(0);
    expect(source?.url).toContain('StartTimeTicks=5000000000');
    t.backend.emit({ type: 'loaded', durationSeconds: Number.POSITIVE_INFINITY });
    expect(t.controller.get().status).toBe('seeking');
    t.backend.emit({ type: 'playing' });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 2, bufferedSeconds: 8 });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'playing',
      streamOffsetSeconds: 500,
      positionSeconds: 502,
      bufferedSeconds: 508,
      durationSeconds: 1400,
    });
    expect(t.fake.take()).toEqual(['progress ep1 ps2 pos=500 paused=false a=1 s=-1']);
  });

  it('queues seeks while loading', async () => {
    const t = setup({ positionSeconds: 600 });
    const release = t.fake.hold('getItem');
    const started = t.controller.start('ep1');
    t.controller.seek(100); // before the item is known
    release();
    await started;
    expect(t.fake.calls).toContain('playbackInfo ep1 direct start=100 a=1 s=-1');
    // A seek after the stream was handed over is applied once it is loaded.
    t.controller.seek(200);
    expect(t.controller.get()).toMatchObject({ positionSeconds: 200, seekTargetSeconds: 200 });
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    expect(t.backend.commands.slice(-2)).toEqual(['play', 'seek 200']);
    t.backend.emit({ type: 'seeked', positionSeconds: 200 });
    expect(t.controller.get()).toMatchObject({ status: 'playing', positionSeconds: 200 });
  });
});

/**
 * TV pipelines (webOS/Tizen native HLS) fire `seeked` while `currentTime`
 * and the following `timeupdate`s still report the old position.
 */
describe('PlayerController – seeks confirmed late by the backend', () => {
  /** Plays ep1 to `at` s (1 s steps) and clears the recorded calls. */
  const playingAt = async (at: number, options: Parameters<typeof setup>[0] = {}) => {
    const t = setup(options);
    await t.startPlaying();
    t.playTo(2, at);
    t.fake.take();
    t.backend.take();
    return t;
  };

  it('keeps the target through a premature seeked and stale time updates', async () => {
    const t = await playingAt(900);
    t.controller.seek(0);
    expect(t.backend.take()).toEqual(['seek 0']);
    t.backend.emit({ type: 'waiting' });
    t.backend.emit({ type: 'seeked', positionSeconds: 900 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 900.2, bufferedSeconds: 960 });
    t.backend.emit({ type: 'progress', bufferedSeconds: 960 });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'buffering',
      positionSeconds: 0,
      seekTargetSeconds: 0,
    });
    // The buffer of the old position is not shown at the target.
    expect(t.controller.get().bufferedSeconds).toBe(0);
    expect(reportsOf(t.fake.take())).toEqual(['progress ep1 ps1 pos=0 paused=false a=1 s=-1']);
    // The target arrives.
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 0, seekTargetSeconds: 0 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 0.4, bufferedSeconds: 10 });
    expect(t.controller.get()).toMatchObject({
      status: 'playing',
      positionSeconds: 0.4,
      seekTargetSeconds: undefined,
      bufferedSeconds: 10,
    });
    // Back to normal: later positions are applied as they come.
    t.backend.emit({ type: 'timeupdate', positionSeconds: 1.4, bufferedSeconds: 10 });
    expect(t.controller.get().positionSeconds).toBe(1.4);
  });

  it('a well-behaved backend confirms with seeked as before', async () => {
    const t = await playingAt(900);
    t.controller.seek(300);
    t.backend.emit({ type: 'seeked', positionSeconds: 300 });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'playing',
      positionSeconds: 300,
      seekTargetSeconds: undefined,
    });
    expect(reportsOf(t.fake.take())).toEqual(['progress ep1 ps1 pos=300 paused=false a=1 s=-1']);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 300.5, bufferedSeconds: 310 });
    expect(t.controller.get().positionSeconds).toBe(300.5);
  });

  it('consecutive seeks keep the first origin and seek relative to the target', async () => {
    const t = await playingAt(900);
    t.controller.seek(600);
    t.controller.seek(300);
    t.backend.emit({ type: 'seeked', positionSeconds: 900 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 900.4, bufferedSeconds: 910 });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 300, seekTargetSeconds: 300 });
    t.controller.seekBy(-10);
    expect(t.backend.take()).toEqual(['seek 600', 'seek 300', 'seek 290']);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 900.8, bufferedSeconds: 910 });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 290, seekTargetSeconds: 290 });
    t.backend.emit({ type: 'seeked', positionSeconds: 290 });
    expect(t.controller.get()).toMatchObject({
      positionSeconds: 290,
      seekTargetSeconds: undefined,
    });
  });

  it('a seek while paused shows and reports the target until playback confirms it', async () => {
    const t = await playingAt(900);
    t.controller.pause();
    t.backend.emit({ type: 'paused' });
    await flush();
    t.fake.take();
    t.controller.seek(100);
    t.backend.emit({ type: 'seeked', positionSeconds: 900 });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'paused',
      positionSeconds: 100,
      seekTargetSeconds: 100,
    });
    expect(reportsOf(t.fake.take())).toEqual(['progress ep1 ps1 pos=100 paused=true a=1 s=-1']);
    t.clock.advance(20_000);
    expect(t.controller.get()).toMatchObject({ positionSeconds: 100, seekTargetSeconds: 100 });
    t.controller.play();
    t.backend.emit({ type: 'playing' });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 900.1, bufferedSeconds: 910 });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 100, seekTargetSeconds: 100 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 100.5, bufferedSeconds: 110 });
    expect(t.controller.get()).toMatchObject({
      status: 'playing',
      positionSeconds: 100.5,
      seekTargetSeconds: undefined,
    });
  });

  it('a stall after a premature seeked reloads at the target (stale updates do not re-arm it)', async () => {
    const t = await playingAt(900);
    t.controller.seek(0);
    t.backend.emit({ type: 'waiting' });
    t.backend.emit({ type: 'seeked', positionSeconds: 900 });
    for (let i = 0; i < 3; i++) {
      t.clock.advance(9_000);
      t.backend.emit({ type: 'timeupdate', positionSeconds: 900.2 + i, bufferedSeconds: 960 });
    }
    t.clock.advance(3_000);
    await flush();
    expect(requestsOf(t.fake.take())).toEqual(['playbackInfo ep1 direct start=0 a=1 s=-1']);
    expect(t.controller.get()).toMatchObject({ status: 'loading', positionSeconds: 0 });
  });

  it('an error after a premature seeked reloads at the target', async () => {
    const t = await playingAt(900);
    t.controller.seek(0);
    t.backend.emit({ type: 'seeked', positionSeconds: 900 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 900.2, bufferedSeconds: 960 });
    t.backend.emit({ type: 'error', code: 'network' });
    await flush();
    expect(requestsOf(t.fake.take())).toEqual(['playbackInfo ep1 direct start=0 a=1 s=-1']);
    expect(t.controller.get()).toMatchObject({ positionSeconds: 0, seekTargetSeconds: undefined });
  });

  it('rewinding out of the credits does not bring the next-up card back', async () => {
    const t = await playingAt(5, { segments: { ep1: [outro(1300, 1400)] }, next: { ep1: 'ep2' } });
    t.controller.seek(1310);
    t.backend.emit({ type: 'seeked', positionSeconds: 1310 });
    t.playTo(1310, 1312);
    expect(t.controller.get().nextUp).toMatchObject({ visible: true, countdownSeconds: 8 });
    t.controller.seek(100);
    // Hidden at once (evaluated at the target).
    expect(t.controller.get().nextUp?.visible).toBe(false);
    t.backend.emit({ type: 'seeked', positionSeconds: 1312 });
    t.playTo(1313, 1330); // the old pipeline still reports the credits
    await flush();
    expect(t.controller.get()).toMatchObject({
      item: { id: 'ep1' },
      positionSeconds: 100,
      nextUp: { visible: false, countdownSeconds: undefined },
    });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 100.4, bufferedSeconds: 110 });
    expect(t.controller.get()).toMatchObject({
      positionSeconds: 100.4,
      seekTargetSeconds: undefined,
      nextUp: { visible: false },
    });
  });

  it('seeking into the credits still shows the card with a full countdown', async () => {
    const t = await playingAt(5, { segments: { ep1: [outro(1300, 1400)] }, next: { ep1: 'ep2' } });
    t.controller.seek(1310);
    expect(t.controller.get().nextUp).toMatchObject({ visible: true, countdownSeconds: 10 });
    t.backend.emit({ type: 'seeked', positionSeconds: 5 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 5.3, bufferedSeconds: 10 });
    expect(t.controller.get().nextUp).toMatchObject({ visible: true, countdownSeconds: 10 });
    t.playTo(1310, 1315);
    expect(t.controller.get().nextUp?.countdownSeconds).toBe(5);
  });

  it('safety valve: accepts a position that keeps advancing while playing', async () => {
    const t = await playingAt(900);
    t.controller.seek(0);
    t.backend.emit({ type: 'seeked', positionSeconds: 900 });
    t.fake.take();
    // A frozen old position never wins.
    for (let i = 0; i < 6; i++) {
      t.clock.advance(1000);
      t.backend.emit({ type: 'timeupdate', positionSeconds: 900, bufferedSeconds: 960 });
    }
    expect(t.controller.get()).toMatchObject({ positionSeconds: 0, seekTargetSeconds: 0 });
    // Nor does it while buffering.
    t.backend.emit({ type: 'waiting' });
    for (let i = 1; i <= 6; i++) {
      t.clock.advance(1000);
      t.backend.emit({ type: 'timeupdate', positionSeconds: 900 + i, bufferedSeconds: 960 });
    }
    expect(t.controller.get()).toMatchObject({ positionSeconds: 0, seekTargetSeconds: 0 });
    // Really playing there: accepted after 15 s of advancing playback.
    t.backend.emit({ type: 'playing' });
    for (let i = 7; i <= 21; i++) {
      t.clock.advance(1000);
      t.backend.emit({ type: 'timeupdate', positionSeconds: 900 + i, bufferedSeconds: 960 });
      expect(t.controller.get().positionSeconds).toBe(0);
    }
    t.clock.advance(1000);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 922, bufferedSeconds: 960 });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'playing',
      positionSeconds: 922,
      seekTargetSeconds: undefined,
    });
    // Periodic reports kept the target; the accepted position is reported at once.
    const reports = reportsOf(t.fake.take());
    expect(reports.slice(0, -1).every((r) => r.includes(' pos=0 '))).toBe(true);
    expect(reports[reports.length - 1]).toBe('progress ep1 ps1 pos=922 paused=false a=1 s=-1');
  });

  it('safety valve: old content playing on does not win while data for the target arrives', async () => {
    const t = await playingAt(100);
    t.controller.seek(1000);
    // Premature `seeked`; the element keeps playing its old buffer (no `waiting`).
    t.backend.emit({ type: 'seeked', positionSeconds: 100 });
    for (let i = 1; i <= 30; i++) {
      t.clock.advance(1000);
      t.backend.emit({ type: 'timeupdate', positionSeconds: 100 + i, bufferedSeconds: 160 });
      // Segments for the target arrive: the buffer at the old position does not grow.
      t.backend.emit({ type: 'progress', bufferedSeconds: 160 });
    }
    expect(t.controller.get()).toMatchObject({ positionSeconds: 1000, seekTargetSeconds: 1000 });
    // `waiting` starts the time over as well.
    for (let i = 31; i <= 50; i++) {
      t.clock.advance(1000);
      if (i % 10 === 0) t.backend.emit({ type: 'waiting' });
      if (i % 10 === 1) t.backend.emit({ type: 'playing' });
      t.backend.emit({ type: 'timeupdate', positionSeconds: 100 + i, bufferedSeconds: 160 });
    }
    expect(t.controller.get()).toMatchObject({ positionSeconds: 1000, seekTargetSeconds: 1000 });
  });

  it('safety valve: fires for a device that stays at the old place (its own buffer grows)', async () => {
    const t = await playingAt(100);
    t.controller.seek(1000);
    t.backend.emit({ type: 'seeked', positionSeconds: 100 });
    // (The first progress has nothing to compare with: the time starts at the second update.)
    for (let i = 1; i <= 16; i++) {
      t.clock.advance(1000);
      t.backend.emit({ type: 'timeupdate', positionSeconds: 100 + i, bufferedSeconds: 160 + i });
      t.backend.emit({ type: 'progress', bufferedSeconds: 160 + i });
      expect(t.controller.get().positionSeconds).toBe(1000);
    }
    t.clock.advance(1000);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 117, bufferedSeconds: 177 });
    expect(t.controller.get()).toMatchObject({
      positionSeconds: 117,
      seekTargetSeconds: undefined,
    });
  });

  it('small seeks and keyframe landings confirm normally', async () => {
    const t = await playingAt(900);
    // Forward 10 s, landing on a keyframe 4.5 s early.
    t.controller.seekBy(10);
    t.backend.emit({ type: 'seeked', positionSeconds: 905.5 });
    expect(t.controller.get()).toMatchObject({
      positionSeconds: 905.5,
      seekTargetSeconds: undefined,
    });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 905.7, bufferedSeconds: 915 });
    expect(t.controller.get().positionSeconds).toBe(905.7);
    // Back 10 s, landing early.
    t.controller.seekBy(-10);
    t.backend.emit({ type: 'seeked', positionSeconds: 892 });
    expect(t.controller.get()).toMatchObject({
      positionSeconds: 892,
      seekTargetSeconds: undefined,
    });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 892, bufferedSeconds: 902 });
    // Forward 10 s with a premature seeked: the first moved position confirms.
    t.controller.seekBy(10);
    t.backend.emit({ type: 'seeked', positionSeconds: 892.1 });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 902, seekTargetSeconds: 902 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 900, bufferedSeconds: 910 });
    expect(t.controller.get()).toMatchObject({
      positionSeconds: 900,
      seekTargetSeconds: undefined,
    });
    expect(t.backend.take()).toEqual(['seek 910', 'seek 895.7', 'seek 902']);
  });

  it('stale time updates after a seeked at the target (reported by the backend itself) are dropped', async () => {
    const t = await playingAt(900);
    t.controller.seek(0);
    t.backend.emit({ type: 'seeked', positionSeconds: 0 });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 0, seekTargetSeconds: undefined });
    t.backend.emit({ type: 'playing' });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 900.2, bufferedSeconds: 960 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 900.2, bufferedSeconds: 960 });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 0, bufferedSeconds: 0 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 0.3, bufferedSeconds: 8 });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 0.3, bufferedSeconds: 8 });
    // Confirmed: positions are applied as they come again.
    t.backend.emit({ type: 'timeupdate', positionSeconds: 600, bufferedSeconds: 610 });
    expect(t.controller.get().positionSeconds).toBe(600);
  });

  it('consecutive +10 s steps: a late position at the previous target is stale', async () => {
    const t = await playingAt(100);
    t.controller.seekBy(10);
    t.backend.emit({ type: 'seeked', positionSeconds: 110 });
    t.controller.seekBy(10);
    t.backend.emit({ type: 'seeked', positionSeconds: 120 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 110.3, bufferedSeconds: 130 });
    expect(t.controller.get().positionSeconds).toBe(120);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 120.3, bufferedSeconds: 130 });
    expect(t.controller.get()).toMatchObject({
      positionSeconds: 120.3,
      seekTargetSeconds: undefined,
    });
  });

  it('a far seek then −10 s: a late position at the far target is stale', async () => {
    const t = await playingAt(100);
    t.controller.seek(700);
    t.backend.emit({ type: 'seeked', positionSeconds: 700 });
    t.controller.seekBy(-10);
    t.backend.emit({ type: 'seeked', positionSeconds: 690 });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 700.2, bufferedSeconds: 710 });
    expect(t.controller.get().positionSeconds).toBe(690);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 690.3, bufferedSeconds: 700 });
    expect(t.controller.get().positionSeconds).toBe(690.3);
  });

  it('a held direction key (30 steps): late intermediate positions never move the bar', async () => {
    const t = await playingAt(100);
    for (let i = 0; i < 30; i++) t.controller.seekBy(10);
    expect(t.controller.get()).toMatchObject({ positionSeconds: 400, seekTargetSeconds: 400 });
    expect(t.backend.take()).toHaveLength(30);
    // The device catches up late, reporting earlier targets of the run.
    t.backend.emit({ type: 'seeked', positionSeconds: 110 });
    for (const late of [110.2, 150.3, 250.1, 330.4, 390.4, 100.5]) {
      t.backend.emit({ type: 'timeupdate', positionSeconds: late, bufferedSeconds: late + 5 });
      expect(t.controller.get()).toMatchObject({ positionSeconds: 400, seekTargetSeconds: 400 });
    }
    // Lands on a keyframe just before the target.
    t.backend.emit({ type: 'timeupdate', positionSeconds: 395.8, bufferedSeconds: 405 });
    expect(t.controller.get()).toMatchObject({
      positionSeconds: 395.8,
      seekTargetSeconds: undefined,
    });
  });

  it('spec event order while playing (timeupdate before seeked) confirms as before', async () => {
    const t = await playingAt(900);
    t.controller.seek(300);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 300, bufferedSeconds: 300 });
    t.backend.emit({ type: 'seeked', positionSeconds: 300 });
    t.backend.emit({ type: 'progress', bufferedSeconds: 330 });
    expect(t.controller.get()).toMatchObject({
      status: 'playing',
      positionSeconds: 300,
      seekTargetSeconds: undefined,
      bufferedSeconds: 330,
    });
    t.backend.emit({ type: 'timeupdate', positionSeconds: 300.25, bufferedSeconds: 331 });
    expect(t.controller.get()).toMatchObject({ positionSeconds: 300.25, bufferedSeconds: 331 });
  });

  it('spec event order while paused: a real seeked confirms, buffer updates follow', async () => {
    const t = await playingAt(900);
    t.controller.pause();
    t.backend.emit({ type: 'paused' });
    t.controller.seek(100);
    expect(t.controller.get().bufferedSeconds).toBe(100);
    t.backend.emit({ type: 'timeupdate', positionSeconds: 100, bufferedSeconds: 100 });
    t.backend.emit({ type: 'seeked', positionSeconds: 100 });
    t.backend.emit({ type: 'progress', bufferedSeconds: 130 });
    expect(t.controller.get()).toMatchObject({
      status: 'paused',
      positionSeconds: 100,
      seekTargetSeconds: undefined,
      bufferedSeconds: 130,
    });
    t.backend.emit({ type: 'progress', bufferedSeconds: 160 });
    expect(t.controller.get().bufferedSeconds).toBe(160);
  });

  it('a seek to an intro start offers the skip at seek time, while the seek is pending', async () => {
    const intro: MediaSegment = {
      id: 'i',
      itemId: 'ep1',
      type: 'Intro',
      startSeconds: 10,
      endSeconds: 70,
    };
    const t = await playingAt(300, { segments: { ep1: [intro] } });
    t.controller.seek(10);
    // The UI does not give the button focus while `seekTargetSeconds` is set
    // (see `shouldFocusSkip` and the PlayerScreen test).
    expect(t.controller.get()).toMatchObject({
      seekTargetSeconds: 10,
      skipOffer: { segment: intro, shownAtSeconds: 10 },
    });
  });
});

describe('PlayerController – scrubbing', () => {
  it('moves a preview, accelerates while held and seeks after release', async () => {
    const t = setup();
    await t.startPlaying(); // at 1 s
    t.playTo(1, 100);
    t.backend.take();
    for (let i = 0; i < 3; i++) {
      t.controller.scrubStep(1);
      t.clock.advance(200);
    }
    expect(t.controller.get().scrub).toMatchObject({ positionSeconds: 130, originSeconds: 100 });
    // Keep holding for > 1.5 s: 30 s steps.
    for (let i = 0; i < 8; i++) {
      t.controller.scrubStep(1);
      t.clock.advance(200);
    }
    expect(t.controller.get().scrub?.stepSeconds).toBe(30);
    const preview = t.controller.get().scrub?.positionSeconds ?? 0;
    expect(t.backend.commands).toEqual([]);
    t.controller.scrubRelease();
    t.clock.advance(799);
    expect(t.backend.commands).toEqual([]);
    // Pressing again cancels the pending commit.
    t.controller.scrubStep(-1);
    t.controller.scrubRelease();
    t.clock.advance(800);
    expect(t.backend.take()).toEqual([`seek ${preview - 10}`]);
    expect(t.controller.get().scrub).toBeUndefined();
  });

  it('commits immediately with OK and cancels with Back', async () => {
    const t = setup();
    await t.startPlaying();
    t.backend.take();
    expect(t.controller.scrubCancel()).toBe(false);
    t.controller.scrubStep(1);
    expect(t.controller.scrubCancel()).toBe(true);
    t.clock.advance(5000);
    expect(t.backend.take()).toEqual([]);
    t.controller.scrubStep(-1); // clamped at 0
    t.controller.scrubRelease();
    expect(t.controller.scrubCommit()).toBe(true);
    expect(t.backend.take()).toEqual(['seek 0']);
    t.clock.advance(5000);
    expect(t.backend.take()).toEqual([]);
    expect(t.controller.scrubCommit()).toBe(false);
  });
});

describe('PlayerController – tracks', () => {
  it('switches audio in the backend for direct play', async () => {
    const t = setup();
    await t.startPlaying();
    t.fake.take();
    t.controller.selectAudioTrack(2);
    await flush();
    expect(t.backend.commands).toContain('audioTrack 1');
    expect(t.controller.get().audioStreamIndex).toBe(2);
    expect(t.fake.take()).toEqual(['progress ep1 ps1 pos=1 paused=false a=2 s=-1']);
  });

  it('remuxes at the current position when the backend cannot switch', async () => {
    const t = setup();
    t.backend.audioTrackSupport = false;
    await t.startPlaying();
    t.playTo(1, 42);
    t.fake.take();
    t.controller.selectAudioTrack(2);
    await flush();
    // Direct play cannot select the track: the server remuxes with it.
    expect(t.fake.take()).toEqual(['playbackInfo ep1 remux start=42 a=2 s=-1']);
    expect(last(t.backend.loads)?.startSeconds).toBe(42);
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    await flush();
    expect(t.fake.take()).toEqual(['progress ep1 ps2 pos=42 paused=false a=2 s=-1']);
  });

  it('restarts transcodes for audio changes and stops the old transcode', async () => {
    const t = setup({ planKind: () => 'transcodeHls' });
    await t.startPlaying();
    t.fake.take();
    t.controller.selectAudioTrack(2);
    await flush();
    expect(t.fake.take().sort()).toEqual([
      'playbackInfo ep1 direct start=1 a=2 s=-1',
      'stopTranscoding ps1',
    ]);
    expect(t.backend.commands).not.toContain('audioTrack 1');
  });

  it('renders text subtitles on the client without a restart, and turns them off', async () => {
    const t = setup();
    await t.startPlaying();
    t.fake.take();
    const loads = t.backend.loads.length;
    t.controller.selectSubtitleTrack(3);
    expect(t.controller.get().subtitle).toEqual({ index: 3, status: 'loading' });
    await flush();
    expect(t.fake.take()).toEqual([
      'fetchText http://jf/Videos/ep1/ep1/Subtitles/3/0/Stream.vtt',
      'progress ep1 ps1 pos=1 paused=false a=1 s=3',
    ]);
    expect(t.backend.loads.length).toBe(loads);
    expect(t.controller.get().subtitle.status).toBe('ready');
    t.backend.emit({ type: 'timeupdate', positionSeconds: 601, bufferedSeconds: 601 });
    expect(t.controller.get().activeCues.map((c) => c.text)).toEqual(['Hello']);
    t.controller.selectSubtitleTrack(-1);
    expect(t.controller.get()).toMatchObject({
      subtitle: { index: -1, status: 'off' },
      activeCues: [],
    });
    expect(t.backend.loads.length).toBe(loads);
  });

  it('burns in image subtitles with a restart and removes them again', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 20);
    t.fake.take();
    t.controller.selectSubtitleTrack(5);
    expect(t.controller.get().subtitle).toEqual({ index: 5, status: 'pending' });
    await flush();
    expect(t.fake.take()).toEqual(['playbackInfo ep1 direct start=20 a=1 s=5']);
    expect(t.controller.get()).toMatchObject({
      subtitle: { index: 5, status: 'burnedIn' },
      plan: { method: 'transcode', subtitleBurnedIn: true },
    });
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.playTo(20, 30);
    await flush();
    t.fake.take();
    // Back to a text subtitle: restart without burn-in, then load the VTT.
    t.controller.selectSubtitleTrack(4);
    await flush();
    const calls = t.fake.take();
    expect(requestsOf(calls)).toEqual([
      'playbackInfo ep1 direct start=30 a=1 s=-1',
      'fetchText http://jf/Videos/ep1/ep1/Subtitles/4/0/Stream.vtt',
    ]);
    expect(reportsOf(calls)).toEqual(['stopTranscoding ps2']);
    expect(t.controller.get()).toMatchObject({
      subtitle: { index: 4, status: 'ready' },
      plan: { method: 'directPlay' },
    });
  });

  it('applies track changes made while the PlaybackInfo request is in flight', async () => {
    const t = setup();
    const release = t.fake.hold('getPlaybackInfo');
    const started = t.controller.start('ep1');
    await flush();
    t.controller.selectAudioTrack(2);
    release();
    await started;
    await flush();
    expect(t.fake.calls.filter((c) => c.startsWith('playbackInfo'))).toEqual([
      'playbackInfo ep1 direct start=0 a=1 s=-1',
      'playbackInfo ep1 direct start=0 a=2 s=-1',
    ]);
    expect(t.backend.loads).toHaveLength(1);
    expect(t.controller.get().audioStreamIndex).toBe(2);
  });
});

describe('PlayerController – media segments', () => {
  it('offers skipping the intro, seeks to its end and re-offers after rewinding', async () => {
    const intro: MediaSegment = {
      id: 'i',
      itemId: 'ep1',
      type: 'Intro',
      startSeconds: 10,
      endSeconds: 70,
    };
    const t = setup({ segments: { ep1: [intro] } });
    await t.startPlaying();
    t.playTo(1, 9);
    expect(t.controller.get().skipOffer).toBeUndefined();
    t.playTo(10, 12);
    expect(t.controller.get()).toMatchObject({
      activeSegment: intro,
      skipOffer: { targetSeconds: 70 },
    });
    t.backend.take();
    t.controller.skipSegment();
    expect(t.backend.take()).toEqual(['seek 70']);
    t.backend.emit({ type: 'seeked', positionSeconds: 70 });
    t.playTo(70, 75);
    expect(t.controller.get().skipOffer).toBeUndefined();
    t.controller.seek(20);
    t.backend.emit({ type: 'seeked', positionSeconds: 20 });
    expect(t.controller.get().skipOffer?.segment).toBe(intro);
    t.controller.dismissSkip();
    expect(t.controller.get().skipOffer).toBeUndefined();
    t.playTo(21, 25);
    expect(t.controller.get().skipOffer).toBeUndefined();
  });
});

describe('PlayerController – next up', () => {
  it('shows the card at the outro, counts down and starts the next episode', async () => {
    const t = setup({ segments: { ep1: [outro(1300, 1400)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1290);
    t.backend.emit({ type: 'seeked', positionSeconds: 1290 });
    expect(t.controller.get().nextUp).toMatchObject({ visible: false });
    t.playTo(1290, 1300);
    expect(t.controller.get().nextUp).toMatchObject({
      episode: { id: 'ep2' },
      visible: true,
      countdownSeconds: 10,
    });
    // The outro skip button is hidden behind the card.
    expect(t.controller.get().skipOffer).toBeUndefined();
    t.playTo(1301, 1305);
    expect(t.controller.get().nextUp?.countdownSeconds).toBe(5);
    t.fake.take();
    t.playTo(1306, 1310);
    await flush();
    const calls = t.fake.take();
    // Moving on from the credits counts as watched to the end (like `ended`).
    expect(reportsOf(calls)).toEqual([
      'progress ep1 ps1 pos=1290 paused=false a=1 s=-1',
      'stopped ep1 ps1 pos=1400 paused=false a=1 s=-1',
    ]);
    expect(requestsOf(calls)).toEqual(['getItem ep2', 'playbackInfo ep2 direct start=0 a=1 s=-1']);
    expect(t.controller.get().item?.id).toBe('ep2');
  });

  it('does not autoplay after dismissing the card and does not offer it again at the end', async () => {
    const t = setup({ next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.seek(1375);
    t.backend.emit({ type: 'seeked', positionSeconds: 1375 });
    expect(t.controller.get().nextUp?.visible).toBe(true);
    t.controller.dismissNextUp();
    expect(t.controller.get().nextUp).toMatchObject({
      visible: false,
      countdownSeconds: undefined,
    });
    t.playTo(1375, 1399);
    await flush();
    t.fake.take();
    t.backend.emit({ type: 'ended' });
    await flush();
    expect(t.fake.take()).toEqual(['stopped ep1 ps1 pos=1400 paused=false a=1 s=-1']);
    expect(t.controller.get()).toMatchObject({
      status: 'ended',
      nextUp: { visible: false, episode: { id: 'ep2' } },
    });
    // An explicit "play next" (e.g. from a menu) still works.
    t.controller.playNext();
    await flush();
    expect(t.fake.take()).toContain('getItem ep2');
  });

  it('starts the next episode at the end and asks "still watching?" after N auto starts', async () => {
    const t = setup({
      settings: { stillWatchingAfterEpisodes: 2 },
      next: { ep1: 'ep2', ep2: 'ep3', ep3: 'ep4' },
    });
    const finish = async (): Promise<void> => {
      await flush();
      t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
      t.backend.emit({ type: 'playing' });
      t.backend.emit({ type: 'ended' });
      await flush();
    };
    await t.startPlaying('ep1');
    t.backend.emit({ type: 'ended' }); // → ep2 (1 auto start)
    await finish(); // ep2 ends → ep3 (2 auto starts)
    expect(t.controller.get().item?.id).toBe('ep3');
    // In ep3 the countdown is off: the limit is reached.
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.playTo(1371, 1399);
    expect(t.controller.get().nextUp).toMatchObject({ visible: true, countdownSeconds: undefined });
    t.backend.emit({ type: 'ended' });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'ended',
      item: { id: 'ep3' },
      stillWatchingPrompt: true,
    });
    t.controller.confirmStillWatching();
    await flush();
    expect(t.controller.get()).toMatchObject({ item: { id: 'ep4' }, stillWatchingPrompt: false });
  });

  it('resets the auto-start count on user input', async () => {
    const t = setup({
      settings: { stillWatchingAfterEpisodes: 1 },
      next: { ep1: 'ep2', ep2: 'ep3' },
    });
    await t.startPlaying('ep1');
    t.backend.emit({ type: 'ended' }); // → ep2 automatically (count 1)
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    t.controller.pause();
    t.controller.play();
    t.backend.emit({ type: 'ended' });
    await flush();
    expect(t.controller.get()).toMatchObject({ item: { id: 'ep3' }, stillWatchingPrompt: false });
  });

  it('ends without next episode (movie / last episode) and can replay', async () => {
    const t = setup();
    await t.startPlaying();
    t.backend.emit({ type: 'ended' });
    await flush();
    expect(t.controller.get()).toMatchObject({
      status: 'ended',
      nextUp: undefined,
      positionSeconds: 1400,
    });
    t.fake.take();
    t.controller.play();
    await flush();
    expect(t.fake.take()).toEqual(['getItem ep1', 'playbackInfo ep1 direct start=0 a=1 s=-1']);
  });
});

describe('PlayerController – reporting', () => {
  it('reports start, periodic progress, pause/resume and stop in order', async () => {
    const t = setup({ planKind: () => 'transcodeHls' });
    await t.startPlaying();
    t.playTo(1, 10);
    t.clock.advance(10_000);
    t.playTo(11, 20);
    t.controller.pause();
    expect(last(t.backend.commands)).toBe('pause');
    t.backend.emit({ type: 'paused' });
    t.clock.advance(10_000);
    t.controller.play();
    t.backend.emit({ type: 'playing' });
    t.playTo(21, 25);
    await t.controller.stop();
    expect(reportsOf(t.fake.calls)).toEqual([
      'start ep1 ps1 pos=0 paused=false a=1 s=-1',
      'progress ep1 ps1 pos=10 paused=false a=1 s=-1',
      'progress ep1 ps1 pos=20 paused=true a=1 s=-1',
      'progress ep1 ps1 pos=20 paused=true a=1 s=-1',
      'progress ep1 ps1 pos=20 paused=false a=1 s=-1',
      'stopped ep1 ps1 pos=25 paused=false a=1 s=-1',
      'stopTranscoding ps1',
    ]);
    expect(t.fake.reports[0]).toMatchObject({ method: 'transcode', mediaSourceId: 'ep1' });
  });

  it('suspends (stopped report, stream released) and resumes at the position', async () => {
    const t = setup();
    await t.startPlaying();
    t.playTo(1, 300);
    t.controller.pause();
    t.backend.emit({ type: 'paused' });
    await flush();
    t.fake.take();
    t.backend.take();
    t.controller.suspend();
    await flush();
    expect(t.controller.get()).toMatchObject({ status: 'suspended', positionSeconds: 300 });
    expect(t.fake.take()).toEqual(['stopped ep1 ps1 pos=300 paused=true a=1 s=-1']);
    expect(t.backend.take()).toEqual(['unload']);
    // Events of the released stream are ignored; progress timer is off.
    t.backend.emit({ type: 'timeupdate', positionSeconds: 5, bufferedSeconds: 5 });
    t.clock.advance(60_000);
    expect(t.fake.take()).toEqual([]);
    t.controller.resume();
    await flush();
    expect(t.fake.take()).toEqual(['getItem ep1', 'playbackInfo ep1 direct start=300 a=1 s=-1']);
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    expect(t.controller.get()).toMatchObject({ status: 'paused', playWhenReady: false });
    t.controller.play();
    t.backend.emit({ type: 'playing' });
    await flush();
    expect(t.fake.take()).toEqual(['start ep1 ps2 pos=300 paused=false a=1 s=-1']);
    expect(t.controller.get().status).toBe('playing');
  });

  it('reports stopped when switching to another item and stops its transcode', async () => {
    const t = setup({ planKind: () => 'remuxHls' });
    await t.startPlaying('ep1');
    t.playTo(1, 50);
    await flush();
    t.fake.take();
    await t.startPlaying('ep2');
    const calls = t.fake.take();
    expect(reportsOf(calls)).toEqual([
      'stopped ep1 ps1 pos=50 paused=false a=1 s=-1',
      'stopTranscoding ps1',
      'start ep2 ps2 pos=0 paused=false a=1 s=-1',
    ]);
    expect(requestsOf(calls)).toEqual(['getItem ep2', 'playbackInfo ep2 direct start=0 a=1 s=-1']);
  });
});

describe('PlayerController – races and cleanup', () => {
  it('stop while loading: no reports, no backend load, no state changes afterwards', async () => {
    const t = setup();
    const release = t.fake.hold('getPlaybackInfo');
    const started = t.controller.start('ep1');
    await flush();
    const stopped = t.controller.stop();
    expect(t.controller.stop()).toBe(stopped);
    release();
    await started;
    await stopped;
    await flush();
    expect(t.backend.loads).toEqual([]);
    expect(t.fake.reports).toEqual([]);
    expect(t.controller.get().status).toBe('stopped');
    const count = t.snapshots.length;
    t.controller.play();
    t.controller.seek(10);
    t.controller.selectAudioTrack(2);
    t.controller.scrubStep(1);
    await t.controller.start('ep2');
    t.backend.emit({ type: 'playing' });
    expect(t.snapshots.length).toBe(count);
    expect(t.backend.destroyed).toBe(true);
    expect(t.backend.listenerCount).toBe(0);
    expect(t.clock.pending).toBe(0);
  });

  it('two starts in a row: only the second item plays', async () => {
    const t = setup();
    const release = t.fake.hold('getPlaybackInfo');
    const first = t.controller.start('ep1');
    await flush();
    const second = t.controller.start('ep2');
    release();
    await Promise.all([first, second]);
    await flush();
    expect(t.backend.loads).toHaveLength(1);
    expect(t.backend.loads[0]?.url).toContain('/Videos/ep2/');
    expect(t.controller.get().item?.id).toBe('ep2');
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    t.backend.emit({ type: 'playing' });
    await flush();
    expect(t.fake.reports.map((r) => `${r.kind} ${r.itemId}`)).toEqual(['start ep2']);
  });

  it('stop after playing clears every timer and reports once', async () => {
    const t = setup({ segments: { ep1: [outro(1300, 1400)] }, next: { ep1: 'ep2' } });
    await t.startPlaying();
    t.controller.scrubStep(1);
    t.controller.scrubRelease();
    await t.controller.stop();
    await t.controller.stop();
    expect(t.fake.reports.map((r) => r.kind)).toEqual(['start', 'stopped']);
    expect(t.clock.pending).toBe(0);
    expect(t.backend.commands.slice(-2)).toEqual(['unload', 'destroy']);
  });

  it('ignores events before loading and commands in idle', () => {
    const t = setup();
    t.backend.emit({ type: 'playing' });
    t.controller.seek(10);
    t.controller.pause();
    t.controller.selectSubtitleTrack(3);
    t.controller.skipSegment();
    t.controller.suspend();
    t.controller.resume();
    expect(t.controller.get().status).toBe('idle');
    expect(t.backend.commands).toEqual([]);
  });

  it('shows paused when the backend refuses to play', async () => {
    const t = setup();
    await t.controller.start('ep1');
    await flush();
    t.backend.emit({ type: 'loaded', durationSeconds: 1400 });
    expect(t.controller.get().status).toBe('ready');
    t.backend.emit({ type: 'paused' });
    expect(t.controller.get()).toMatchObject({ status: 'paused', playWhenReady: false });
    t.clock.advance(60_000);
    expect(t.controller.get().stage).toBe('direct');
    t.controller.play();
    expect(last(t.backend.commands)).toBe('play');
  });

  it('handles buffering and rate', async () => {
    const t = setup();
    await t.startPlaying();
    t.backend.emit({ type: 'waiting' });
    expect(t.controller.get().status).toBe('buffering');
    t.backend.emit({ type: 'playing' });
    expect(t.controller.get().status).toBe('playing');
    t.controller.setRate(1.5);
    t.controller.setRate(-1);
    expect(t.controller.get().rate).toBe(1.5);
    expect(last(t.backend.commands)).toBe('rate 1.5');
    t.controller.togglePlay();
    expect(t.controller.get().playWhenReady).toBe(false);
  });
});
