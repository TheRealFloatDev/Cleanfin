import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAudioContextRegistry } from './contexts';
import type { AudioElementLike } from './element';
import { createSoundLab, type SoundLabOptions, type SoundLabVariant } from './lab';
import { decodeWav } from './synth';
import type { AudioContextLike } from './webaudio';

interface FakeAudio extends AudioElementLike {
  paused: boolean;
  readyState: number;
  /** How it was made: `new Audio(src)` / `new Audio()` / `createElement`. */
  made: string;
  /** `src=<url>`, `load`, `play`, `pause`, `removeSrc` in order. */
  ops: string[];
  error: { code: number } | null;
  fire(type: string): void;
}

function fakeAudio(behaviour: { reject?: string } = {}) {
  const created: FakeAudio[] = [];
  const make = (made: string, initial: string): FakeAudio => {
    let src = initial;
    const listeners: Record<string, (() => void)[]> = {};
    const el: FakeAudio = {
      made,
      get src() {
        return src;
      },
      set src(v: string) {
        src = v;
        el.ops.push(`src=${v.slice(0, 10)}`);
      },
      volume: 0.5,
      loop: false,
      preload: '',
      currentTime: 0,
      paused: true,
      readyState: 0,
      error: null,
      ops: [],
      play() {
        el.ops.push('play');
        if (behaviour.reject) {
          return Promise.reject(Object.assign(new Error('no'), { name: behaviour.reject }));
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
          src = '';
          el.ops.push('removeSrc');
        }
      },
      addEventListener(type, listener) {
        (listeners[type] ??= []).push(listener);
      },
      fire(type) {
        for (const listener of listeners[type] ?? []) listener();
      },
    };
    created.push(el);
    return el;
  };
  return {
    created,
    createAudio: (src?: string) =>
      make(src === undefined ? 'new Audio()' : 'new Audio(src)', src ?? ''),
    createElement: () => make('createElement', ''),
  };
}

interface FakeContext extends AudioContextLike {
  state: string;
  log: string[];
  oscillators: { started: boolean; connectedTo: unknown[]; onended: (() => void) | null }[];
}

