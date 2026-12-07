import type { KeyValueStorage } from '@cleanfin/core';
import type { NavigateEvent } from '@cleanfin/focus';
import {
  createUiSoundEngine,
  type AudioContextLike,
  type UiSound,
  type UiSoundEngine,
  type UiSoundVolume,
} from '@cleanfin/ui';
import { createRoot, createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettingsStore } from '../settings';
import { bindUiSounds, isPlayerScreen, previewUiSoundVolume } from './ui-sounds';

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
  const target = new EventTarget();
  const controller = createRoot((d) => {
    dispose = d;
    return bindUiSounds({ engine, settings, isPlayerActive: player, keyTarget: target });
  });
  engine.log.length = 0; // the initial `unmute`
  return { engine, settings, setPlayer, controller, target };
}

describe('app navigation sounds', () => {
  it('follow the settings live', () => {
    const { engine, settings, controller } = setup();
    expect(engine.enabled).toBe(true);
    expect(engine.volume).toBe('medium');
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

  it('OK that opens the player: its blip is dropped and the context ends up suspended', async () => {
    let resolveResume: (() => void) | undefined;
    const ctx = {
      currentTime: 5,
      sampleRate: 8000,
      state: 'suspended', // idle-suspended before the key press
      resume: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveResume = () => {
              ctx.state = 'running';
              resolve();
            };
          }),
      ),
      suspend: vi.fn(() => {
        ctx.state = 'suspended';
        return Promise.resolve();
      }),
      ...audioGraph(),
    };
    const engine = createUiSoundEngine({
      createContext: () => ctx as unknown as AudioContextLike,
      enabled: true,
    });
    const settings = createSettingsStore(memoryStorage());
    const [player, setPlayer] = createSignal(false);
    const target = new EventTarget();
    const controller = createRoot((d) => {
      dispose = d;
      return bindUiSounds({ engine, settings, isPlayerActive: player, keyTarget: target });
    });
    target.dispatchEvent(new Event('keydown')); // OK on "Play": resume() pending
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    // The blip is scheduled, then the player opens (`ctx.state` still says suspended).
    controller.handle({ type: 'select', inputMode: 'keys', repeat: false });
    expect(ctx.voices.length).toBeGreaterThan(0);
    setPlayer(true);
    // Every scheduled voice is stopped at once and cut off from the output.
    expect(ctx.voices.every((v) => v.stops.includes(0) && v.disconnected)).toBe(true);
    // Not suspended yet: the resume is still pending; the suspend follows it.
    expect(ctx.suspend).not.toHaveBeenCalled();
    resolveResume?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('suspended');
    // A key in the player: nothing wakes it.
    const voices = ctx.voices.length;
    target.dispatchEvent(new Event('keydown'));
    controller.handle({ type: 'move', inputMode: 'keys', repeat: false });
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.voices.length).toBe(voices);
  });

  it('opening the player after idle: no sound, suspended, the idle timer does not wake it', async () => {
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
        idleSuspendMs: 10_000,
      });
      const settings = createSettingsStore(memoryStorage());
      const [player, setPlayer] = createSignal(false);
      const target = new EventTarget();
      const controller = createRoot((d) => {
        dispose = d;
        return bindUiSounds({ engine, settings, isPlayerActive: player, keyTarget: target });
      });
      target.dispatchEvent(new Event('keydown'));
      controller.handle(move);
      await vi.advanceTimersByTimeAsync(11_000); // idle: suspended
      expect(ctx.state).toBe('suspended');
      target.dispatchEvent(new Event('keydown')); // OK: resume
      controller.handle({ type: 'select', inputMode: 'keys', repeat: false });
      setPlayer(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(ctx.state).toBe('suspended');
      const resumes = ctx.resume.mock.calls.length;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(ctx.resume.mock.calls.length).toBe(resumes);
      expect(ctx.state).toBe('suspended');
    } finally {
      vi.useRealTimers();
    }
  });

  it('detect the player screen from the router', () => {
    expect(isPlayerScreen({ current: () => ({ screen: 'player' }) })).toBe(true);
    expect(isPlayerScreen({ current: () => ({ screen: 'home' }) })).toBe(false);
    expect(isPlayerScreen({ current: () => undefined })).toBe(false);
  });

  it('preview a volume with a sample at that volume', () => {
    const engine = fakeEngine(true);
    previewUiSoundVolume('high', engine);
    expect(engine.volume).toBe('high');
    expect(engine.log).toEqual(['play:select']);
  });
});
