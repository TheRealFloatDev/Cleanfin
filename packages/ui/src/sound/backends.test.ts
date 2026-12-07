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
  fire(type: string): void;
}

function fakeAudio(behaviour: { reject?: string } = {}) {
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
      plays: 0,
      pauses: 0,
      volumes: [],
      listeners: {},
      play() {
        el.plays += 1;
        el.volumes.push(el.volume);
        if (behaviour.reject) {
          return Promise.reject(Object.assign(new Error('refused'), { name: behaviour.reject }));
        }
        el.paused = false;
        return Promise.resolve();
      },
      pause() {
        el.pauses += 1;
        el.paused = true;
      },
      load: () => undefined,
      addEventListener(type, listener) {
        (el.listeners[type] ??= []).push(listener);
      },
      fire(type) {
        for (const listener of el.listeners[type] ?? []) listener();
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

function setup(options: UiSoundEngineOptions & { reject?: string } = {}) {
  const audio = fakeAudio({ reject: options.reject });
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
    const { engine, audio, urls } = setup({ backend: 'element' });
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
    for (const el of pool) el.fire('canplaythrough');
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
    const first = audio.created[0];
    first?.fire('error');
    expect(audio.created.every((el) => el.src.startsWith('data:audio/wav;base64,'))).toBe(true);
    expect(engine.diagnostics().element.urlKind).toBe('data');
    // The data URI decodes to the same WAV.
    const base64 = (first?.src ?? '').split(',')[1] ?? '';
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

describe('backend choice (auto)', () => {
  it('on webOS and Tizen starts with the element backend: no AudioContext', () => {
    for (const platformId of ['webos', 'tizen']) {
      const createContext = vi.fn(() => fakeContext().asContext);
      const { engine, audio } = setup({ platformId, createContext });
      engine.setEnabled(true);
      engine.resume();
      engine.play('move');
      expect(createContext).not.toHaveBeenCalled();
      expect(engine.diagnostics().active).toBe('element');
      expect(audio.created.some((el) => el.plays > 0)).toBe(true);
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
    // Only the tone's element exists (no pool, no keep-alive).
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
    expect(tone?.paused).toBe(true);
  });

  it('a test tone through the inactive path leaves the active one awake', async () => {
    vi.useFakeTimers();
    const { ctx, asContext } = fakeContext();
    const { engine, keepAlive } = setup({ platformId: 'webos', createContext: () => asContext });
    engine.setEnabled(true);
    engine.testTone('webaudio');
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
    });
  });
});
