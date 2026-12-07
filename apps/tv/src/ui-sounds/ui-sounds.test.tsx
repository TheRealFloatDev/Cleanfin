import type { KeyValueStorage } from '@cleanfin/core';
import type { NavigateEvent } from '@cleanfin/focus';
import {
  createAudioContextRegistry,
  createUiSoundEngine,
  type AudioContextLike,
  type UiSound,
  type UiSoundBackendChoice,
  type UiSoundEngine,
  type UiSoundVolume,
} from '@cleanfin/ui';
import { createComputed, createEffect, createRoot, createSignal } from 'solid-js';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createSettingsStore } from '../settings';
import {
  bindUiSounds,
  isPlayerScreen,
  openSoundLab,
  playUiTestTone,
  previewUiSoundVolume,
} from './ui-sounds';

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    get: (key) => data.get(key) ?? null,
    set: (key, value) => {
      data.set(key, value);
    },
    remove: (key) => {
      data.delete(key);
    },
  };
}

function fakeEngine(initiallyEnabled = false) {
  const log: string[] = [];
  let enabled = initiallyEnabled;
  let volume: UiSoundVolume = 'medium';
  let backend: UiSoundBackendChoice = 'auto';
  let platform = 'browser';
  let lab = false;
  const engine: UiSoundEngine & { log: string[]; muted: boolean } = {
    log,
    engineKind: () =>
      backend === 'auto'
        ? platform === 'webos' || platform === 'tizen'
          ? 'legacy'
          : 'webaudio'
        : backend,
    enterLab: () => {
      lab = true;
      log.push('enterLab');
    },
    leaveLab: () => {
      lab = false;
      log.push('leaveLab');
    },
    get inLab() {
      return lab;
    },
    get enabled() {
      return enabled;
    },
    get volume() {
      return volume;
    },
    play: (sound: UiSound) => {
      if (enabled) log.push(`play:${sound}`);
    },
    resume: () => log.push('resume'),
    suspend: () => log.push('suspend'),
    muted: false,
    setMuted(next: boolean) {
      engine.muted = next;
      log.push(`${next ? 'mute' : 'unmute'}:${engine.engineKind()}`);
    },
    setEnabled: (next: boolean) => {
      enabled = next;
    },
    setVolume: (next: UiSoundVolume) => {
      volume = next;
    },
    get backend() {
      return backend;
    },
    setBackend: (next: UiSoundBackendChoice) => {
      backend = next;
    },
    setPlatform: (id: string) => {
      platform = id;
      log.push(`platform:${id}`);
    },
    testTone: (path) => log.push(`test:${path}`),
    diagnostics: () => {
      throw new Error('not used');
    },
    dispose: () => undefined,
  };
  return engine;
}

interface Voice {
  stops: number[];
  disconnected: boolean;
}

/** Node factories of a fake `AudioContext`; `voices` lists started sources. */
function audioGraph() {
  const voices: Voice[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  });
  const node = () => ({ connect: () => undefined, disconnect: () => undefined });
  const source = (extra: Record<string, unknown>) => {
    const voice = {
      ...extra,
      stops: [] as number[],
      disconnected: false,
      onended: null,
      connect: () => undefined,
      disconnect: () => {
        voice.disconnected = true;
      },
      start: () => voices.push(voice),
      stop: (t: number) => voice.stops.push(t),
    };
    return voice;
  };
  return {
    voices,
    destination: node(),
    createGain: () => ({ ...node(), gain: param() }),
    createBiquadFilter: () => ({ ...node(), type: 'lowpass', frequency: param(), Q: param() }),
    createOscillator: () => source({ type: 'sine', frequency: param() }),
    createBufferSource: () => source({ buffer: null }),
    createBuffer: (_c: number, length: number) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
  };
}

const move: NavigateEvent = { type: 'move', inputMode: 'keys', repeat: false, direction: 'down' };

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

