import { describe, expect, it, onTestFinished, vi, type Mock } from 'vitest';
import { createAudioContextRegistry } from './contexts';
import type { AudioElementLike } from './element';
import { createUiSoundEngine, type UiSoundEngineOptions } from './selector';
import type { AudioContextLike } from './webaudio';

interface FakeAudio extends AudioElementLike {
  paused: boolean;
  readyState: number;
  /** `play`, `pause`, `load`, `removeSrc` in order. */
  ops: string[];
}

function fakeAudio() {
  const created: FakeAudio[] = [];
  const create = (): FakeAudio => {
    const el: FakeAudio = {
      src: '',
      volume: 1,
      loop: false,
      preload: '',
      currentTime: 0,
      paused: true,
      readyState: 0,
      ops: [],
      play() {
        el.ops.push('play');
        el.paused = false;
        return Promise.resolve();
      },
      pause() {
        el.ops.push('pause');
        el.paused = true;
      },
      load() {
        el.ops.push('load');
        el.readyState = el.src ? 4 : 0;
      },
      removeAttribute(name) {
        if (name === 'src') {
          el.ops.push('removeSrc');
          el.src = '';
        }
      },
      addEventListener: () => undefined,
    };
    created.push(el);
    return el;
  };
  return { created, create };
}

interface FakeContext extends AudioContextLike {
  state: string;
  close: Mock<() => Promise<void>>;
  suspend: Mock<() => Promise<void>>;
  resume: Mock<() => Promise<void>>;
}

function fakeContexts() {
  const created: FakeContext[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  });
  const node = () => ({ connect: () => undefined, disconnect: () => undefined });
  const source = (extra: Record<string, unknown>) => ({
    ...node(),
    ...extra,
    onended: null,
    start: () => undefined,
    stop: () => undefined,
  });
  const create = (): FakeContext => {
    const ctx: FakeContext = {
      currentTime: 1,
      sampleRate: 48000,
      state: 'running',
      destination: node(),
      createGain: () => ({ ...node(), gain: param() }),
      createBiquadFilter: () => ({ ...node(), type: 'lowpass', frequency: param(), Q: param() }),
      createOscillator: () => source({ type: 'sine', frequency: param() }) as never,
      createBufferSource: () => source({ buffer: null }) as never,
      createBuffer: (_c: number, length: number) => {
        const data = new Float32Array(length);
        return { getChannelData: () => data };
      },
      resume: vi.fn(() => {
        ctx.state = 'running';
        return Promise.resolve();
      }),
      suspend: vi.fn(() => {
        ctx.state = 'suspended';
        return Promise.resolve();
      }),
      close: vi.fn(() => {
        ctx.state = 'closed';
        return Promise.resolve();
      }),
    };
    created.push(ctx);
    return ctx;
  };
  return { created, create };
}

function setup(options: UiSoundEngineOptions = {}) {
  const audio = fakeAudio();
  const contexts = fakeContexts();
  const createContext = vi.fn(contexts.create);
  const engine = createUiSoundEngine({
    createAudio: audio.create,
    createContext,
    contexts: createAudioContextRegistry(),
    now: (() => {
      let t = 0;
      return () => (t += 100);
    })(),
    ...options,
  });
  return { engine, audio, contexts, createContext };
}

