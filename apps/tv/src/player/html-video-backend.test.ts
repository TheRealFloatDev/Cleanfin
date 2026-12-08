import type { VideoBackendEvent } from '@cleanfin/core';
import { describe, expect, it, vi } from 'vitest';
import { FakeVideo } from './fake-video';
import { HLS_MAX_BUFFER_SECONDS, hlsFatalError, type HlsEngineFactory } from './hls-engine';
import {
  bufferedEnd,
  classifyMediaError,
  createHtmlVideoBackend,
  webosMediaOptionType,
  type HtmlVideoBackendOptions,
} from './html-video-backend';
import { httpErrorDetails, type ProbeResult } from './media-errors';
import { REBUFFER_OPTIONS } from '../settings';

function manualTimers(): {
  timers: NonNullable<HtmlVideoBackendOptions['timers']>;
  advance(ms: number): void;
} {
  let now = 0;
  let pending: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  return {
    timers: {
      setTimeout: (fn, ms) => {
        const id = nextId++;
        pending.push({ at: now + ms, fn, id });
        return id;
      },
      clearTimeout: (handle) => {
        pending = pending.filter((p) => p.id !== handle);
      },
      now: () => now,
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        pending.sort((a, b) => a.at - b.at);
        const next = pending[0];
        if (!next || next.at > end) break;
        pending.shift();
        now = next.at;
        next.fn();
      }
      now = end;
    },
  };
}

function setup(options: HtmlVideoBackendOptions = {}) {
  const video = new FakeVideo();
  const clock = manualTimers();
  const probed: string[] = [];
  let probeResult: ProbeResult = { kind: 'status', status: 200 };
  const backend = createHtmlVideoBackend(video.asElement(), {
    timers: clock.timers,
    probe: (url) => {
      probed.push(url);
      return Promise.resolve(probeResult);
    },
    ...options,
  });
  const events: VideoBackendEvent[] = [];
  backend.subscribe((e) => events.push(e));
  const types = (): string[] => events.map((e) => e.type);
  const setProbe = (result: ProbeResult): void => {
    probeResult = result;
  };
  return { video, backend, events, types, clock, probed, setProbe };
}

