import {
  bindElement,
  createFocusManager,
  createPointerController,
  type NavigateEvent,
} from '@cleanfin/focus';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUiSoundController } from './controller';
import {
  createUiSoundEngine,
  UI_SOUND_SPECS,
  UI_SOUND_VOLUME_GAIN,
  type AudioContextLike,
  type UiSound,
  type UiSoundEngine,
} from './engine';

// ---- a fake AudioContext that records what is built and scheduled ----------

interface Automation {
  method: string;
  value: number;
  time: number;
}

function fakeParam(initial = 0) {
  const events: Automation[] = [];
  const record = (method: string) => (value: number, time: number) => {
    events.push({ method, value, time });
  };
  return {
    value: initial,
    events,
    setValueAtTime: record('set'),
    linearRampToValueAtTime: record('linear'),
    exponentialRampToValueAtTime: record('exponential'),
  };
}

type FakeParam = ReturnType<typeof fakeParam>;

interface FakeNode {
  kind: string;
  connections: FakeNode[];
  disconnected: boolean;
  connect(n: FakeNode): void;
  disconnect(): void;
  [key: string]: unknown;
}

function fakeContext(state = 'running') {
  const nodes: FakeNode[] = [];
  const node = (kind: string, extra: Record<string, unknown> = {}): FakeNode => {
    const n: FakeNode = {
      kind,
      connections: [],
      disconnected: false,
      connect(target) {
        n.connections.push(target);
      },
      disconnect() {
        n.disconnected = true;
      },
      ...extra,
    };
    nodes.push(n);
    return n;
  };
  const source = (kind: string, extra: Record<string, unknown>) =>
    node(kind, {
      starts: [] as number[],
      stops: [] as number[],
      onended: null,
      start(this: FakeNode, t: number) {
        (this.starts as number[]).push(t);
      },
      stop(this: FakeNode, t: number) {
        (this.stops as number[]).push(t);
      },
      ...extra,
    });
  const ctx = {
    currentTime: 1,
    sampleRate: 48000,
    state,
    destination: node('destination'),
    resume: vi.fn(() => {
      ctx.state = 'running';
      return Promise.resolve();
    }),
    suspend: vi.fn(() => {
      ctx.state = 'suspended';
      return Promise.resolve();
    }),
    createGain: () => node('gain', { gain: fakeParam(1) }),
    createBiquadFilter: () =>
      node('filter', { type: 'lowpass', frequency: fakeParam(350), Q: fakeParam(1) }),
    createOscillator: () => source('oscillator', { type: 'sine', frequency: fakeParam(440) }),
    createBufferSource: () => source('noise', { buffer: null }),
    createBuffer: (_channels: number, length: number) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
  };
  return { ctx, nodes, asContext: ctx as unknown as AudioContextLike };
}

const ofKind = (nodes: FakeNode[], kind: string) => nodes.filter((n) => n.kind === kind);