describe('sound engine selection', () => {
  it.each(['webos', 'tizen'])(
    'auto on %s is the audio-element path: data URIs, no AudioContext ever constructed',
    (id) => {
      const createObjectURL = vi.fn(() => 'blob:never');
      const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
      URL.createObjectURL = createObjectURL;
      onTestFinished(() => {
        if (original) Object.defineProperty(URL, 'createObjectURL', original);
        else Reflect.deleteProperty(URL, 'createObjectURL');
      });
      const { engine, audio, createContext } = setup({ platformId: id });
      expect(audio.created).toHaveLength(0); // nothing before the sounds are on
      engine.setEnabled(true);
      // Four sounds with 4/2/2/2 elements, then the keep-alive.
      expect(audio.created).toHaveLength(11);
      expect(audio.created[10]?.loop).toBe(true);
      expect(audio.created.every((el) => el.src.startsWith('data:audio/wav;base64,'))).toBe(true);
      engine.resume();
      engine.play('move');
      engine.setMuted(true, 'player');
      engine.setMuted(false);
      engine.testTone('element');
      expect(createContext).not.toHaveBeenCalled();
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(engine.diagnostics()).toMatchObject({
        choice: 'auto',
        active: 'element',
        audioContext: 'none',
        element: { created: true, total: 4 },
        webaudio: { created: false },
      });
      // Muting only paused: nothing was ever released.
      expect(audio.created.some((el) => el.ops.includes('removeSrc'))).toBe(false);
    },
  );

  it('a browser keeps auto with WebAudio first', () => {
    const { engine, contexts } = setup({ platformId: 'browser' });
    expect(engine.diagnostics().active).toBe('webaudio');
    engine.setEnabled(true);
    expect(contexts.created).toHaveLength(1);
    expect(engine.diagnostics()).toMatchObject({ active: 'webaudio', choice: 'auto' });
  });

  it('a fixed choice wins on every platform', () => {
    const { engine, contexts } = setup({ platformId: 'webos', backend: 'element' });
    expect(engine.diagnostics().active).toBe('element');
    engine.setBackend('webaudio');
    expect(engine.diagnostics().active).toBe('webaudio');
    engine.setEnabled(true);
    expect(contexts.created).toHaveLength(1); // chosen explicitly: WebAudio on the TV
    const browser = setup({ platformId: 'browser', backend: 'element' });
    browser.engine.setEnabled(true);
    browser.engine.resume();
    expect(browser.audio.created).toHaveLength(11);
    expect(browser.contexts.created).toHaveLength(0);
  });

  it('ignores unknown choices (a stale `legacy`)', () => {
    const { engine } = setup({ platformId: 'webos' });
    engine.setBackend('legacy' as never);
    expect(engine.backend).toBe('auto');
  });

  it('the platform arriving after creation creates nothing before the sounds are on', () => {
    const { engine, audio, createContext } = setup();
    engine.setPlatform('webos');
    engine.setBackend('auto');
    engine.setVolume('high');
    expect(audio.created).toHaveLength(0);
    expect(createContext).not.toHaveBeenCalled();
    engine.setEnabled(true);
    expect(engine.diagnostics().active).toBe('element');
    expect(createContext).not.toHaveBeenCalled();
  });

  it('auto in a browser that turns out to be a TV: the context is closed', () => {
    const { engine, contexts } = setup();
    engine.setEnabled(true);
    expect(contexts.created).toHaveLength(1);
    engine.setPlatform('webos');
    expect(contexts.created[0]?.close).toHaveBeenCalledTimes(1);
    expect(engine.diagnostics()).toMatchObject({ active: 'element', audioContext: 'closed' });
  });
});

describe('switching backends', () => {
  it('switching away from WebAudio tears it down and CLOSES its AudioContext', () => {
    const { engine, audio, contexts } = setup({ platformId: 'webos', backend: 'webaudio' });
    engine.setEnabled(true);
    expect(contexts.created).toHaveLength(1);
    expect(audio.created).toHaveLength(0);
    expect(engine.diagnostics().audioContext).toBe('running');

    engine.setBackend('element');
    expect(contexts.created[0]?.close).toHaveBeenCalledTimes(1);
    expect(engine.diagnostics()).toMatchObject({ active: 'element', audioContext: 'closed' });
    const pool = [...audio.created];
    expect(pool).toHaveLength(11);

    // `auto` on the TV is the same path: nothing is rebuilt.
    engine.setBackend('auto');
    expect(audio.created).toHaveLength(11);
    expect(pool.some((el) => el.ops.includes('removeSrc'))).toBe(false);

    engine.setBackend('webaudio');
    // The element engine is gone: its elements give their sources back.
    expect(pool.every((el) => el.src === '' && el.paused)).toBe(true);
    expect(contexts.created).toHaveLength(2);
    engine.setBackend('auto');
    expect(contexts.created[1]?.close).toHaveBeenCalledTimes(1);
    expect(audio.created).toHaveLength(22);
  });

  it('a switch while muted brings the new engine up muted', () => {
    const { engine, audio, contexts } = setup({ platformId: 'webos', backend: 'webaudio' });
    engine.setEnabled(true);
    engine.setMuted(true, 'player');
    engine.setBackend('element');
    expect(audio.created).toHaveLength(0); // muted: the pool waits
    expect(engine.diagnostics().silence).toBe('player');
    engine.setMuted(false);
    expect(audio.created).toHaveLength(11);
    expect(contexts.created).toHaveLength(1);
  });

  it('a switch with the sounds off creates nothing', () => {
    const { engine, audio, createContext } = setup({ platformId: 'webos' });
    engine.setBackend('webaudio');
    engine.setBackend('element');
    expect(audio.created).toHaveLength(0);
    expect(createContext).not.toHaveBeenCalled();
  });
});