/** Metadata + first frame of a loaded file. */
function becomeReady(video: FakeVideo, duration = 100): void {
  video.duration = duration;
  video.readyState = 1;
  video.fire('loadedmetadata');
  video.readyState = 2;
  video.fire('loadeddata');
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('createHtmlVideoBackend', () => {
  it('plays a file via src and emits loaded once the first frame is there', () => {
    const { video, backend, events } = setup();
    backend.load({ url: 'http://x/a.mp4', kind: 'file', mimeType: 'video/mp4', startSeconds: 0 });
    expect(video.src).toBe('http://x/a.mp4');
    expect(video.autoplay).toBe(false);
    becomeReady(video, 120);
    video.fire('canplay');
    expect(events).toEqual([{ type: 'loaded', durationSeconds: 120 }]);
  });

  it('seeks to the start position before emitting loaded', () => {
    const { video, backend, types } = setup();
    backend.load({ url: 'http://x/a.mp4', kind: 'file', startSeconds: 42 });
    becomeReady(video);
    expect(video.calls).toContain('seek:42');
    expect(types()).toEqual([]);
    // The backend's own seek: no `seeked` for the controller, but `loaded`.
    video.fire('seeked');
    expect(types()).toEqual(['loaded']);
    expect(backend.currentTime).toBe(42);
  });

  it('does not seek when the stream already starts at the position (webOS mediaOption)', () => {
    const { video, backend, types } = setup({ platformId: 'webos' });
    backend.load({ url: 'http://x/a.mp4', kind: 'file', mimeType: 'video/mp4', startSeconds: 30 });
    // <source type="video/mp4;mediaOption=…"> instead of src.
    expect(video.src).toBe('');
    expect(video.children).toHaveLength(1);
    expect(video.children[0]?.attrs.type).toBe(webosMediaOptionType('video/mp4', 30));
    video.advance(30);
    becomeReady(video);
    expect(video.calls.filter((c) => c.startsWith('seek'))).toEqual([]);
    expect(types()).toEqual(['loaded']);
  });

  it('encodes the documented mediaOption start time in milliseconds', () => {
    const type = webosMediaOptionType('video/mp4', 12.3456);
    expect(type.startsWith('video/mp4;mediaOption=')).toBe(true);
    const json = decodeURI(type.split(';mediaOption=')[1] ?? '');
    expect(JSON.parse(json)).toEqual({
      option: { transmission: { playTime: { start: 12346 } } },
    });
  });

  it('translates playback events only after loaded', () => {
    const { video, backend, types, events } = setup();
    backend.load({ url: 'u', kind: 'file', startSeconds: 0 });
    video.fire('playing');
    video.fire('timeupdate');
    expect(types()).toEqual([]);
    becomeReady(video);
    video.fire('playing');
    video.advance(5);
    video.buffered = { length: 1, start: () => 0, end: () => 20 };
    video.fire('timeupdate');
    video.paused = false;
    video.fire('waiting');
    video.fire('pause');
    video.ended = true;
    video.fire('ended');
    expect(types()).toEqual(['loaded', 'playing', 'timeupdate', 'waiting', 'paused', 'ended']);
    expect(events[2]).toEqual({ type: 'timeupdate', positionSeconds: 5, bufferedSeconds: 20 });
  });

  it('reports seeked for controller seeks, once the last seek settled', () => {
    const { video, backend, events } = setup();
    backend.load({ url: 'u', kind: 'file', startSeconds: 0 });
    becomeReady(video);
    backend.seek(10);
    backend.seek(20);
    video.seeking = true;
    video.dispatchEvent(new Event('seeked')); // first seek superseded (still seeking)
    video.fire('seeked');
    expect(events.filter((e) => e.type === 'seeked')).toEqual([
      { type: 'seeked', positionSeconds: 20 },
    ]);
  });

  it('reports the target when seeked fires before the position moved (TV pipelines)', () => {
    const { video, backend, events } = setup();
    backend.load({ url: 'u', kind: 'file', startSeconds: 0 });
    becomeReady(video);
    video.advance(900);
    backend.seek(0);
    video.advance(900.2); // the pipeline still reports the old time
    video.fire('timeupdate'); // still seeking: not forwarded
    video.fire('seeked');
    expect(events.filter((e) => e.type === 'seeked' || e.type === 'timeupdate')).toEqual([
      { type: 'seeked', positionSeconds: 0 },
    ]);
    // A seek that moved (here to a keyframe before the target) reports where it landed.
    backend.seek(10);
    video.advance(8);
    video.fire('seeked');
    video.fire('timeupdate');
    expect(events.slice(-2)).toEqual([
      { type: 'seeked', positionSeconds: 8 },
      { type: 'timeupdate', positionSeconds: 8, bufferedSeconds: 8 },
    ]);
  });

  it('ignores stalled while enough data is buffered', () => {
    const { video, backend, types } = setup();
    backend.load({ url: 'u', kind: 'file', startSeconds: 0 });
    becomeReady(video);
    video.paused = false;
    video.readyState = 4;
    video.fire('stalled');
    video.readyState = 2;
    video.fire('stalled');
    expect(types()).toEqual(['loaded', 'waiting']);
  });

  it('classifies media errors', () => {
    expect(classifyMediaError({ code: 2 })).toBe('network');
    expect(classifyMediaError({ code: 3 })).toBe('decode');
    expect(classifyMediaError({ code: 4 })).toBe('notSupported');
    expect(classifyMediaError({ code: 1 })).toBe('unknown');
    expect(classifyMediaError(null)).toBe('unknown');

    const { video, backend, events } = setup();
    backend.load({ url: 'u', kind: 'file', startSeconds: 0 });
    becomeReady(video);
    video.error = { code: 3, message: 'Decoder error' };
    video.fire('error');
    expect(events[1]).toEqual({
      type: 'error',
      code: 'decode',
      detail: 'MediaError 3: Decoder error',
    });
  });

  it('asks the server why a file failed: HTTP errors are network errors with a status', async () => {
    const cases: [ProbeResult, Record<string, unknown>][] = [
      [
        { kind: 'status', status: 503 },
        { code: 'network', httpStatus: 503, transient: true },
      ],
      [
        { kind: 'status', status: 401 },
        { code: 'network', httpStatus: 401, fatal: true },
      ],
      [
        { kind: 'status', status: 404 },
        { code: 'network', httpStatus: 404, fatal: true },
      ],
      [
        { kind: 'unreachable', detail: 'reset' },
        { code: 'network', transient: true },
      ],
      [{ kind: 'unknown' }, { code: 'notSupported' }],
    ];
    for (const [result, expected] of cases) {
      const { video, backend, events, probed, setProbe } = setup();
      setProbe(result);
      backend.load({ url: 'http://x/a.mkv', kind: 'file', startSeconds: 0 });
      video.error = { code: 4, message: 'Format error' };
      video.fire('error');
      expect(events).toEqual([]); // examined first
      await flush();
      expect(probed).toEqual(['http://x/a.mkv']);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'error', ...expected });
    }
  });

  it('reloads once in place when the URL answers fine after "not supported" (one-off 503)', async () => {
    const { video, backend, events, types } = setup();
    backend.load({ url: 'http://x/a.mp4', kind: 'file', startSeconds: 0 });
    video.error = { code: 4, message: 'Format error' };
    video.fire('error');
    await flush();
    expect(events).toEqual([]);
    expect(video.src).toBe('http://x/a.mp4');
    video.error = null;
    becomeReady(video);
    expect(types()).toEqual(['loaded']);

    // A second "not supported" with a healthy URL: really the format.
    const again = setup();
    again.backend.load({ url: 'http://x/b.mp4', kind: 'file', startSeconds: 0 });
    for (let i = 0; i < 2; i++) {
      again.video.error = { code: 4, message: '' };
      again.video.fire('error');
      await flush();
    }
    expect(again.events).toEqual([
      { type: 'error', code: 'notSupported', detail: 'MediaError 4', fatal: true },
    ]);
  });

  it('reports a failing webOS <source> (its error never reaches the video element)', async () => {
    const { video, backend, events, setProbe } = setup({ platformId: 'webos' });
    setProbe({ kind: 'status', status: 500 });
    backend.load({ url: 'http://x/a.mp4', kind: 'file', mimeType: 'video/mp4', startSeconds: 30 });
    const source = video.children[0];
    expect(source?.tag).toBe('source');
    source?.target.dispatchEvent(new Event('error'));
    await flush();
    expect(events).toEqual([
      expect.objectContaining({ type: 'error', code: 'network', httpStatus: 500, transient: true }),
    ]);
    // Replaced: the old <source> listener is gone.
    backend.unload();
    source?.target.dispatchEvent(new Event('error'));
    await flush();
    expect(events).toHaveLength(1);
  });

  it('maps HTTP statuses and hls.js errors', () => {
    expect(httpErrorDetails(503)).toEqual({ httpStatus: 503, transient: true });
    expect(httpErrorDetails(429)).toEqual({ httpStatus: 429, transient: true });
    expect(httpErrorDetails(403)).toEqual({ httpStatus: 403, fatal: true });
    expect(httpErrorDetails(0)).toEqual({ transient: true });
    const types = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
    expect(
      hlsFatalError(
        { type: 'networkError', details: 'fragLoadError', fatal: true, response: { code: 401 } },
        types,
      ),
    ).toMatchObject({ code: 'network', httpStatus: 401, fatal: true });
    expect(
      hlsFatalError(
        { type: 'networkError', details: 'fragLoadTimeOut', fatal: true, response: { code: 0 } },
        types,
      ),
    ).toMatchObject({ code: 'network', transient: true });
    expect(
      hlsFatalError({ type: 'mediaError', details: 'bufferAddCodecError', fatal: true }, types),
    ).toMatchObject({ code: 'notSupported', fatal: true });
    expect(
      hlsFatalError({ type: 'mediaError', details: 'bufferStalledError', fatal: true }, types),
    ).toMatchObject({ code: 'decode' });
  });

  it('leaves decode recovery to hls.js (one budget), then reports', () => {
    let budget = 1;
    const recoverMediaError = vi.fn(() => budget-- > 0);
    const factory: HlsEngineFactory = {
      isSupported: () => true,
      attach: () => ({ destroy: vi.fn(), recoverMediaError }),
    };
    const { video, backend, events } = setup({ hlsFactory: factory });
    backend.load({ url: 'http://x/master.m3u8', kind: 'hls', startSeconds: 0 });
    video.error = { code: 3, message: '' };
    video.fire('error');
    expect(events).toEqual([]);
    video.fire('error');
    expect(recoverMediaError).toHaveBeenCalledTimes(2);
    expect(events).toEqual([{ type: 'error', code: 'decode', detail: 'MediaError 3' }]);
  });

  it('forwards hls.js fatal errors and fragment progress', async () => {
    let callbacks: Parameters<HlsEngineFactory['attach']>[3] | undefined;
    const factory: HlsEngineFactory = {
      isSupported: () => true,
      attach: (_video, _url, _start, cb) => {
        callbacks = cb;
        return { destroy: vi.fn() };
      },
    };
    const { backend, events, clock } = setup({ hlsFactory: factory });
    backend.load({ url: 'http://x/master.m3u8', kind: 'hls', startSeconds: 0 });
    callbacks?.onProgress?.(1000);
    callbacks?.onProgress?.(2000); // throttled
    clock.advance(500);
    callbacks?.onProgress?.(3000);
    expect(events).toEqual([
      { type: 'progress', bufferedSeconds: 0, loadedBytes: 1000 },
      { type: 'progress', bufferedSeconds: 0, loadedBytes: 3000 },
    ]);
    callbacks?.onFatal({ code: 'network', detail: 'x', httpStatus: 503, transient: true });
    await flush();
    expect(events[2]).toEqual({
      type: 'error',
      code: 'network',
      detail: 'x',
      httpStatus: 503,
      transient: true,
    });
  });

  it('throttles element progress events by time, without timers', () => {
    const { video, backend, types, clock } = setup();
    backend.load({ url: 'u', kind: 'file', startSeconds: 0 });
    video.fire('progress');
    video.fire('progress');
    expect(types()).toEqual(['progress']);
    clock.advance(600);
    video.fire('progress');
    expect(types()).toEqual(['progress', 'progress']);
  });

  it('emits no events of a replaced or unloaded source', () => {
    const { video, backend, types } = setup();
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    backend.load({ url: 'b', kind: 'file', startSeconds: 0 });
    expect(video.calls).toContain('removeAttribute:src');
    becomeReady(video);
    expect(types()).toEqual(['loaded']);
    backend.unload();
    video.fire('playing');
    video.fire('timeupdate');
    video.error = { code: 2, message: '' };
    video.fire('error');
    expect(types()).toEqual(['loaded']);
  });

  it('destroy clears the source, calls load() and removes every listener', () => {
    const { video, backend, types } = setup();
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    becomeReady(video);
    video.calls.length = 0;
    backend.destroy();
    expect(video.calls).toEqual(['pause', 'removeAttribute:src', 'load']);
    for (const [, count] of video.listenerCount) expect(count).toBe(0);
    video.fire('playing');
    expect(types()).toEqual(['loaded']);
    backend.destroy(); // idempotent
    backend.load({ url: 'c', kind: 'file', startSeconds: 0 });
    expect(video.src).toBe('');
  });

  it('reports paused when autoplay is refused (before or after loaded)', async () => {
    const refuse = (): Promise<void> =>
      Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
    const { video, backend, types } = setup();
    video.playResult = refuse;
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    backend.play();
    await flush();
    expect(types()).toEqual([]);
    becomeReady(video);
    expect(types()).toEqual(['loaded', 'paused']);
    backend.play();
    await flush();
    expect(types()).toEqual(['loaded', 'paused', 'paused']);
  });

  it('runs no timer of its own while playing (stalls are the controller’s job)', () => {
    const setTimeoutSpy = vi.fn();
    const { video, backend, types } = setup({
      timers: { setTimeout: setTimeoutSpy, clearTimeout: vi.fn(), now: () => 0 },
    });
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    becomeReady(video);
    video.fire('playing');
    video.paused = false;
    video.fire('waiting');
    video.fire('playing');
    video.fire('pause');
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(types()).toEqual(['loaded', 'playing', 'waiting', 'playing', 'paused']);
  });

  it('uses hls.js in the browser and native HLS on TVs', () => {
    const attach = vi.fn(() => ({ destroy: vi.fn() }));
    const factory: HlsEngineFactory = { isSupported: () => true, attach };
    const browser = setup({ platformId: 'browser', hlsFactory: factory });
    browser.backend.load({ url: 'http://x/master.m3u8', kind: 'hls', startSeconds: 12 });
    expect(attach).toHaveBeenCalledWith(
      browser.video,
      'http://x/master.m3u8',
      12,
      expect.anything(),
    );
    expect(browser.backend.engine()).toBe('hls.js');

    const tv = setup({ platformId: 'webos', hlsFactory: factory });
    tv.backend.load({ url: 'http://x/master.m3u8', kind: 'hls', startSeconds: 0 });
    expect(tv.video.src).toBe('http://x/master.m3u8');
    expect(tv.backend.engine()).toBe('native-hls');
    expect(attach).toHaveBeenCalledTimes(1);
  });

  it('reports notSupported asynchronously without any HLS engine', async () => {
    const { backend, types } = setup({ platformId: 'browser', hlsFactory: null });
    backend.load({ url: 'http://x/master.m3u8', kind: 'hls', startSeconds: 0 });
    expect(types()).toEqual([]);
    await flush();
    expect(types()).toEqual(['error']);
  });

  it('switches audio tracks of a direct file only and confirms the switch', async () => {
    const { video, backend, events } = setup();
    video.audioTracks = [
      { enabled: true, id: '1', language: 'ger', label: 'Deutsch' },
      { enabled: false, id: '2', language: 'en' },
    ];
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    expect(backend.getAudioTracks?.()).toEqual([
      { id: '1', language: 'ger', label: 'Deutsch', enabled: true },
      { id: '2', language: 'en', label: undefined, enabled: false },
    ]);
    expect(backend.setAudioTrack?.(1, { language: 'eng', id: '2', streamIndex: 2 })).toBe(true);
    expect(video.audioTracks.map((t) => t?.enabled)).toEqual([false, true]);
    await flush();
    expect(events).toEqual([{ type: 'audioTrackChanged', position: 1 }]);
    expect(backend.setAudioTrack?.(5)).toBe(false);
    // The hint does not match the track at that position: refuse (server-side switch).
    expect(backend.setAudioTrack?.(0, { language: 'eng', streamIndex: 2 })).toBe(false);
    expect(backend.setAudioTrack?.(0, { id: '9', streamIndex: 2 })).toBe(false);
    expect(video.audioTracks.map((t) => t?.enabled)).toEqual([false, true]);

    const hls = setup({ platformId: 'webos' });
    hls.video.audioTracks = [{ enabled: true }, { enabled: false }];
    hls.backend.load({ url: 'm.m3u8', kind: 'hls', startSeconds: 0 });
    expect(hls.backend.setAudioTrack?.(1)).toBe(false);
  });

  it('reports audioTrackFailed when the platform does not apply the switch', () => {
    const { video, backend, events, clock } = setup();
    // A platform whose tracks ignore writes to `enabled`.
    const stuck = [true, false].map((initial) => ({
      get enabled() {
        return initial;
      },
      set enabled(_value: boolean) {
        // ignored
      },
    }));
    video.audioTracks = Object.assign(stuck, {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    expect(backend.setAudioTrack?.(1)).toBe(true);
    clock.advance(2000);
    expect(events).toEqual([
      { type: 'audioTrackFailed', position: 1, detail: 'The platform did not switch the track' },
    ]);
  });
});

describe('buffer while paused', () => {
  it('bufferedEnd() reads video.buffered on demand (no timeupdate while paused)', () => {
    const { video, backend } = setup();
    expect(Number.isNaN(backend.bufferedEnd?.())).toBe(true); // nothing loaded
    backend.load({ url: 'http://x/a.mp4', kind: 'file', mimeType: 'video/mp4', startSeconds: 0 });
    becomeReady(video, 120);
    video.fire('canplay');
    video.advance(40);
    video.buffered = { length: 1, start: () => 0, end: () => 52 };
    expect(backend.bufferedEnd?.()).toBe(52);
  });

  it('hls.js buffers at least the largest buffer-after-stall target', () => {
    expect(HLS_MAX_BUFFER_SECONDS).toBeGreaterThanOrEqual(Math.max(...REBUFFER_OPTIONS));
  });
});

describe('bufferedEnd', () => {
  it('returns the end of the range containing the position', () => {
    const ranges = [
      [0, 10],
      [20, 30],
    ] as const;
    const buffered = {
      length: ranges.length,
      start: (i: number) => ranges[i]?.[0] ?? 0,
      end: (i: number) => ranges[i]?.[1] ?? 0,
    } as unknown as TimeRanges;
    expect(bufferedEnd(buffered, 5)).toBe(10);
    expect(bufferedEnd(buffered, 19.9)).toBe(30);
    expect(bufferedEnd(buffered, 15)).toBe(15);
    expect(bufferedEnd(undefined, 3)).toBe(3);
  });
});