describe('sound engine', () => {
  it('creates no context while disabled', () => {
    const createContext = vi.fn(() => fakeContext().asContext);
    const engine = createUiSoundEngine({ createContext });
    engine.play('move');
    engine.resume();
    expect(createContext).not.toHaveBeenCalled();
    engine.setEnabled(true);
    engine.resume();
    expect(createContext).toHaveBeenCalledTimes(1);
  });

  it('builds each sound from its partials with click-free envelopes', () => {
    const { nodes, asContext } = fakeContext();
    const engine = createUiSoundEngine({ createContext: () => asContext, enabled: true });
    const sounds: UiSound[] = ['move', 'select', 'back', 'blocked'];
    for (const sound of sounds) {
      const before = ofKind(nodes, 'oscillator').length;
      engine.play(sound);
      const oscillators = ofKind(nodes, 'oscillator').slice(before);
      const spec = UI_SOUND_SPECS[sound];
      expect(oscillators).toHaveLength(spec.partials.length);
      oscillators.forEach((osc, i) => {
        const tone = spec.partials[i];
        expect(osc.type).toBe(tone?.wave);
        expect((osc.starts as number[])[0]).toBeGreaterThan(1); // scheduled just ahead
        expect((osc.stops as number[])[0]).toBeLessThan(1.2); // short
        const freq = (osc.frequency as FakeParam).events;
        expect(freq[0]).toMatchObject({ method: 'set', value: tone?.from });
      });
    }
    // Every voice gain starts at 0, ramps up linearly and decays exponentially.
    const voiceGains = ofKind(nodes, 'gain')
      .slice(1)
      .map((g) => (g.gain as FakeParam).events.map((e) => e.method));
    expect(voiceGains.length).toBeGreaterThan(4);
    for (const methods of voiceGains) {
      expect(methods).toEqual(['set', 'linear', 'exponential', 'set']);
    }
    expect(ofKind(nodes, 'noise').length).toBe(3); // move, select, blocked
  });

  it('applies the volume steps on the master gain and scales repeats', () => {
    const { nodes, asContext } = fakeContext();
    const engine = createUiSoundEngine({
      createContext: () => asContext,
      enabled: true,
      volume: 'low',
    });
    engine.play('move', 0.5);
    const [master, voice] = ofKind(nodes, 'gain');
    expect((master?.gain as FakeParam).value).toBe(UI_SOUND_VOLUME_GAIN.low);
    const peak = (voice?.gain as FakeParam).events.find((e) => e.method === 'linear')?.value;
    expect(peak).toBeCloseTo((UI_SOUND_SPECS.move.partials[0]?.peak ?? 0) * 0.5);
    engine.setVolume('high');
    expect((master?.gain as FakeParam).value).toBe(UI_SOUND_VOLUME_GAIN.high);
  });

  it('drops the same sound twice within a few ms (a preview and its key press)', () => {
    let now = 0;
    const { nodes, asContext } = fakeContext();
    const engine = createUiSoundEngine({
      createContext: () => asContext,
      enabled: true,
      now: () => now,
    });
    engine.play('select');
    engine.play('select');
    expect(ofKind(nodes, 'oscillator')).toHaveLength(2);
    now = 100;
    engine.play('select');
    expect(ofKind(nodes, 'oscillator')).toHaveLength(4);
  });

  it('frees finished voices', () => {
    const { nodes, asContext } = fakeContext();
    const engine = createUiSoundEngine({ createContext: () => asContext, enabled: true });
    engine.play('back');
    const osc = ofKind(nodes, 'oscillator')[0];
    (osc?.onended as () => void)();
    expect(osc?.disconnected).toBe(true);
  });

  it('resumes a suspended context on key press and suspends again when idle or disabled', async () => {
    vi.useFakeTimers();
    const { ctx, asContext } = fakeContext('suspended');
    const engine = createUiSoundEngine({
      createContext: () => asContext,
      enabled: true,
      idleSuspendMs: 1000,
    });
    engine.resume();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    engine.resume();
    await vi.advanceTimersByTimeAsync(0);
    engine.setEnabled(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.suspend).toHaveBeenCalledTimes(2);
    expect(ctx.state).toBe('suspended');
    vi.useRealTimers();
  });

  it('a suspend while a resume is still pending follows once the resume settled', async () => {
    const { ctx, asContext } = fakeContext('suspended');
    let finish = (): void => undefined;
    ctx.resume = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            ctx.state = 'running';
            resolve();
          };
        }),
    );
    const engine = createUiSoundEngine({ createContext: () => asContext, enabled: true });
    engine.resume();
    expect(ctx.state).toBe('suspended'); // the promise has not settled
    engine.suspend();
    expect(ctx.suspend).not.toHaveBeenCalled();
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('suspended');
    expect(ctx.resume).toHaveBeenCalledTimes(1);
  });

  it('muted: nothing is scheduled, voices stop, the context is suspended and stays so', async () => {
    vi.useFakeTimers();
    const { ctx, nodes, asContext } = fakeContext('running');
    const engine = createUiSoundEngine({
      createContext: () => asContext,
      enabled: true,
      idleSuspendMs: 1000,
      now: () => 0,
    });
    engine.play('select');
    const started = ofKind(nodes, 'oscillator');
    expect(started.length).toBeGreaterThan(0);
    engine.setMuted(true);
    expect(engine.muted).toBe(true);
    for (const osc of started) {
      expect(osc.stops).toContain(0);
      expect(osc.disconnected).toBe(true);
    }
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    engine.resume();
    engine.play('move');
    expect(ofKind(nodes, 'oscillator')).toHaveLength(started.length);
    expect(ctx.resume).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ctx.state).toBe('suspended');
    engine.setMuted(false);
    engine.resume();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('stays silent without WebAudio or when it throws', () => {
    const missing = vi.fn(() => null);
    const a = createUiSoundEngine({ createContext: missing, enabled: true });
    expect(() => {
      a.resume();
      a.play('move');
      a.play('select');
    }).not.toThrow();
    expect(missing).toHaveBeenCalledTimes(1); // not retried on every sound

    const throwing = createUiSoundEngine({
      createContext: () => {
        throw new Error('NotSupportedError');
      },
      enabled: true,
    });
    expect(() => {
      throwing.play('move');
    }).not.toThrow();

    const { ctx, asContext } = fakeContext();
    ctx.createOscillator = () => {
      throw new Error('broken');
    };
    const broken = createUiSoundEngine({ createContext: () => asContext, enabled: true });
    expect(() => {
      broken.play('blocked');
    }).not.toThrow();
  });

  it('uses webkitAudioContext when AudioContext is missing', () => {
    const { asContext } = fakeContext();
    const Ctor = vi.fn(function WebkitAudioContext() {
      return asContext;
    });
    const w = window as unknown as Record<string, unknown>;
    const saved = { a: w.AudioContext, b: w.webkitAudioContext };
    w.AudioContext = undefined;
    w.webkitAudioContext = Ctor;
    try {
      createUiSoundEngine({ enabled: true }).play('move');
      expect(Ctor).toHaveBeenCalledTimes(1);
    } finally {
      w.AudioContext = saved.a;
      w.webkitAudioContext = saved.b;
    }
  });
});

