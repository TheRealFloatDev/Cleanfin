import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createElementBackend,
  ELEMENT_MAX_LIFETIME_MS,
  ELEMENT_PENDING_MS,
  WAV_DATA_URI_PREFIX,
  wavDataUri,
  type AudioElementLike,
} from './element';
import { createUiSoundEngine, type AudioContextLike, type UiSoundEngineOptions } from './engine';
import { UI_SOUND_VOLUME_GAIN, UI_SOUNDS } from './specs';
import { decodeWav } from './synth';

// ---- a fake `new Audio(src)` ----------------------------------------------------

interface FakeAudio extends AudioElementLike {
  paused: boolean;
  plays: number;
  /** Volume at each `play()`. */
  volumes: number[];
  listeners: Record<string, (() => void)[]>;
  /** Media calls in order: `play`, `pause`, `removeSrc`, `load`. */
  ops: string[];
  error: { code: number } | null;
  /** The source it was created with. */
  readonly initialSrc: string;
  fire(type: string): void;
}

function fakeAudio(behaviour: { reject?: string } = {}) {
  const created: FakeAudio[] = [];
  /** Elements holding a source (not released). */
  const live = () => created.filter((el) => el.src !== '');
  /** The most live elements seen at any `new Audio()` (including the new one). */
  let maxLive = 0;
  /** Every element before a new one was created had been released. */
  let releasedBeforeNext = true;
  const create = (src: string): FakeAudio => {
    if (live().length > 0) releasedBeforeNext = false;
    const el: FakeAudio = {
      src,
      initialSrc: src,
      volume: 1,
      paused: true,
      error: null,
      plays: 0,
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
        el.paused = true;
      },
      load() {
        el.ops.push('load');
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
    };
    created.push(el);
    maxLive = Math.max(maxLive, live().length);
    return el;
  };
  return {
    created,
    create,
    live,
    get maxLive() {
      return maxLive;
    },
    get releasedBeforeNext() {
      return releasedBeforeNext;
    },
  };
}

/** The element at `index` (fails the test if there is none). */
function nth(list: readonly FakeAudio[], index: number): FakeAudio {
  const el = list[index];
  if (!el) throw new Error(`no element ${String(index)}`);
  return el;
}

/** Released as the lab's baseline did: paused, source removed, then `load()`. */
const released = (el: FakeAudio): boolean =>
  el.src === '' && el.paused && el.ops.slice(-2).join(',') === 'removeSrc,load';

/** The WAV bytes behind a `data:audio/wav;base64,…` source. */
function wavBytes(src: string): Uint8Array {
  expect(src.startsWith(WAV_DATA_URI_PREFIX)).toBe(true);
  return Uint8Array.from(atob(src.slice(WAV_DATA_URI_PREFIX.length)), (c) => c.charCodeAt(0));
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
  let time = 1000;
  const clock = {
    advance(ms: number) {
      time += ms;
    },
  };
  const engine = createUiSoundEngine({
    createAudio: audio.create,
    createContext: () => null,
    now: () => time,
    ...options,
  });
  return { engine, audio, clock };
}

// No Blob URLs anywhere: on webOS 6 they play silently.
const createObjectURL = vi.fn(() => 'blob:never');
beforeEach(() => {
  createObjectURL.mockClear();
  URL.createObjectURL = createObjectURL;
});

afterEach(() => {
  vi.useRealTimers();
  expect(createObjectURL).not.toHaveBeenCalled();
});