function fakeContexts(initialState = 'running') {
  const created: FakeContext[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  });
  const create = (): FakeContext => {
    const destination = { connect: () => undefined, disconnect: () => undefined };
    const ctx: FakeContext = {
      currentTime: 2,
      sampleRate: 48000,
      state: initialState,
      log: [],
      oscillators: [],
      destination,
      createGain: () => {
        const gain = {
          gain: param(),
          connect: (to: unknown) => {
            if (to === destination) ctx.log.push('gain→destination');
          },
          disconnect: () => undefined,
        };
        return gain;
      },
      createBiquadFilter: () => {
        throw new Error('not used');
      },
      createOscillator: () => {
        const osc = {
          type: 'sine' as const,
          frequency: param(),
          onended: null as (() => void) | null,
          started: false,
          connectedTo: [] as unknown[],
          connect: (to: unknown) => {
            osc.connectedTo.push(to);
          },
          disconnect: () => undefined,
          start: () => {
            osc.started = true;
            ctx.log.push('osc.start');
          },
          stop: () => undefined,
        };
        ctx.oscillators.push(osc);
        return osc;
      },
      createBufferSource: () => {
        throw new Error('not used');
      },
      createBuffer: () => {
        throw new Error('not used');
      },
      resume: () => {
        ctx.log.push('resume');
        ctx.state = 'running';
        return Promise.resolve();
      },
      suspend: () => {
        ctx.log.push('suspend');
        ctx.state = 'suspended';
        return Promise.resolve();
      },
    };
    (ctx as unknown as { close: () => Promise<void> }).close = () => {
      ctx.log.push('close');
      ctx.state = 'closed';
      return Promise.resolve();
    };
    created.push(ctx);
    return ctx;
  };
  return { created, create };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function setup(options: Partial<SoundLabOptions> & { reject?: string } = {}) {
  const audio = fakeAudio({ reject: options.reject });
  const contexts = fakeContexts();
  const blobs: Uint8Array[] = [];
  const appended: unknown[] = [];
  const removed: unknown[] = [];
  const registry = createAudioContextRegistry();
  // Like the app's engine: closes every context of the shared registry.
  const baselines = vi.fn(() => {
    registry.closeAll();
  });
  const lab = createSoundLab({
    createAudio: audio.createAudio,
    createElement: audio.createElement,
    createContext: contexts.create,
    createBlobUrl: (bytes) => {
      blobs.push(bytes);
      return `blob:${String(blobs.length - 1)}`;
    },
    revokeBlobUrl: () => undefined,
    container: () =>
      ({
        appendChild: (n: unknown) => appended.push(n),
        removeChild: (n: unknown) => removed.push(n),
      }) as never,
    contexts: registry,
    beforeBaseline: baselines,
    ...options,
  });
  return { lab, audio, contexts, blobs, appended, removed, baselines, registry };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('sound lab', () => {
  it('1 · new Audio(blobUrl).play(): nothing else, and the browser status', async () => {
    const { lab, audio, contexts, blobs } = setup();
    lab.run(1);
    expect(audio.created).toHaveLength(1);
    const el = audio.created[0];
    expect(el?.made).toBe('new Audio(src)');
    expect(el?.src).toBe('blob:0');
    expect(el?.ops).toEqual(['play']); // no explicit load()
    expect(el?.volume).toBe(1);
    expect(contexts.created).toHaveLength(0);
    expect(lab.status(1).phase).toBe('waiting');
    el?.fire('playing');
    expect(lab.status(1).phase).toBe('playing');
    el?.fire('ended');
    expect(lab.status(1)).toMatchObject({ phase: 'ended', error: null, context: null });
    // The tone: 1 s, 48 kHz stereo, peak about -10 dBFS.
    const wav = decodeWav(blobs[0] ?? new Uint8Array());
    expect(wav.sampleRate).toBe(48000);
    expect(wav.channels).toBe(2);
    expect(wav.samples.length).toBe(48000);
    const peak = wav.samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(20 * Math.log10(peak)).toBeCloseTo(-10, 0);
    await flush();
  });

  it('2 · the same tone as a data: URI', () => {
    const { lab, audio, blobs } = setup();
    lab.run(2);
    expect(audio.created[0]?.made).toBe('new Audio(src)');
    expect(audio.created[0]?.src.startsWith('data:audio/wav;base64,')).toBe(true);
    expect(audio.created[0]?.ops).toEqual(['play']);
    expect(blobs).toHaveLength(0);
  });

  it('3 · appended to the document; removed again by the next baseline', () => {
    const { lab, audio, appended, removed } = setup();
    lab.run(3);
    const el = audio.created[0];
    expect(appended).toEqual([el]);
    expect(el?.ops).toEqual(['play']);
    lab.run(1);
    expect(removed).toEqual([el]);
  });

  it('4 · createElement, src, explicit load(), play()', () => {
    const { lab, audio } = setup();
    lab.run(4);
    expect(audio.created[0]?.made).toBe('createElement');
    expect(audio.created[0]?.ops).toEqual(['src=blob:0', 'load', 'play']);
  });

  it('5 · a release cycle on the same element once it loaded, then play()', () => {
    const { lab, audio } = setup();
    lab.run(5);
    const el = audio.created[0];
    expect(el?.ops).toEqual([]); // waits until it loaded
    expect(lab.status(5).phase).toBe('preparing');
    el?.fire('loadeddata');
    expect(el?.ops).toEqual(['removeSrc', 'load', 'src=blob:0', 'play']);
    expect(audio.created).toHaveLength(1);
  });

  it('5 · goes on after the ready timeout without any signal', () => {
    vi.useFakeTimers();
    const { lab, audio } = setup({ readyTimeoutMs: 1500 });
    lab.run(5);
    vi.advanceTimersByTime(1500);
    expect(audio.created[0]?.ops).toEqual(['removeSrc', 'load', 'src=blob:0', 'play']);
  });

  it('6 · plays while a SUSPENDED AudioContext exists', async () => {
    const { lab, audio, contexts } = setup();
    lab.run(6);
    expect(contexts.created).toHaveLength(1);
    expect(contexts.created[0]?.log).toEqual(['suspend']);
    expect(audio.created).toHaveLength(0); // after the suspend settled
    await flush();
    expect(audio.created[0]?.ops).toEqual(['play']);
    expect(lab.status(6)).toMatchObject({ phase: 'waiting', context: 'suspended' });
  });

  it('7 · plays while a RUNNING AudioContext exists', async () => {
    const { lab, audio, contexts } = setup();
    lab.run(7);
    expect(contexts.created[0]?.log).toEqual(['resume']);
    await flush();
    expect(audio.created[0]?.ops).toEqual(['play']);
    expect(lab.status(7).context).toBe('running');
  });

  it('8 · WebAudio alone: an oscillator to the output, no audio element', async () => {
    const { lab, audio, contexts } = setup();
    lab.run(8);
    await flush();
    const ctx = contexts.created[0];
    expect(ctx?.log).toEqual(['resume', 'gain→destination', 'osc.start']);
    expect(audio.created).toHaveLength(0);
    expect(lab.status(8)).toMatchObject({ phase: 'playing', context: 'running' });
    ctx?.oscillators[0]?.onended?.();
    expect(lab.status(8).phase).toBe('ended');
  });

  it('9 · WebAudio while an audio element plays (the keep-alive, looped)', async () => {
    const { lab, audio, contexts } = setup();
    lab.run(9);
    const keep = audio.created[0];
    expect(keep?.loop).toBe(true);
    expect(keep?.ops).toEqual(['play']);
    expect(contexts.created).toHaveLength(0); // the tone waits for the element to play
    keep?.fire('playing');
    await flush();
    expect(contexts.created[0]?.log).toEqual(['resume', 'gain→destination', 'osc.start']);
    expect(lab.status(9)).toMatchObject({ phase: 'playing', keepAlive: 'playing' });
    expect(keep?.paused).toBe(false);
  });

  it('10 · ten further elements loaded (4/2/2/2, like the engine), then the tone', () => {
    const { lab, audio, blobs } = setup();
    lab.run(10);
    expect(audio.created).toHaveLength(10);
    expect(
      audio.created.every(
        (el) => el.made === 'new Audio()' && el.preload === 'auto' && el.ops[1] === 'load',
      ),
    ).toBe(true);
    expect(new Set(audio.created.map((el) => el.src)).size).toBe(4);
    expect(lab.status(10).loaded).toBe(0);
    for (const el of audio.created.slice(0, 9)) el.fire('loadeddata');
    expect(lab.status(10).loaded).toBe(9);
    expect(audio.created).toHaveLength(10);
    audio.created[9]?.fire('canplaythrough');
    expect(audio.created).toHaveLength(11);
    const tone = audio.created[10];
    expect(tone?.made).toBe('new Audio(src)');
    expect(tone?.ops).toEqual(['play']);
    expect(blobs).toHaveLength(5); // four sounds and the tone
    // The pool is never played.
    expect(audio.created.slice(0, 10).some((el) => el.ops.includes('play'))).toBe(false);
  });

  it('every run starts from the baseline: engine down, elements emptied, contexts closed', async () => {
    const { lab, audio, contexts, baselines, registry } = setup();
    lab.run(7);
    await flush();
    const first = audio.created[0];
    expect(baselines).toHaveBeenCalledTimes(1);
    lab.run(1);
    expect(baselines).toHaveBeenCalledTimes(2);
    expect(contexts.created[0]?.log).toContain('close');
    expect(registry.presence()).toBe('closed');
    expect(first?.ops.slice(-3)).toEqual(['pause', 'removeSrc', 'load']);
    // The finished variant keeps the context state it had.
    expect(lab.status(7).context).toBe('running');
    // Late events of an earlier run change nothing.
    first?.fire('ended');
    expect(lab.status(7).phase).toBe('waiting');
    lab.dispose();
    expect(baselines).toHaveBeenCalledTimes(3);
  });

  it('a refused play() shows the error name', async () => {
    const { lab } = setup({ reject: 'NotAllowedError' });
    lab.run(1);
    await flush();
    expect(lab.status(1)).toMatchObject({ phase: 'error', error: 'NotAllowedError' });
  });

  it('a media error shows its code; no AudioContext reads as an error', () => {
    const { lab, audio } = setup({ createContext: () => null });
    lab.run(2);
    const el = audio.created[0];
    if (el) el.error = { code: 4 };
    el?.fire('error');
    expect(lab.status(2)).toMatchObject({ phase: 'error', error: 'MediaError 4' });
    for (const variant of [6, 7, 8] as SoundLabVariant[]) {
      lab.run(variant);
      expect(lab.status(variant)).toMatchObject({ phase: 'error', error: 'NoAudioContext' });
    }
  });
});