// ---- controller rules ------------------------------------------------------

function fakeEngine(): UiSoundEngine & { plays: [UiSound, number][]; resumes: number } {
  const plays: [UiSound, number][] = [];
  const engine = {
    plays,
    resumes: 0,
    play: (sound: UiSound, gain = 1) => {
      plays.push([sound, gain]);
    },
    resume: () => {
      engine.resumes += 1;
    },
    suspend: () => undefined,
    setMuted: () => undefined,
    muted: false,
    setEnabled: () => undefined,
    setVolume: () => undefined,
    enabled: true,
    volume: 'medium' as const,
    dispose: () => undefined,
  };
  return engine;
}

const ev = (type: NavigateEvent['type'], extra: Partial<NavigateEvent> = {}): NavigateEvent => ({
  type,
  inputMode: 'keys',
  repeat: false,
  ...extra,
});

describe('sound controller', () => {
  it('plays the four sounds for key input only', () => {
    const engine = fakeEngine();
    const c = createUiSoundController(engine, { now: () => 0 });
    c.handle(ev('move'));
    c.handle(ev('select'));
    c.handle(ev('back'));
    c.handle(ev('select', { inputMode: 'pointer' }));
    c.handle(ev('back', { inputMode: 'pointer' }));
    expect(engine.plays.map(([s]) => s)).toEqual(['move', 'select', 'back']);
  });

  it('throttles held keys, plays repeats quieter and thuds only once at an edge', () => {
    let now = 0;
    const engine = fakeEngine();
    const c = createUiSoundController(engine, { now: () => now });
    c.handle(ev('move'));
    for (let i = 0; i < 10; i++) {
      now += 25; // faster than any key repeat
      c.handle(ev('move', { repeat: true }));
    }
    expect(engine.plays).toEqual([
      ['move', 1],
      ['move', 0.6],
      ['move', 0.6],
      ['move', 0.6],
      ['move', 0.6],
      ['move', 0.6],
    ]);
    engine.plays.length = 0;
    // The accelerating repeat of the focus input (down to 50 ms; ~61–67 ms in
    // a browser) ticks on every repeat: an even rhythm.
    for (const step of [80, 67, 61, 67, 50, 50, 67]) {
      now += step;
      c.handle(ev('move', { repeat: true }));
    }
    expect(engine.plays).toHaveLength(7);
    engine.plays.length = 0;
    for (let i = 0; i < 5; i++) {
      now += 100;
      c.handle(ev('blocked', { repeat: true }));
    }
    expect(engine.plays).toEqual([['blocked', 0.6]]);
    now += 100;
    c.handle(ev('blocked')); // a fresh press at the edge thuds again
    expect(engine.plays).toEqual([
      ['blocked', 0.6],
      ['blocked', 1],
    ]);
  });

  it('is silent while muted (player); a key pressed there stays silent', () => {
    let player = true;
    const engine = fakeEngine();
    const c = createUiSoundController(engine, { isMuted: () => player, now: () => 0 });
    c.keyDown();
    expect(engine.resumes).toBe(0); // the context is not woken in the player
    c.handle(ev('move'));
    c.handle(ev('select'));
    player = false; // Back left the player during this press
    c.handle(ev('back'));
    expect(engine.plays).toEqual([]);
    c.keyDown();
    expect(engine.resumes).toBe(1);
    player = true; // OK on "Play" opened the player within this press: silence wins
    c.handle(ev('select'));
    expect(engine.plays).toEqual([]);
  });

  it('attaches to keydown in the capture phase', () => {
    const engine = fakeEngine();
    const c = createUiSoundController(engine);
    const detach = c.attach(window);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(engine.resumes).toBe(1);
    detach();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(engine.resumes).toBe(1);
  });
});

describe('pointer input', () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    document.body.innerHTML = '';
  });

  it('hovering and clicking never make a sound', () => {
    const engine = fakeEngine();
    const controller = createUiSoundController(engine, { now: () => 0 });
    const fm = createFocusManager({
      schedule: () => undefined,
      onNavigate: (e) => {
        controller.handle(e);
      },
    });
    const rowEl = document.createElement('div');
    document.body.appendChild(rowEl);
    const list = fm.createContainer(null, { orientation: 'horizontal' });
    bindElement(list, rowEl);
    const items = [0, 1, 2].map(() => {
      const e = document.createElement('div');
      rowEl.appendChild(e);
      bindElement(fm.createLeaf(list, { onSelect: () => undefined, onBack: () => true }), e);
      return e;
    });
    fm.flush();
    const pointer = createPointerController(fm);
    dispose = () => {
      pointer.dispose();
    };
    for (const [i, item] of items.entries()) {
      item.dispatchEvent(new MouseEvent('mousemove', { clientX: i * 50, bubbles: true }));
      item.dispatchEvent(new MouseEvent('click', { clientX: i * 50, bubbles: true }));
    }
    expect(engine.plays).toEqual([]);
    fm.setInputMode('keys');
    fm.move('left'); // the last item has focus
    expect(engine.plays).toEqual([['move', 1]]);
  });
});
