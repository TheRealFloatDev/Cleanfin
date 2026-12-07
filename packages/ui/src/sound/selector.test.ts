import { describe, expect, it, vi, type Mock } from 'vitest';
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
  const engine = createUiSoundEngine({
    createAudio: audio.create,
    createContext: contexts.create,
    createBlobUrl: () => 'blob:x',
    contexts: createAudioContextRegistry(),
    now: (() => {
      let t = 0;
      return () => (t += 100);
    })(),
    ...options,
  });
  return { engine, audio, contexts };
}

describe('sound engine selection', () => {
  it.each(['webos', 'tizen'])(
    'auto on %s is the classic engine: its pool, no AudioContext',
    (id) => {
      const { engine, audio, contexts } = setup({ platformId: id });
      expect(engine.engineKind()).toBe('legacy');
      expect(audio.created).toHaveLength(0); // nothing before the sounds are on
      engine.setEnabled(true);
      // 883ff75: four sounds with 4/2/2/2 elements, then the keep-alive.
      expect(audio.created).toHaveLength(11);
      expect(audio.created.every((el) => el.preload === 'auto' && el.ops[0] === 'load')).toBe(true);
      expect(audio.created[10]?.loop).toBe(true);
      engine.resume();
      engine.play('move');
      engine.setMuted(true, 'player');
      engine.setMuted(false);
      expect(contexts.created).toHaveLength(0);
      expect(engine.diagnostics()).toMatchObject({
        choice: 'auto',
        active: 'legacy',
        audioContext: 'none',
        legacy: { element: { created: true, total: 4 } },
      });
      // Muting only paused: nothing was ever released.
      expect(audio.created.some((el) => el.ops.includes('removeSrc'))).toBe(false);
    },
  );

  it('a browser keeps the newer auto (WebAudio first)', () => {
    const { engine, contexts } = setup({ platformId: 'browser' });
    expect(engine.engineKind()).toBe('webaudio');
    engine.setEnabled(true);
    expect(contexts.created).toHaveLength(1);
    expect(engine.diagnostics()).toMatchObject({ active: 'webaudio', legacy: null });
  });

  it('a fixed choice wins on every platform', () => {
    const { engine } = setup({ platformId: 'webos', backend: 'element' });
    expect(engine.engineKind()).toBe('element');
    engine.setBackend('webaudio');
    expect(engine.engineKind()).toBe('webaudio');
    engine.setBackend('legacy');
    expect(engine.engineKind()).toBe('legacy');
    const browser = setup({ platformId: 'browser', backend: 'legacy' });
    expect(browser.engine.engineKind()).toBe('legacy');
    browser.engine.setEnabled(true);
    browser.engine.resume();
    expect(browser.audio.created).toHaveLength(11);
    expect(browser.contexts.created).toHaveLength(0);
  });

  it('the platform arriving after creation creates nothing before the sounds are on', () => {
    const { engine, audio, contexts } = setup();
    engine.setPlatform('webos');
    engine.setBackend('auto');
    engine.setVolume('high');
    expect(audio.created).toHaveLength(0);
    expect(contexts.created).toHaveLength(0);
    engine.setEnabled(true);
    expect(engine.diagnostics().active).toBe('legacy');
    expect(contexts.created).toHaveLength(0);
  });
});

describe('switching engines', () => {
  it('tears the previous engine down completely and CLOSES its AudioContext', () => {
    const { engine, audio, contexts } = setup({ platformId: 'webos' });
    engine.setEnabled(true);
    const classic = [...audio.created];
    expect(classic).toHaveLength(11);
    engine.testTone('webaudio'); // the classic engine's WebAudio test
    expect(contexts.created).toHaveLength(1);
    expect(engine.diagnostics().audioContext).toBe('running');

    engine.setBackend('element');
    expect(contexts.created[0]?.close).toHaveBeenCalledTimes(1);
    expect(engine.diagnostics().audioContext).toBe('closed');
    for (const el of classic) {
      expect(el.paused).toBe(true);
      expect(el.ops.slice(-2)).toEqual(['removeSrc', 'load']);
    }
    // The newer element engine: its own pool.
    const pool = audio.created.slice(classic.length);
    expect(pool).toHaveLength(11);
    expect(engine.diagnostics()).toMatchObject({ active: 'element', legacy: null });

    engine.setBackend('webaudio');
    expect(pool.every((el) => el.src === '')).toBe(true);
    expect(contexts.created).toHaveLength(2);
    expect(engine.diagnostics().audioContext).toBe('running');

    engine.setBackend('legacy');
    expect(contexts.created[1]?.close).toHaveBeenCalledTimes(1);
    expect(engine.diagnostics().audioContext).toBe('closed');
    expect(audio.created).toHaveLength(33);
    // Choosing the same engine again changes nothing.
    engine.setBackend('legacy');
    expect(audio.created).toHaveLength(33);
  });

  it('a switch while muted brings the new engine up muted', () => {
    const { engine, audio } = setup({ platformId: 'webos', backend: 'element' });
    engine.setEnabled(true);
    engine.setMuted(true, 'player');
    const before = audio.created.length;
    engine.setBackend('legacy');
    expect(audio.created).toHaveLength(before); // muted: the classic pool waits
    expect(engine.diagnostics().silence).toBe('player');
    engine.setMuted(false);
    expect(audio.created).toHaveLength(before + 11);
  });

  it('the sound lab: everything torn down and off while open, the engine back afterwards', () => {
    const { engine, audio, contexts } = setup({ platformId: 'webos' });
    engine.setEnabled(true);
    engine.testTone('webaudio');
    const classic = [...audio.created];
    engine.enterLab();
    expect(engine.inLab).toBe(true);
    expect(contexts.created[0]?.close).toHaveBeenCalled();
    expect(classic.every((el) => el.ops.includes('removeSrc'))).toBe(true);
    engine.play('move');
    engine.resume();
    engine.testTone('element');
    engine.setEnabled(true);
    expect(audio.created).toHaveLength(classic.length);
    expect(engine.diagnostics()).toMatchObject({ silence: 'lab', audioContext: 'closed' });
    engine.leaveLab();
    expect(engine.inLab).toBe(false);
    expect(audio.created).toHaveLength(classic.length + 11); // a fresh classic pool
    expect(engine.diagnostics()).toMatchObject({ silence: null, active: 'legacy' });
    expect(contexts.created).toHaveLength(1);
  });

  it('leaving the lab with the sounds off creates nothing', () => {
    const { engine, audio } = setup({ platformId: 'webos' });
    engine.enterLab();
    engine.leaveLab();
    expect(audio.created).toHaveLength(0);
  });
});
