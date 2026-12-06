import type { VideoBackendEvent } from '@cleanfin/core';
import { describe, expect, it, vi } from 'vitest';
import { FakeVideo } from './fake-video';
import type { HlsEngineFactory } from './hls-engine';
import {
  bufferedEnd,
  classifyMediaError,
  createHtmlVideoBackend,
  webosMediaOptionType,
  type HtmlVideoBackendOptions,
} from './html-video-backend';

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
  const backend = createHtmlVideoBackend(video.asElement(), { timers: clock.timers, ...options });
  const events: VideoBackendEvent[] = [];
  backend.subscribe((e) => events.push(e));
  const types = (): string[] => events.map((e) => e.type);
  return { video, backend, events, types, clock };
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
    video.error = { code: 4, message: 'Format error' };
    video.fire('error');
    expect(events).toEqual([
      { type: 'error', code: 'notSupported', detail: 'MediaError 4: Format error' },
    ]);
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

  it('detects stalls while playing and gives up after a long one', () => {
    const { video, backend, types, events, clock } = setup({
      stallCheckMs: 1000,
      stallErrorMs: 5000,
    });
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    becomeReady(video);
    video.fire('playing');
    video.advance(1);
    clock.advance(1000); // progress
    clock.advance(2000); // none → waiting
    expect(types()).toEqual(['loaded', 'playing', 'waiting']);
    video.advance(2);
    clock.advance(1000); // progress again → playing
    expect(types()).toEqual(['loaded', 'playing', 'waiting', 'playing']);
    clock.advance(6000);
    expect(events[events.length - 1]).toMatchObject({ type: 'error', code: 'network' });
  });

  it('runs no stall timer while paused', () => {
    const { video, backend, types, clock } = setup({ stallCheckMs: 1000 });
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    becomeReady(video);
    video.fire('playing');
    video.fire('pause');
    clock.advance(60_000);
    expect(types()).toEqual(['loaded', 'playing', 'paused']);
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

  it('switches audio tracks of a direct file only', () => {
    const { video, backend } = setup();
    video.audioTracks = [{ enabled: true }, { enabled: false }];
    backend.load({ url: 'a', kind: 'file', startSeconds: 0 });
    expect(backend.setAudioTrack?.(1)).toBe(true);
    expect(video.audioTracks.map((t) => t.enabled)).toEqual([false, true]);
    expect(backend.setAudioTrack?.(5)).toBe(false);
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