function setup(backend: UiSoundBackendChoice = 'auto') {
  const engine = fakeEngine();
  const settings = createSettingsStore(memoryStorage());
  settings.update({ advanced: { uiSoundBackend: backend } });
  const [player, setPlayer] = createSignal(false);
  const [hidden, setHidden] = createSignal(false);
  const target = new EventTarget();
  const controller = createRoot((d) => {
    dispose = d;
    const c = bindUiSounds({
      engine,
      settings,
      isPlayerActive: player,
      isHidden: hidden,
      platformId: 'webos',
      keyTarget: target,
    });
    // A computation created after the binding: runs before every effect.
    createComputed(() => {
      if (player()) engine.log.push('computed');
    });
    return c;
  });
  const initial = [...engine.log];
  engine.log.length = 0; // the platform and the initial `unmute`
  return { engine, settings, setPlayer, setHidden, controller, target, initial };
}

/** A fake context's `resume()` stays pending until `finishResumes()` (all of them settle together). */
function pendingResumes(ctx: { state: string }) {
  const pending: (() => void)[] = [];
  return {
    resume: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          pending.push(() => {
            ctx.state = 'running';
            resolve();
          });
        }),
    ),
    finishResumes: () => {
      for (const finish of pending.splice(0)) finish();
    },
  };
}