describe('audio-element backend: one fresh element per sound', () => {
  it('creates nothing before the first sound (enabled, woken, unmuted)', () => {
    const { engine, audio } = setup({ backend: 'element' });
    engine.play('move'); // disabled
    engine.setEnabled(true);
    engine.resume();
    engine.setMuted(true);
    engine.setMuted(false);
    engine.setVolume('high');
    expect(audio.created).toHaveLength(0);
    expect(engine.diagnostics().element).toMatchObject({ live: false, plays: 0, last: null });
  });

  it('a sound is new Audio(dataUri).play() at the volume step', () => {
    const { engine, audio } = setup({ backend: 'element', volume: 'medium' });
    engine.setEnabled(true);
    engine.play('move', 0.6);
    expect(audio.created).toHaveLength(1);
    const el = audio.created[0];
    expect(el?.initialSrc.startsWith('data:audio/wav;base64,')).toBe(true);
    expect(el?.plays).toBe(1);
    expect(el?.volumes[0]).toBeCloseTo(UI_SOUND_VOLUME_GAIN.medium * 0.6);
    expect(engine.diagnostics().element).toMatchObject({
      live: true,
      plays: 1,
      last: { name: 'move', state: 'started' },
    });
    el?.fire('playing');
    expect(engine.diagnostics().element.last).toEqual({ name: 'move', state: 'playing' });
  });

  it('every sound is a decodable 48 kHz stereo WAV in a data: URI (cached)', () => {
    const { engine, audio, clock } = setup({ backend: 'element' });
    engine.setEnabled(true);
    for (const sound of [...UI_SOUNDS, ...UI_SOUNDS]) {
      clock.advance(500);
      engine.play(sound);
      audio.created[audio.created.length - 1]?.fire('ended');
    }
    expect(audio.created).toHaveLength(8);
    for (const el of audio.created) {
      const bytes = wavBytes(el.initialSrc);
      expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
      expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe('WAVE');
      const wav = decodeWav(bytes);
      expect(wav).toMatchObject({ sampleRate: 48000, channels: 2 });
      expect(wav.samples.length).toBeGreaterThan(0);
      const peak = wav.samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThanOrEqual(1);
    }
    // The same sound twice: the same cached URI.
    expect(audio.created[0]?.initialSrc).toBe(audio.created[4]?.initialSrc);
    expect(new Set(audio.created.map((el) => el.initialSrc)).size).toBe(4);
  });

  it('a burst of 50 rapid sounds: never more than one live element, the previous one released first', () => {
    const { engine, audio, clock } = setup({ backend: 'element' });
    engine.setEnabled(true);
    for (let i = 0; i < 50; i++) {
      clock.advance(45);
      engine.play(i % 3 === 0 ? 'select' : 'move');
      // The browser reports it started playing (so the next one is not dropped).
      audio.created[audio.created.length - 1]?.fire('playing');
    }
    expect(audio.created.length).toBeGreaterThan(40);
    expect(audio.maxLive).toBe(1);
    expect(audio.releasedBeforeNext).toBe(true);
    expect(audio.live()).toHaveLength(1);
    for (const el of audio.created.slice(0, -1)) expect(released(el)).toBe(true);
  });

  it('a burst while nothing reports back: sounds are dropped, elements do not pile up', () => {
    const { engine, audio, clock } = setup({ backend: 'element' });
    engine.setEnabled(true);
    for (let i = 0; i < 50; i++) {
      clock.advance(41); // just past the engine's 40 ms de-duplication
      engine.play('move');
    }
    // 50 × 41 ms ≈ 2 s: one new element per 400 ms at most.
    expect(audio.created.length).toBeLessThanOrEqual(Math.ceil(2050 / ELEMENT_PENDING_MS) + 1);
    expect(audio.maxLive).toBe(1);
    const d = engine.diagnostics().element;
    expect(d.plays + d.dropped).toBe(50);
    expect(d.dropped).toBeGreaterThan(40);
  });

  it('drops while the current one is pending, < 400 ms; plays again after', () => {
    const { engine, audio, clock } = setup({ backend: 'element' });
    engine.setEnabled(true);
    engine.play('move');
    clock.advance(150);
    engine.play('move');
    clock.advance(150);
    engine.play('select');
    expect(audio.created).toHaveLength(1);
    expect(engine.diagnostics().element.dropped).toBe(2);
    clock.advance(ELEMENT_PENDING_MS);
    engine.play('back');
    expect(audio.created).toHaveLength(2);
    expect(released(nth(audio.created, 0))).toBe(true);
    // Once it reports `playing`, the next sound replaces it at once.
    audio.created[1]?.fire('playing');
    clock.advance(50);
    engine.play('move');
    expect(audio.created).toHaveLength(3);
    expect(audio.maxLive).toBe(1);
  });

  it('released at once on ended; nothing is held while idle', () => {
    const { engine, audio } = setup({ backend: 'element' });
    engine.setEnabled(true);
    engine.play('select');
    const el = nth(audio.created, 0);
    el.fire('playing');
    el.fire('ended');
    expect(released(el)).toBe(true);
    expect(engine.diagnostics().element).toMatchObject({
      live: false,
      last: { name: 'select', state: 'ended' },
    });
    // Late events of a released element change nothing.
    el.error = { code: 4 };
    el.fire('error');
    expect(engine.diagnostics().element.lastError).toBeNull();
  });

  it('released on a media error, which is reported', () => {
    const { engine, audio, clock } = setup({ backend: 'element' });
    engine.setEnabled(true);
    engine.play('move');
    const el = nth(audio.created, 0);
    el.error = { code: 3 };
    el.fire('error');
    expect(released(el)).toBe(true);
    expect(engine.diagnostics().element).toMatchObject({
      live: false,
      lastError: 'MediaError 3 (DECODE)',
      last: { name: 'move', state: 'error' },
    });
    clock.advance(50); // an error is not pending: the next sound plays
    engine.play('move');
    expect(audio.created).toHaveLength(2);
  });

  it('released when play() is rejected; the rejection is reported, never thrown', async () => {
    const { engine, audio } = setup({ backend: 'element', reject: 'NotAllowedError' });
    engine.setEnabled(true);
    expect(() => {
      engine.play('back');
    }).not.toThrow();
    await flush();
    expect(released(nth(audio.created, 0))).toBe(true);
    expect(engine.diagnostics().element).toMatchObject({
      live: false,
      lastError: 'NotAllowedError',
      last: { state: 'error' },
    });
  });

  it('released at the latest 2.5 s after it started, whatever it reported', async () => {
    vi.useFakeTimers();
    const { engine, audio } = setup({ backend: 'element' });
    engine.setEnabled(true);
    engine.play('move');
    const el = nth(audio.created, 0);
    el.fire('playing'); // but never `ended`
    await vi.advanceTimersByTimeAsync(ELEMENT_MAX_LIFETIME_MS - 1);
    expect(el.src).not.toBe('');
    await vi.advanceTimersByTimeAsync(2);
    expect(released(el)).toBe(true);
    expect(engine.diagnostics().element.live).toBe(false);
  });

  it.each([
    [
      'player',
      (e: ReturnType<typeof setup>['engine']) => {
        e.setMuted(true, 'player');
      },
    ],
    [
      'hidden',
      (e: ReturnType<typeof setup>['engine']) => {
        e.setMuted(true, 'hidden');
      },
    ],
    [
      'off',
      (e: ReturnType<typeof setup>['engine']) => {
        e.setEnabled(false);
      },
    ],
  ] as const)('%s: the element is released completely and nothing plays', (_name, silence) => {
    const { engine, audio, clock } = setup({ backend: 'element', platformId: 'webos' });
    engine.setEnabled(true);
    engine.play('select');
    const el = nth(audio.created, 0);
    el.fire('playing');
    silence(engine);
    expect(released(el)).toBe(true);
    expect(audio.live()).toHaveLength(0);
    clock.advance(1000);
    engine.resume();
    engine.play('move');
    expect(audio.created).toHaveLength(1);
    expect(engine.diagnostics().element.live).toBe(false);
  });

  it('after the player: the next key creates one fresh element', () => {
    const { engine, audio, clock } = setup({ platformId: 'webos' });
    engine.setEnabled(true);
    engine.play('select');
    engine.setMuted(true, 'player');
    engine.setMuted(false);
    expect(audio.created).toHaveLength(1); // nothing reloaded on leaving the player
    clock.advance(1000);
    engine.play('move');
    expect(audio.created).toHaveLength(2);
    expect(audio.live()).toHaveLength(1);
  });

  it('the test tone takes the same path, also while the sounds are off', () => {
    const { engine, audio, clock } = setup({ backend: 'element' });
    engine.testTone('element');
    expect(audio.created).toHaveLength(1);
    const tone = nth(audio.created, 0);
    expect(tone.plays).toBe(1);
    expect(tone.volumes).toEqual([1]);
    const samples = decodeWav(wavBytes(tone.initialSrc)).samples;
    expect(samples.length).toBe(48000);
    const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(20 * Math.log10(peak)).toBeCloseTo(-10, 0);
    expect(engine.diagnostics().element.last).toEqual({ name: 'testTone', state: 'started' });
    tone.fire('playing');
    // A sound replaces it (one element at a time) …
    engine.setEnabled(true);
    clock.advance(100);
    engine.play('move');
    expect(released(tone)).toBe(true);
    expect(audio.maxLive).toBe(1);
    // … and the tone replaces a sound.
    audio.created[1]?.fire('playing');
    engine.testTone('element');
    expect(released(nth(audio.created, 1))).toBe(true);
    expect(audio.created).toHaveLength(3);
    audio.created[2]?.fire('ended');
    expect(audio.live()).toHaveLength(0);
  });

  it('the backend on its own: data URIs only, URL.createObjectURL never called', () => {
    const audio = fakeAudio();
    const backend = createElementBackend({ createAudio: audio.create });
    expect(backend.wake(true)).toBe(true);
    expect(audio.created).toHaveLength(0);
    backend.play('move', 1);
    expect(audio.created.every((el) => el.initialSrc.startsWith(WAV_DATA_URI_PREFIX))).toBe(true);
    backend.sleep();
    expect(audio.live()).toHaveLength(0);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('wavDataUri encodes large WAVs in chunks without loss', () => {
    const bytes = new Uint8Array(100_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7) & 0xff;
    const uri = wavDataUri(bytes);
    expect(uri.startsWith('data:audio/wav;base64,')).toBe(true);
    expect(wavBytes(uri)).toEqual(bytes);
  });

  it('stays silent when audio elements cannot be created', () => {
    const engine = createUiSoundEngine({
      backend: 'element',
      createAudio: () => {
        throw new Error('no Audio');
      },
    });
    expect(() => {
      engine.setEnabled(true);
      engine.play('move');
      engine.testTone('element');
    }).not.toThrow();
    expect(engine.diagnostics().element.broken).toBe(true);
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
      expect(audio.created).toHaveLength(1);
    }
  });

  it('platform set later: switches from WebAudio to the element backend', async () => {
    const { ctx, started, asContext } = fakeContext();
    const { engine, audio } = setup({ createContext: () => asContext });
    engine.setEnabled(true);
    expect(engine.diagnostics().active).toBe('webaudio');
    engine.setPlatform('webos');
    expect(engine.diagnostics().active).toBe('element');
    await flush(); // the suspend follows the pending resume
    expect(ctx.suspend).toHaveBeenCalled();
    expect(started.filter((s) => s.loop).every((s) => s.stops.includes(0))).toBe(true);
    expect(audio.created).toHaveLength(0); // nothing before a sound
  });

  it('in a browser keeps WebAudio when its clock really runs', async () => {
    vi.useFakeTimers();
    const { started, asContext } = fakeContext({ advancing: true });
    const { engine, audio, clock } = setup({ createContext: () => asContext });
    engine.setEnabled(true);
    await vi.advanceTimersByTimeAsync(0);
    engine.resume(); // a key press
    await vi.advanceTimersByTimeAsync(400);
    clock.advance(100);
    engine.play('move');
    expect(engine.diagnostics().active).toBe('webaudio');
    expect(engine.diagnostics().fallback).toBe(false);
    expect(started.some((s) => !s.loop)).toBe(true);
    expect(audio.created).toHaveLength(0);
  });

  it('in a browser falls back to the element backend when currentTime stands still', async () => {
    vi.useFakeTimers();
    const { ctx, started, asContext } = fakeContext({ advancing: false });
    const { engine, audio, clock } = setup({ createContext: () => asContext });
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
    clock.advance(1000);
    engine.play('move');
    expect(audio.created).toHaveLength(1);
    expect(audio.created[0]?.plays).toBe(1);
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
    engine.play('move');
    expect(audio.created).toHaveLength(1);
  });

  it('a fixed choice is kept even where auto would pick the other', async () => {
    vi.useFakeTimers();
    const { asContext } = fakeContext({ advancing: false });
    const { engine, audio, clock } = setup({
      backend: 'webaudio',
      platformId: 'webos',
      createContext: () => asContext,
    });
    engine.setEnabled(true);
    engine.resume();
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.diagnostics().active).toBe('webaudio');
    engine.play('move');
    expect(audio.created).toHaveLength(0);
    engine.setBackend('element');
    expect(engine.diagnostics()).toMatchObject({ choice: 'element', active: 'element' });
    clock.advance(1000);
    engine.play('move');
    expect(audio.created).toHaveLength(1);
  });
});

