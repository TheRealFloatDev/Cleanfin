import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElementBackend, type AudioElementLike } from './element';
import { createUiSoundEngine, type AudioContextLike, type UiSoundEngineOptions } from './engine';
import { UI_SOUND_VOLUME_GAIN } from './specs';
import { decodeWav } from './synth';

// ---- a fake <audio> element --------------------------------------------------

interface FakeAudio extends AudioElementLike {
  paused: boolean;
  plays: number;
  pauses: number;
  /** Volume at each `play()`. */
  volumes: number[];
  listeners: Record<string, (() => void)[]>;
  /** Media calls in order: `play`, `pause`, `load:<src>`, `removeSrc`. */
  ops: string[];
  error: { code: number } | null;
  readyState: number;
  fire(type: string): void;
  /** `manual` loading: the source can play through now (`canplaythrough`). */
  becomeReady(): void;
}

/**
 * `ready: 'manual'`: a loaded source stays at readyState 0 until the test
 * calls `becomeReady()` (a slow TV pipeline); default: ready on `load()`.
 */
function fakeAudio(behaviour: { reject?: string; ready?: 'manual' } = {}) {
  const created: FakeAudio[] = [];
  const create = (): FakeAudio => {
    const el: FakeAudio = {
      src: '',
      volume: 1,
      loop: false,
      preload: '',
      currentTime: 0.07,
      paused: true,
      error: null,
      readyState: 0,
      plays: 0,
      pauses: 0,
      volumes: [],
      listeners: {},
      ops: [],
      play() {
        el.ops.push('play');
        el.plays += 1;
        el.volumes.push(el.volume);
        if (behaviour.reject) {
          return Promise.reject(Object.assign(new Error('refused'), { name: behaviour.reject }));
        }
        el.paused = false;
        return Promise.resolve();
      },
      pause() {
        el.ops.push('pause');
        el.pauses += 1;
        el.paused = true;
      },
      load() {
        el.ops.push(`load:${el.src.slice(0, 5)}`);
        el.paused = true;
        el.readyState = el.src && behaviour.ready !== 'manual' ? 4 : 0;
      },
      removeAttribute(name) {
        if (name === 'src') {
          el.ops.push('removeSrc');
          el.src = '';
        }
      },
      addEventListener(type, listener) {
        (el.listeners[type] ??= []).push(listener);
      },
      fire(type) {
        for (const listener of el.listeners[type] ?? []) listener();
      },
      becomeReady() {
        el.readyState = 4;
        el.fire('canplaythrough');
      },
    };
    created.push(el);
    return el;
  };
  return { created, create };
}

/** Blob URLs as `blob:n`, with the bytes kept for inspection. */
function fakeBlobUrls() {
  const blobs = new Map<string, Uint8Array>();
  return {
    blobs,
    create: (bytes: Uint8Array) => {
      const url = `blob:${String(blobs.size)}`;
      blobs.set(url, bytes);
      return url;
    },
  };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

// ---- a minimal fake AudioContext ----------------------------------------------

function fakeContext(clock: { advancing: boolean } = { advancing: true }) {
  const started: { loop?: boolean; stops: number[] }[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  });
  const node = () => ({ connect: () => undefined, disconnect: () => undefined });
  const source = (extra: Record<string, unknown>) => {
    const s = {
      ...node(),
      ...extra,
      stops: [] as number[],
      onended: null,
      start: () => started.push(s),
      stop: (t: number) => s.stops.push(t),
    };
    return s;
  };
  let time = 0;
  const ctx = {
    get currentTime() {
      if (clock.advancing && ctx.state === 'running') time += 0.05;
      return time;
    },
    sampleRate: 48000,
    state: 'suspended',
    destination: node(),
    resume: vi.fn(() => {
      ctx.state = 'running';
      return Promise.resolve();
    }),
    suspend: vi.fn(() => {
      ctx.state = 'suspended';
      return Promise.resolve();
    }),
    createGain: () => ({ ...node(), gain: param() }),
    createBiquadFilter: () => ({ ...node(), type: 'lowpass', frequency: param(), Q: param() }),
    createOscillator: () => source({ type: 'sine', frequency: param(), kind: 'osc' }),
    createBufferSource: () => source({ buffer: null, loop: false, kind: 'buffer' }),
    createBuffer: (_c: number, length: number) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
  };
  return { ctx, started, asContext: ctx as unknown as AudioContextLike };
}