describe('app navigation sounds', () => {
  it('follow the settings live', () => {
    const { engine, settings, controller, initial } = setup();
    expect(initial).toEqual(['platform:webos', 'unmute:legacy']);
    expect(engine.enabled).toBe(true);
    expect(engine.volume).toBe('medium');
    expect(engine.backend).toBe('auto');
    settings.update({ advanced: { uiSoundBackend: 'element' } });
    expect(engine.backend).toBe('element');
    settings.update({ advanced: { uiSoundBackend: 'legacy' } });
    expect(engine.backend).toBe('legacy');
    controller.handle(move);
    expect(engine.log).toEqual(['play:move']);
    settings.set('uiSoundVolume', 'low');
    expect(engine.volume).toBe('low');
    settings.set('uiSounds', false);
    expect(engine.enabled).toBe(false);
  });

  it('are silent while the player is the active screen and release the audio output', () => {
    const { engine, setPlayer, controller, target } = setup('element');
    setPlayer(true);
    // Newer engines: muted synchronously, before any other computation.
    expect(engine.log).toEqual(['mute:element', 'computed']);
    engine.log.length = 0;
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    controller.handle({ ...move, type: 'back' });
    expect(engine.log).toEqual([]); // no resume, no sound
    setPlayer(false);
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    expect(engine.log).toEqual(['unmute:element', 'resume', 'play:move']);
  });

  it('the classic engine (auto on webOS) is muted by an effect, as at 883ff75', () => {
    const { engine, setPlayer, controller, target, initial } = setup();
    // The initial unmute came from the effect, after the settings were applied.
    expect(initial).toEqual(['platform:webos', 'unmute:legacy']);
    setPlayer(true);
    // An effect: after every computation of the update.
    expect(engine.log).toEqual(['computed', 'mute:legacy']);
    engine.log.length = 0;
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    expect(engine.log).toEqual([]);
    setPlayer(false);
    expect(engine.log).toEqual(['unmute:legacy']);
  });

  it('release the audio output while the app is hidden', () => {
    const { engine, setHidden } = setup();
    setHidden(true);
    expect(engine.log).toEqual(['mute:legacy']);
    setHidden(false);
    expect(engine.log).toEqual(['mute:legacy', 'unmute:legacy']);
  });

  it('the sound lab tears the engine down while open and brings it back on close', () => {
    const engine = fakeEngine(true);
    const created: string[] = [];
    const { lab, close } = openSoundLab(engine, {
      createAudio: () => {
        created.push('audio');
        return {
          src: '',
          volume: 1,
          loop: false,
          preload: '',
          currentTime: 0,
          paused: true,
          readyState: 0,
          play: () => Promise.resolve(),
          pause: () => undefined,
          load: () => undefined,
          removeAttribute: () => undefined,
          addEventListener: () => undefined,
        };
      },
      createBlobUrl: () => 'blob:tone',
      contexts: createAudioContextRegistry(),
    });
    expect(engine.log).toEqual(['enterLab']);
    lab.run(1);
    // Every run starts from the baseline: the engine torn down again.
    expect(engine.log).toEqual(['enterLab', 'enterLab']);
    expect(created).toEqual(['audio']);
    close();
    close();
    // Closing restores the baseline once more (lab elements removed), then the engine.
    expect(engine.log).toEqual(['enterLab', 'enterLab', 'enterLab', 'leaveLab']);
  });

  it('OK that opens the player: its blip is dropped and the context ends up suspended', async () => {
    const ctx = {
      currentTime: 5,
      sampleRate: 8000,
      state: 'suspended', // not started yet (e.g. a browser waiting for a gesture)
      resume: vi.fn(),
      suspend: vi.fn(() => {
        ctx.state = 'suspended';
        return Promise.resolve();
      }),
      ...audioGraph(),
    };
    const { resume, finishResumes } = pendingResumes(ctx);
    ctx.resume = resume;
    const engine = createUiSoundEngine({
      createContext: () => ctx as unknown as AudioContextLike,
      enabled: true,
      backend: 'webaudio',
    });
    const settings = createSettingsStore(memoryStorage());
    settings.update({ advanced: { uiSoundBackend: 'webaudio' } });
    const [player, setPlayer] = createSignal(false);
    const target = new EventTarget();
    const controller = createRoot((d) => {
      dispose = d;
      return bindUiSounds({ engine, settings, isPlayerActive: player, keyTarget: target });
    });
    // Warmed up as soon as the sounds are on, with the keep-alive.
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.voices).toHaveLength(1);
    target.dispatchEvent(new Event('keydown')); // OK on "Play": asks again (a gesture)
    const resumes = ctx.resume.mock.calls.length;
    // The blip is scheduled, then the player opens (`ctx.state` still says suspended).
    controller.handle({ type: 'select', inputMode: 'keys', repeat: false });
    expect(ctx.voices.length).toBeGreaterThan(1);
    setPlayer(true);
    // Every scheduled voice and the keep-alive stop at once, cut off from the output.
    expect(ctx.voices.every((v) => v.stops.includes(0) && v.disconnected)).toBe(true);
    // Not suspended yet: the resume is still pending; the suspend follows it.
    expect(ctx.suspend).not.toHaveBeenCalled();
    finishResumes();
    await Promise.resolve();
    await Promise.resolve();
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('suspended');
    // A key in the player: nothing wakes it.
    const voices = ctx.voices.length;
    target.dispatchEvent(new Event('keydown'));
    controller.handle({ type: 'move', inputMode: 'keys', repeat: false });
    expect(ctx.resume).toHaveBeenCalledTimes(resumes);
    expect(ctx.voices.length).toBe(voices);
  });

  it('idle never suspends; opening the player suspends and nothing wakes it there', async () => {
    vi.useFakeTimers();
    try {
      const ctx = {
        currentTime: 5,
        sampleRate: 8000,
        state: 'running',
        resume: vi.fn(() => {
          ctx.state = 'running';
          return Promise.resolve();
        }),
        suspend: vi.fn(() => {
          ctx.state = 'suspended';
          return Promise.resolve();
        }),
        ...audioGraph(),
      };
      const engine = createUiSoundEngine({
        createContext: () => ctx as unknown as AudioContextLike,
        enabled: true,
        backend: 'webaudio',
      });
      const settings = createSettingsStore(memoryStorage());
      settings.update({ advanced: { uiSoundBackend: 'webaudio' } });
      const [player, setPlayer] = createSignal(false);
      const target = new EventTarget();
      const controller = createRoot((d) => {
        dispose = d;
        return bindUiSounds({ engine, settings, isPlayerActive: player, keyTarget: target });
      });
      target.dispatchEvent(new Event('keydown'));
      controller.handle(move);
      await vi.advanceTimersByTimeAsync(60_000); // idle: stays awake
      expect(ctx.state).toBe('running');
      expect(ctx.suspend).not.toHaveBeenCalled();
      const keepAlive = ctx.voices[0];
      expect(keepAlive?.stops).toEqual([]);
      target.dispatchEvent(new Event('keydown')); // OK on "Play"
      controller.handle({ type: 'select', inputMode: 'keys', repeat: false });
      setPlayer(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(ctx.state).toBe('suspended');
      expect(keepAlive?.stops).toContain(0);
      const resumes = ctx.resume.mock.calls.length;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(ctx.resume.mock.calls.length).toBe(resumes);
      expect(ctx.state).toBe('suspended');
    } finally {
      vi.useRealTimers();
    }
  });

  /** `<audio>` fakes that can play through as soon as they load (like a preloaded pool). */
  function fakeElements() {
    const elements: { src: string; ops: string[]; plays: number }[] = [];
    const createAudio = () => {
      const attrs = { src: '', ops: [] as string[], plays: 0 };
      elements.push(attrs);
      return {
        get src() {
          return attrs.src;
        },
        set src(v: string) {
          attrs.src = v;
        },
        get readyState() {
          return attrs.src ? 4 : 0;
        },
        volume: 1,
        loop: false,
        paused: true,
        currentTime: 0,
        preload: '',
        play() {
          this.paused = false;
          attrs.plays++;
          return Promise.resolve();
        },
        pause() {
          this.paused = true;
          attrs.ops.push('pause');
        },
        load() {
          attrs.ops.push('load');
        },
        removeAttribute(name: string) {
          if (name === 'src') attrs.src = '';
          attrs.ops.push('removeSrc');
        },
        addEventListener() {
          // ready through `readyState`
        },
      };
    };
    return { elements, createAudio };
  }

  function webosSetup(backend: UiSoundBackendChoice = 'element') {
    const { elements, createAudio } = fakeElements();
    let now = 0;
    const engine = createUiSoundEngine({
      createAudio,
      createBlobUrl: () => 'blob:x',
      contexts: createAudioContextRegistry(),
      platformId: 'webos',
      now: () => (now += 100),
    });
    const settings = createSettingsStore(memoryStorage());
    settings.update({ advanced: { uiSoundBackend: backend } });
    const [player, setPlayer] = createSignal(false);
    const [hidden, setHidden] = createSignal(false);
    const target = new EventTarget();
    const seenByPlayer: string[][] = [];
    const controller = createRoot((d) => {
      dispose = d;
      const c = bindUiSounds({
        engine,
        settings,
        isPlayerActive: player,
        isHidden: hidden,
        platformId: 'webos',
        keyTarget: target,
      });
      // Stands in for the player screen: what it would find when it mounts.
      createEffect(() => {
        if (player()) seenByPlayer.push(elements.map((e) => e.src));
      });
      return c;
    });
    const attached = () => elements.filter((e) => e.src !== '').length;
    const plays = () => elements.reduce((n, e) => n + e.plays, 0);
    return {
      engine,
      elements,
      setPlayer,
      setHidden,
      target,
      controller,
      seenByPlayer,
      attached,
      plays,
    };
  }

  it('webOS, auto = classic: the 883ff75 pool, only paused in the player, never released', () => {
    vi.useFakeTimers(); // before the controller captures `Date.now`
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { engine, elements, setPlayer, target, controller, seenByPlayer, attached, plays } =
      webosSetup('auto');
    expect(engine.engineKind()).toBe('legacy');
    expect(engine.diagnostics()).toMatchObject({ active: 'legacy', audioContext: 'none' });
    // Ten preloaded elements and the keep-alive, all with their source.
    expect(elements).toHaveLength(11);
    expect(attached()).toBe(11);
    vi.setSystemTime(Date.now() + 1000);
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    expect(plays()).toBe(2); // keep-alive + the tick
    setPlayer(true);
    // The player finds them paused, sources kept (as at 883ff75).
    expect(seenByPlayer).toEqual([elements.map(() => 'blob:x')]);
    expect(elements.every((e) => e.ops.includes('pause'))).toBe(true);
    expect(elements.some((e) => e.ops.includes('removeSrc'))).toBe(false);
    setPlayer(false);
    vi.setSystemTime(Date.now() + 1000);
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    expect(plays()).toBe(4); // keep-alive again + the tick
    expect(elements).toHaveLength(11);
    expect(elements.some((e) => e.ops.includes('removeSrc'))).toBe(false);
  });

  it('webOS, Audio-Element: the element pool is loaded at once; every source is given back before the player runs', () => {
    const { engine, elements, setPlayer, target, controller, seenByPlayer, attached } =
      webosSetup();
    expect(engine.engineKind()).toBe('element');
    // Before any key: the whole pool and the keep-alive hold their source.
    expect(engine.diagnostics().active).toBe('element');
    expect(elements).toHaveLength(11);
    expect(attached()).toBe(11);
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    setPlayer(true);
    expect(seenByPlayer).toEqual([elements.map(() => '')]);
    expect(
      elements.every((e) => e.ops.includes('removeSrc') && e.ops[e.ops.length - 1] === 'load'),
    ).toBe(true);
    expect(engine.diagnostics()).toMatchObject({ silence: 'player', element: { attached: 0 } });
  });

  it('the mute never sticks: player and background in any order, then sounds and sources are back', () => {
    vi.useFakeTimers(); // before the controller captures `Date.now`
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { engine, elements, setPlayer, setHidden, target, controller, attached, plays } =
      webosSetup();
    const keyMove = () => {
      vi.setSystemTime(Date.now() + 1000); // past the controller's throttle
      target.dispatchEvent(new Event('keydown'));
      controller.handle(move);
    };
    const expectBack = () => {
      expect(engine.diagnostics().silence).toBeNull();
      expect(attached()).toBe(11);
      const before = plays();
      keyMove();
      expect(plays()).toBe(before + 1);
    };
    setPlayer(true);
    setPlayer(false);
    expectBack();
    setHidden(true);
    expect(engine.diagnostics().silence).toBe('hidden');
    expect(attached()).toBe(0);
    setHidden(false);
    expectBack();
    // Overlapping: hidden while the player is open, the player closes while hidden.
    setPlayer(true);
    setHidden(true);
    setPlayer(false);
    expect(engine.diagnostics().silence).toBe('hidden');
    expect(attached()).toBe(0);
    keyMove(); // nothing while hidden
    setHidden(false);
    expectBack();
    // And the other way round.
    setHidden(true);
    setPlayer(true);
    setHidden(false);
    expect(engine.diagnostics().silence).toBe('player');
    setPlayer(false);
    expectBack();
    expect(elements).toHaveLength(11); // the same elements throughout
  });

  it('detect the player screen from the router', () => {
    expect(isPlayerScreen({ current: () => ({ screen: 'player' }) })).toBe(true);
    expect(isPlayerScreen({ current: () => ({ screen: 'home' }) })).toBe(false);
    expect(isPlayerScreen({ current: () => undefined })).toBe(false);
  });

  it('test tones go to the engine with their path', () => {
    const engine = fakeEngine(false);
    playUiTestTone('webaudio', engine);
    playUiTestTone('element', engine);
    expect(engine.log).toEqual(['test:webaudio', 'test:element']);
  });

  it('preview a volume with a sample at that volume', () => {
    const engine = fakeEngine(true);
    previewUiSoundVolume('high', engine);
    expect(engine.volume).toBe('high');
    expect(engine.log).toEqual(['play:select']);
  });
});