describe('test tones', () => {
  it('the WebAudio tone plays even while the sounds are off, then the context is suspended', async () => {
    vi.useFakeTimers();
    const { ctx, started, asContext } = fakeContext();
    const { engine } = setup({ createContext: () => asContext });
    engine.testTone('webaudio');
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(started.filter((s) => !s.loop)).toHaveLength(1);
    expect(started.some((s) => s.loop)).toBe(false); // no keep-alive while off
    await vi.advanceTimersByTimeAsync(1400);
    expect(ctx.state).toBe('suspended');
    expect(engine.diagnostics().webaudioToneWithElement).toBe(false);
  });

  it('reports whether an audio element was alive during the WebAudio tone', () => {
    const { asContext } = fakeContext();
    const { engine } = setup({
      platformId: 'webos',
      backend: 'element',
      createContext: () => asContext,
    });
    engine.setEnabled(true);
    engine.play('move');
    engine.testTone('webaudio');
    expect(engine.diagnostics().webaudioToneWithElement).toBe(true);
  });
});

describe('diagnostics', () => {
  it('reports the context state, sample rate and whether its clock moves', async () => {
    vi.useFakeTimers();
    const { asContext } = fakeContext({ advancing: true });
    const { engine } = setup({
      backend: 'webaudio',
      createContext: () => asContext,
      now: () => Date.now(),
    });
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
      element: { live: false, plays: 0 },
      silence: null,
    });
  });

  it('says why the sounds are silent', () => {
    const { engine } = setup({ platformId: 'webos' });
    expect(engine.diagnostics().silence).toBe('disabled');
    engine.setEnabled(true);
    expect(engine.diagnostics().silence).toBeNull();
    engine.setMuted(true, 'hidden');
    expect(engine.diagnostics().silence).toBe('hidden');
    engine.setMuted(true);
    expect(engine.diagnostics().silence).toBe('muted');
    engine.setMuted(false);
    expect(engine.diagnostics().silence).toBeNull();
  });
});