function setup(options: UiSoundEngineOptions & { reject?: string; ready?: 'manual' } = {}) {
  const audio = fakeAudio({ reject: options.reject, ready: options.ready });
  const urls = fakeBlobUrls();
  const engine = createUiSoundEngine({
    createAudio: audio.create,
    createBlobUrl: urls.create,
    createContext: () => null,
    ...options,
  });
  /** The pool elements (not the keep-alive or test tone) per URL. */
  const elementsOf = (url: string) => audio.created.filter((el) => el.src === url);
  const keepAlive = () => audio.created.find((el) => el.loop);
  return { engine, audio, urls, elementsOf, keepAlive };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('audio-element backend', () => {
  it('creates nothing while disabled', () => {
    const { engine, audio, urls } = setup({ backend: 'element' });
    engine.play('move');
    engine.resume();
    engine.setVolume('high');
    engine.setMuted(true);
    engine.setMuted(false);
    expect(audio.created).toHaveLength(0);
    expect(urls.blobs.size).toBe(0);
  });

  it('renders the four sounds once into WAVs and preloads a pool per sound', () => {
    const { engine, audio, urls } = setup({ backend: 'element', ready: 'manual' });
    engine.setEnabled(true);
    // 4 sounds + keep-alive.
    expect(urls.blobs.size).toBe(5);
    const pool = audio.created.filter((el) => !el.loop);
    expect(pool).toHaveLength(4 + 2 + 2 + 2);
    for (const el of pool) {
      expect(el.preload).toBe('auto');
      expect(el.src).toMatch(/^blob:/);
    }
    for (const bytes of urls.blobs.values()) {
      const wav = decodeWav(bytes);
      expect(wav.sampleRate).toBe(48000);
      expect(wav.channels).toBe(2);
    }
    expect(engine.diagnostics().element).toMatchObject({ created: true, loaded: 0, total: 4 });
    for (const el of pool) el.becomeReady();
    expect(engine.diagnostics().element).toMatchObject({ loaded: 4, urlKind: 'blob' });
  });

  it('plays round-robin so quick ticks overlap, at the volume step and quieter on repeat', () => {
    let now = 0;
    const { engine, audio } = setup({ backend: 'element', volume: 'medium', now: () => now });
    engine.setEnabled(true);
    const moveUrl = audio.created[0]?.src ?? '';
    const pool = audio.created.filter((el) => el.src === moveUrl);
    expect(pool).toHaveLength(4);
    for (let i = 0; i < 5; i++) {
      now += 50;
      engine.play('move', i === 0 ? 1 : 0.6);
    }
    expect(pool.map((el) => el.plays)).toEqual([2, 1, 1, 1]);
    expect(pool[0]?.volumes).toEqual([
      UI_SOUND_VOLUME_GAIN.medium,
      UI_SOUND_VOLUME_GAIN.medium * 0.6,
    ]);
    expect(pool[1]?.volumes[0]).toBeCloseTo(UI_SOUND_VOLUME_GAIN.medium * 0.6);
    for (const el of pool) expect(el.currentTime).toBe(0); // rewound before playing
    engine.setVolume('high');
    now += 50;
    engine.play('select');
    const select = audio.created.find((el) => el.src !== moveUrl && el.plays > 0 && !el.loop);
    expect(select?.volumes).toEqual([1]);
  });

  it('swallows play() rejections and reports their name', async () => {
    const { engine } = setup({ backend: 'element', reject: 'NotAllowedError' });
    engine.setEnabled(true);
    expect(() => {
      engine.play('back');
    }).not.toThrow();
    await flush();
    expect(engine.diagnostics().element.lastError).toBe('NotAllowedError');
  });

  it('keeps the audio path open with a looped near-silent WAV; stops it in the player and when disabled', async () => {
    const { engine, urls, keepAlive } = setup({ backend: 'element' });
    engine.setEnabled(true);
    await flush();
    const keep = keepAlive();
    expect(keep).toBeDefined();
    expect(keep?.volume).toBe(1);
    expect(keep?.paused).toBe(false);
    const samples = decodeWav(urls.blobs.get(keep?.src ?? '') ?? new Uint8Array()).samples;
    expect(samples.length).toBe(48000);
    expect(samples.every((v) => v !== 0 && Math.abs(v) < 0.001)).toBe(true);
    expect(engine.diagnostics().element.keepAlive).toBe(true);

    engine.setMuted(true); // the player opens
    expect(keep?.paused).toBe(true);
    expect(engine.diagnostics().element.keepAlive).toBe(false);
    engine.resume();
    expect(keep?.paused).toBe(true);
    engine.setMuted(false);
    expect(keep?.paused).toBe(false);
    engine.setEnabled(false);
    expect(keep?.paused).toBe(true);
    engine.setEnabled(true);
    expect(keep?.paused).toBe(false);
  });

  it('a key press retries a keep-alive the browser refused to start', () => {
    const { engine, keepAlive } = setup({ backend: 'element' });
    engine.setEnabled(true);
    const keep = keepAlive();
    if (!keep) throw new Error('no keep-alive');
    keep.pause(); // e.g. autoplay refused before the first gesture
    engine.resume();
    expect(keep.paused).toBe(false);
  });

  it('muted: every element pauses, nothing plays', () => {
    const { engine, audio } = setup({ backend: 'element', now: () => 0 });
    engine.setEnabled(true);
    engine.play('select');
    const playing = audio.created.filter((el) => !el.paused);
    expect(playing.length).toBeGreaterThan(1); // select + keep-alive
    engine.setMuted(true);
    expect(audio.created.every((el) => el.paused)).toBe(true);
    const plays = audio.created.reduce((n, el) => n + el.plays, 0);
    engine.play('move');
    engine.play('back');
    expect(audio.created.reduce((n, el) => n + el.plays, 0)).toBe(plays);
  });

  it('falls back to data URIs when a Blob URL cannot be loaded (file://)', () => {
    const { engine, audio } = setup({ backend: 'element' });
    engine.setEnabled(true);
    const [first, second] = audio.created;
    first?.fire('error');
    // The failing element is dropped; every other one switches to a data URI.
    expect(first?.src).toBe('');
    const rest = audio.created.slice(1);
    expect(rest.every((el) => el.src.startsWith('data:audio/wav;base64,'))).toBe(true);
    expect(engine.diagnostics().element.urlKind).toBe('data');
    // The data URI decodes to the same WAV.
    const base64 = (second?.src ?? '').split(',')[1] ?? '';
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    expect(decodeWav(bytes).sampleRate).toBe(48000);
  });

  it('uses data URIs right away without Blob URLs', () => {
    const audio = fakeAudio();
    const backend = createElementBackend({ createAudio: audio.create, createBlobUrl: () => null });
    backend.wake(false);
    expect(audio.created.every((el) => el.src.startsWith('data:'))).toBe(true);
    expect(backend.status().urlKind).toBe('data');
  });

  it('stays silent when audio elements cannot be created', () => {
    const engine = createUiSoundEngine({
      backend: 'element',
      createAudio: () => {
        throw new Error('no Audio');
      },
      createBlobUrl: () => null,
    });
    expect(() => {
      engine.setEnabled(true);
      engine.play('move');
    }).not.toThrow();
    expect(engine.diagnostics().element.broken).toBe(true);
  });
});

describe('audio-element backend: media pipelines (webOS)', () => {
  /** Released = no source, and `load()` called after the source was removed. */
  const released = (el: FakeAudio) =>
    el.src === '' &&
    el.ops.lastIndexOf('removeSrc') !== -1 &&
    el.ops[el.ops.length - 1] === 'load:';

  it('muting releases every element fully (pause, src removed, load); unmuting reloads them all', () => {
    const { engine, audio, keepAlive } = setup({ backend: 'element', now: () => 0 });
    engine.setEnabled(true);
    engine.play('select');
    engine.testTone('element');
    expect(engine.diagnostics().element.attached).toBe(10 + 1 + 1);
    engine.setMuted(true); // the player screen becomes active
    for (const el of audio.created) {
      expect(released(el)).toBe(true);
      expect(el.ops.slice(-3)).toEqual(['pause', 'removeSrc', 'load:']);
    }
    expect(engine.diagnostics().element).toMatchObject({ attached: 0, keepAlive: false });
    // Nothing gets a source back while muted.
    engine.resume();
    engine.play('move');
    expect(audio.created.every((el) => el.src === '')).toBe(true);
    // Unmuted: the same elements get their sources back at once; the keep-alive plays.
    engine.setMuted(false);
    expect(keepAlive()?.src).toMatch(/^blob:/);
    expect(keepAlive()?.paused).toBe(false);
    expect(engine.diagnostics().element.attached).toBe(10 + 1);
    expect(audio.created).toHaveLength(12); // no new elements
  });

  it('disabling releases every element too', () => {
    const { engine, audio } = setup({ backend: 'element' });
    engine.setEnabled(true);
    engine.setEnabled(false);
    expect(audio.created.length).toBeGreaterThan(0);
    for (const el of audio.created) expect(released(el)).toBe(true);
    expect(engine.diagnostics().element.attached).toBe(0);
  });

  it('on webOS the whole pool is created and loaded as soon as sounds are on, before any key', () => {
    const { engine, audio, keepAlive } = setup({ platformId: 'webos' });
    engine.setEnabled(true);
    // 4 + 2 + 2 + 2 sound elements and the keep-alive, all with their source.
    expect(audio.created).toHaveLength(11);
    expect(audio.created.every((el) => el.src.startsWith('blob:'))).toBe(true);
    expect(audio.created.every((el) => el.ops.includes('load:blob:'))).toBe(true);
    expect(keepAlive()?.paused).toBe(false);
    expect(engine.diagnostics().element).toMatchObject({ attached: 11, loaded: 4 });
  });

  it('an element plays only once it can play through; until then the tick is silent', () => {
    let now = 0;
    const { engine, audio, keepAlive } = setup({
      backend: 'element',
      ready: 'manual',
      now: () => now,
    });
    engine.setEnabled(true);
    const keep = keepAlive();
    const move = audio.created.slice(0, 4);
    engine.play('move');
    expect(move.every((el) => el.plays === 0)).toBe(true); // nothing half-loaded starts
    expect(keep?.plays).toBe(0); // the keep-alive waits for its source, too
    move[2]?.becomeReady();
    now += 100;
    engine.play('move');
    expect(move.map((el) => el.plays)).toEqual([0, 0, 1, 0]);
    keep?.becomeReady();
    expect(keep?.paused).toBe(false);
  });

  it('fail-open: weaker ready signals make an element usable, too', () => {
    let now = 0;
    const { engine, audio } = setup({ backend: 'element', ready: 'manual', now: () => now });
    engine.setEnabled(true);
    const move = audio.created.slice(0, 4);
    const tick = () => {
      now += 100;
      engine.play('move');
    };
    move[0]?.fire('loadeddata');
    tick();
    move[1]?.fire('canplay');
    tick();
    if (move[2]) move[2].readyState = 2; // HAVE_CURRENT_DATA, no event (yet)
    tick();
    expect(move.map((el) => el.plays)).toEqual([1, 1, 1, 0]);
    const clip = engine.diagnostics().element.clips.find((c) => c.name === 'move');
    expect(clip?.usableVia).toEqual(['loadeddata', 'canplay', 'readyState', null]);
  });

  it('fail-open: 1.5 s after load() without any ready signal, play() is simply tried', async () => {
    vi.useFakeTimers();
    let now = 0;
    const { engine, audio, keepAlive } = setup({
      platformId: 'webos',
      ready: 'manual',
      now: () => now,
    });
    engine.setEnabled(true);
    const move = audio.created.slice(0, 4);
    now += 100;
    engine.play('move');
    await vi.advanceTimersByTimeAsync(1499);
    expect(move.every((el) => el.plays === 0)).toBe(true);
    expect(keepAlive()?.plays).toBe(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(keepAlive()?.paused).toBe(false); // started by the timeout
    now += 100;
    engine.play('move');
    expect(move[0]?.plays).toBe(1);
    const clips = engine.diagnostics().element.clips;
    expect(clips.find((c) => c.name === 'move')?.usableVia).toEqual([
      'timeout',
      'timeout',
      'timeout',
      'timeout',
    ]);
    expect(clips.find((c) => c.name === 'keepAlive')?.usableVia).toEqual(['timeout']);
    // Released (player) and loaded again: a new 1.5 s wait, the old one counts no more.
    engine.setMuted(true);
    engine.setMuted(false);
    now += 100;
    engine.play('move');
    expect(move.reduce((n, el) => n + el.plays, 0)).toBe(1);
    await vi.advanceTimersByTimeAsync(1500);
    now += 100;
    engine.play('move');
    expect(move.reduce((n, el) => n + el.plays, 0)).toBe(2);
  });

  it('fail-open: rejected play() calls are swallowed and counted', async () => {
    vi.useFakeTimers();
    let now = 0;
    const { engine } = setup({
      backend: 'element',
      ready: 'manual',
      reject: 'NotSupportedError',
      now: () => now,
    });
    engine.setEnabled(true);
    await vi.advanceTimersByTimeAsync(1500);
    now += 100;
    expect(() => {
      engine.play('move');
    }).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    const d = engine.diagnostics().element;
    expect(d.lastError).toBe('NotSupportedError');
    expect(d.clips.find((c) => c.name === 'move')).toMatchObject({ plays: 0, rejects: 1 });
    expect(d.clips.find((c) => c.name === 'keepAlive')?.rejects).toBeGreaterThanOrEqual(1);
  });

  it('fail-open: the test tone starts 1.5 s after load() without a ready signal', async () => {
    vi.useFakeTimers();
    const { engine, audio } = setup({ platformId: 'webos', ready: 'manual' });
    engine.testTone('element');
    const tone = audio.created[0];
    await vi.advanceTimersByTimeAsync(1499);
    expect(tone?.plays).toBe(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(tone?.plays).toBe(1);
    expect(engine.diagnostics().element.clips).toContainEqual(
      expect.objectContaining({ name: 'testTone', usableVia: ['timeout'] }),
    );
  });

  it('player: every source released; leaving reloads the whole pool at once', () => {
    let now = 0;
    const { engine, audio, keepAlive } = setup({
      platformId: 'webos',
      ready: 'manual',
      now: () => now,
    });
    engine.setEnabled(true);
    for (const el of audio.created) el.becomeReady();
    engine.play('select');
    engine.setMuted(true, 'player');
    expect(audio.created.every(released)).toBe(true);
    expect(engine.diagnostics()).toMatchObject({
      silence: 'player',
      element: { attached: 0, keepAlive: false },
    });
    engine.setMuted(false);
    // At once, not on first use: all 11 load again, no new elements.
    expect(audio.created).toHaveLength(11);
    expect(audio.created.every((el) => el.src.startsWith('blob:'))).toBe(true);
    expect(engine.diagnostics()).toMatchObject({ silence: null, element: { attached: 11 } });
    // Not ready yet: silent; the keep-alive starts on its `canplaythrough`.
    now += 100;
    engine.play('move');
    expect(audio.created.slice(0, 4).every((el) => el.plays === 0)).toBe(true);
    expect(keepAlive()?.paused).toBe(true);
    for (const el of audio.created) el.becomeReady();
    expect(keepAlive()?.paused).toBe(false);
    now += 100;
    engine.play('move');
    expect(audio.created.slice(0, 4).reduce((n, el) => n + el.plays, 0)).toBe(1);
  });

  it('the test tone waits until it can play and keeps its element until ended, at most 10 s', async () => {
    vi.useFakeTimers();
    const { engine, audio } = setup({ platformId: 'webos', ready: 'manual' });
    engine.testTone('element');
    const tone = audio.created[0];
    if (!tone) throw new Error('no element');
    expect(tone.plays).toBe(0);
    await vi.advanceTimersByTimeAsync(2000); // a slow pipeline: no fixed short release
    expect(tone.src).toMatch(/^blob:/);
    tone.becomeReady();
    expect(tone.plays).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tone.src).toMatch(/^blob:/);
    tone.fire('ended');
    await vi.advanceTimersByTimeAsync(400);
    expect(tone.src).toMatch(/^blob:/);
    await vi.advanceTimersByTimeAsync(200);
    expect(released(tone)).toBe(true);
    expect(engine.diagnostics().element.clips).toContainEqual(
      expect.objectContaining({ name: 'testTone', plays: 1, ended: 1 }),
    );
    // No `ended` at all: released after 10 s.
    engine.testTone('element');
    tone.becomeReady();
    await vi.advanceTimersByTimeAsync(9900);
    expect(tone.src).toMatch(/^blob:/);
    await vi.advanceTimersByTimeAsync(200);
    expect(released(tone)).toBe(true);
  });

  it('a media error is reported, the element dropped and created again on the next wake', () => {
    let now = 0;
    const { engine, audio } = setup({
      platformId: 'webos',
      createBlobUrl: () => null, // data URIs: no Blob fallback involved
      now: () => now,
    });
    engine.setEnabled(true);
    engine.play('move');
    const move = audio.created[0];
    if (!move) throw new Error('no element');
    expect(move.plays).toBe(1);
    move.error = { code: 3 };
    move.fire('error'); // e.g. no media pipeline left
    expect(engine.diagnostics().element.lastError).toBe('MediaError 3 (DECODE)');
    expect(released(move)).toBe(true);
    expect(engine.diagnostics().element.attached).toBe(10);
    now += 100;
    engine.play('move');
    expect(audio.created[1]?.plays).toBe(1); // the next ready one
    engine.setMuted(true);
    // An error of an element without a source (our own release) is ignored.
    audio.created[1]?.fire('error');
    expect(engine.diagnostics().element.lastError).toBe('MediaError 3 (DECODE)');
    engine.setMuted(false);
    expect(audio.created).toHaveLength(12); // the dropped one, new
    expect(engine.diagnostics().element.attached).toBe(11);
  });
});

describe('backend choice (auto)', () => {
  it('on webOS and Tizen picks the element backend: no AudioContext', () => {
    for (const platformId of ['webos', 'tizen']) {
      const createContext = vi.fn(() => fakeContext().asContext);
      const { engine, audio } = setup({ platformId, createContext });
      engine.setEnabled(true);
      engine.resume();
      engine.play('move');
      expect(createContext).not.toHaveBeenCalled();
      expect(engine.diagnostics()).toMatchObject({ active: 'element', fallback: false });
      expect(audio.created.some((el) => !el.loop && el.plays > 0)).toBe(true);
    }
  });

  it('platform set later: switches from WebAudio to the element backend', async () => {
    const { ctx, started, asContext } = fakeContext();
    const { engine, keepAlive } = setup({ createContext: () => asContext });
    engine.setEnabled(true);
    expect(engine.diagnostics().active).toBe('webaudio');
    engine.setPlatform('webos');
    expect(engine.diagnostics().active).toBe('element');
    await flush(); // the suspend follows the pending resume
    expect(ctx.suspend).toHaveBeenCalled();
    expect(started.filter((s) => s.loop).every((s) => s.stops.includes(0))).toBe(true);
    expect(keepAlive()?.paused).toBe(false);
  });

  it('in a browser keeps WebAudio when its clock really runs', async () => {
    vi.useFakeTimers();
    const { started, asContext } = fakeContext({ advancing: true });
    const { engine, audio } = setup({ createContext: () => asContext });
    engine.setEnabled(true);
    await vi.advanceTimersByTimeAsync(0);
    engine.resume(); // a key press
    await vi.advanceTimersByTimeAsync(400);
    engine.play('move');
    expect(engine.diagnostics().active).toBe('webaudio');
    expect(engine.diagnostics().fallback).toBe(false);
    expect(started.some((s) => !s.loop)).toBe(true);
    expect(audio.created).toHaveLength(0);
  });

  it('in a browser falls back to the element backend when currentTime stands still', async () => {
    vi.useFakeTimers();
    const { ctx, started, asContext } = fakeContext({ advancing: false });
    const { engine, audio, keepAlive } = setup({ createContext: () => asContext });
    engine.setEnabled(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.state).toBe('running'); // "running", but its clock does not move
    engine.resume();
    engine.play('move'); // not blocked: WebAudio still gets this one
    expect(engine.diagnostics().active).toBe('webaudio');
    await vi.advanceTimersByTimeAsync(300);
    const diagnostics = engine.diagnostics();
    expect(diagnostics.active).toBe('element');
    expect(diagnostics.fallback).toBe(true);
    expect(ctx.state).toBe('suspended');
    expect(started.filter((s) => s.loop).every((s) => s.stops.includes(0))).toBe(true);
    expect(keepAlive()?.paused).toBe(false);
    vi.setSystemTime(Date.now() + 1000);
    engine.play('move');
    expect(audio.created.some((el) => !el.loop && el.plays === 1)).toBe(true);
  });

  it('in a browser falls back when the context does not reach "running"', async () => {
    vi.useFakeTimers();
    const { ctx, asContext } = fakeContext();
    ctx.resume = vi.fn(() => new Promise<void>(() => undefined));
    const { engine } = setup({ createContext: () => asContext });
    engine.setEnabled(true);
    engine.resume();
    await vi.advanceTimersByTimeAsync(300);
    expect(engine.diagnostics().active).toBe('element');
  });

  it('without WebAudio goes straight to the element backend', () => {
    const { engine, audio } = setup({ createContext: () => null });
    engine.setEnabled(true);
    expect(engine.diagnostics().active).toBe('element');
    expect(audio.created.length).toBeGreaterThan(0);
  });

  it('a fixed choice is kept even where auto would pick the other', async () => {
    vi.useFakeTimers();
    const { asContext } = fakeContext({ advancing: false });
    const { engine, audio } = setup({
      backend: 'webaudio',
      platformId: 'webos',
      createContext: () => asContext,
    });
    engine.setEnabled(true);
    engine.resume();
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.diagnostics().active).toBe('webaudio');
    expect(audio.created).toHaveLength(0);
    engine.setBackend('element');
    expect(engine.diagnostics()).toMatchObject({ choice: 'element', active: 'element' });
    expect(audio.created.length).toBeGreaterThan(0);
  });
});

describe('test tones', () => {
  it('play through the chosen path even while the sounds are off, then release it', async () => {
    vi.useFakeTimers();
    const { ctx, started, asContext } = fakeContext();
    const { engine, audio, urls } = setup({ createContext: () => asContext });
    engine.testTone('element');
    // Only the tone's element exists (no pool, no keep-alive), played once loaded.
    expect(audio.created).toHaveLength(1);
    const tone = audio.created[0];
    expect(tone?.plays).toBe(1);
    expect(tone?.volumes).toEqual([1]);
    const samples = decodeWav(urls.blobs.get(tone?.src ?? '') ?? new Uint8Array()).samples;
    expect(samples.length).toBe(48000);
    const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(20 * Math.log10(peak)).toBeCloseTo(-10, 0);

    engine.testTone('webaudio');
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(started.filter((s) => !s.loop)).toHaveLength(1);
    expect(started.some((s) => s.loop)).toBe(false); // no keep-alive while off
    await vi.advanceTimersByTimeAsync(1400);
    expect(ctx.state).toBe('suspended');
    expect(engine.diagnostics().webaudioToneWithElement).toBe(false);
    tone?.fire('ended');
    await vi.advanceTimersByTimeAsync(600);
    expect(tone?.paused).toBe(true);
    expect(tone?.src).toBe('');
  });

  it('a test tone through the inactive path leaves the active one awake', async () => {
    vi.useFakeTimers();
    const { ctx, asContext } = fakeContext();
    const { engine, keepAlive } = setup({
      platformId: 'webos',
      backend: 'element',
      createContext: () => asContext,
    });
    engine.setEnabled(true);
    engine.testTone('webaudio');
    expect(engine.diagnostics().webaudioToneWithElement).toBe(true); // the keep-alive played
    await vi.advanceTimersByTimeAsync(1400);
    expect(ctx.state).toBe('suspended');
    expect(keepAlive()?.paused).toBe(false);
  });
});

describe('diagnostics', () => {
  it('reports the context state, sample rate and whether its clock moves', async () => {
    vi.useFakeTimers();
    const { asContext } = fakeContext({ advancing: true });
    const { engine } = setup({ backend: 'webaudio', createContext: () => asContext });
    expect(engine.diagnostics().webaudio).toMatchObject({ created: false, state: null });
    engine.setEnabled(true);
    await vi.advanceTimersByTimeAsync(0);
    engine.diagnostics();
    vi.setSystemTime(Date.now() + 500);
    expect(engine.diagnostics()).toMatchObject({
      choice: 'webaudio',
      active: 'webaudio',
      webaudio: {
        created: true,
        state: 'running',
        sampleRate: 48000,
        advancing: true,
        keepAlive: true,
      },
      element: { created: false },
      silence: null,
    });
  });

  it('says why the sounds are silent and whether the keep-alive really advances', () => {
    vi.useFakeTimers();
    const { engine, keepAlive } = setup({ platformId: 'webos' });
    expect(engine.diagnostics().silence).toBe('disabled');
    engine.setEnabled(true);
    expect(engine.diagnostics().element.keepAliveAdvancing).toBeNull(); // first look
    const keep = keepAlive();
    if (!keep) throw new Error('no keep-alive');
    keep.currentTime = 0.5;
    expect(engine.diagnostics().element.keepAliveAdvancing).toBe(true);
    expect(engine.diagnostics().element.keepAliveAdvancing).toBe(true); // too soon to judge
    vi.setSystemTime(Date.now() + 500);
    expect(engine.diagnostics().element.keepAliveAdvancing).toBe(false); // stuck
    engine.setMuted(true, 'hidden');
    expect(engine.diagnostics()).toMatchObject({
      silence: 'hidden',
      element: { keepAlive: false, keepAliveAdvancing: false },
    });
    engine.setMuted(true);
    expect(engine.diagnostics().silence).toBe('muted');
    engine.setMuted(false);
    expect(engine.diagnostics().silence).toBeNull();
    const move = engine.diagnostics().element.clips.find((c) => c.name === 'move');
    expect(move).toEqual({
      name: 'move',
      readyStates: [4, 4, 4, 4],
      usableVia: ['readyState', 'readyState', 'readyState', 'readyState'],
      plays: 0,
      rejects: 0,
      playing: 0,
      ended: 0,
    });
  });
});
