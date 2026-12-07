import type { KeyValueStorage } from '@cleanfin/core';
import type { NavigateEvent } from '@cleanfin/focus';
import {
  createUiSoundEngine,
  type AudioContextLike,
  type UiSound,
  type UiSoundBackendChoice,
  type UiSoundEngine,
  type UiSoundVolume,
} from '@cleanfin/ui';
import { createEffect, createRoot, createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettingsStore } from '../settings';
import { bindUiSounds, isPlayerScreen, playUiTestTone, previewUiSoundVolume } from './ui-sounds';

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
  const engine: UiSoundEngine & { log: string[]; muted: boolean } = {
    log,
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
      log.push(next ? 'mute' : 'unmute');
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
    setPlatform: (id: string) => log.push(`platform:${id}`),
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

function setup() {
  const engine = fakeEngine();
  const settings = createSettingsStore(memoryStorage());
  const [player, setPlayer] = createSignal(false);
  const [hidden, setHidden] = createSignal(false);
  const target = new EventTarget();
  const controller = createRoot((d) => {
    dispose = d;
    return bindUiSounds({
      engine,
      settings,
      isPlayerActive: player,
      isHidden: hidden,
      platformId: 'webos',
      keyTarget: target,
    });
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
    expect(initial).toEqual(['platform:webos', 'unmute']);
    expect(engine.enabled).toBe(true);
    expect(engine.volume).toBe('medium');
    expect(engine.backend).toBe('auto');
    settings.update({ advanced: { uiSoundBackend: 'element' } });
    expect(engine.backend).toBe('element');
    controller.handle(move);
    expect(engine.log).toEqual(['play:move']);
    settings.set('uiSoundVolume', 'low');
    expect(engine.volume).toBe('low');
    settings.set('uiSounds', false);
    expect(engine.enabled).toBe(false);
  });

  it('are silent while the player is the active screen and release the audio output', () => {
    const { engine, setPlayer, controller, target } = setup();
    setPlayer(true);
    expect(engine.log).toEqual(['mute']);
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    controller.handle({ ...move, type: 'back' });
    expect(engine.log).toEqual(['mute']); // no resume, no sound
    setPlayer(false);
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    expect(engine.log).toEqual(['mute', 'unmute', 'resume', 'play:move']);
  });

  it('release the audio output while the app is hidden', () => {
    const { engine, setHidden } = setup();
    setHidden(true);
    expect(engine.log).toEqual(['mute']);
    setHidden(false);
    expect(engine.log).toEqual(['mute', 'unmute']);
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

  it('webOS, element path: every sound element gives its source back before the player runs', () => {
    const elements: { src: string; ops: string[] }[] = [];
    const createAudio = () => {
      const attrs: { src: string; ops: string[] } = { src: '', ops: [] };
      elements.push(attrs);
      return {
        get src() {
          return attrs.src;
        },
        set src(v: string) {
          attrs.src = v;
        },
        volume: 1,
        loop: false,
        paused: true,
        currentTime: 0,
        preload: '',
        play() {
          this.paused = false;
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
          // no events in this test
        },
      };
    };
    const engine = createUiSoundEngine({
      createAudio,
      createBlobUrl: () => 'blob:x',
      enabled: true,
      platformId: 'webos',
    });
    const settings = createSettingsStore(memoryStorage());
    settings.update({ advanced: { uiSoundBackend: 'element' } }); // the fallback path
    const [player, setPlayer] = createSignal(false);
    const target = new EventTarget();
    const seenByPlayer: string[][] = [];
    const controller = createRoot((d) => {
      dispose = d;
      const c = bindUiSounds({ engine, settings, isPlayerActive: player, keyTarget: target });
      // Stands in for the player screen: what it would find when it mounts.
      createEffect(() => {
        if (player()) seenByPlayer.push(elements.map((e) => e.src));
      });
      return c;
    });
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    expect(elements.filter((e) => e.src !== '').length).toBe(2); // keep-alive + move
    setPlayer(true);
    expect(seenByPlayer).toEqual([elements.map(() => '')]);
    expect(
      elements.every((e) => e.ops.includes('removeSrc') && e.ops[e.ops.length - 1] === 'load'),
    ).toBe(true);
    expect(engine.diagnostics().element.attached).toBe(0);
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
