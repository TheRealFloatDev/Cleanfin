/**
 * The app's sound engine: the engine of `engine.ts`, plus the guarantee
 * about `AudioContext`s that matters on TVs.
 *
 * „Töne abspielen über" = `auto` / `element` / `webaudio`. `auto` on webOS
 * and Tizen runs the engine fixed to its audio elements – no `AudioContext`
 * is ever created there unless WebAudio is chosen explicitly (or its test
 * tone is pressed). In a browser `auto` is the engine's `auto` (WebAudio
 * with its health check, the elements as fallback).
 *
 * Nothing is created before the sounds are enabled (or a test tone is asked
 * for). When the choice (or platform) selects another mode, the running
 * engine is disposed, every audio element it created gives its source back
 * and every `AudioContext` is CLOSED (not just suspended) – a context that
 * merely exists may already hold or mute the page's audio output on a TV.
 */
import {
  UI_SOUND_BACKEND_CHOICES,
  type ElementStatus,
  type UiSoundBackendChoice,
  type UiSoundBackendId,
  type WebAudioStatus,
} from './backend';
import {
  sharedAudioContexts,
  type AudioContextPresence,
  type AudioContextRegistry,
} from './contexts';
import type { AudioElementLike } from './element';
import {
  createUiSoundEngine as createBaseEngine,
  type UiSoundEngine as BaseEngine,
  type UiSoundSilence,
} from './engine';
import type { UiSound, UiSoundVolume } from './specs';
import { defaultAudioContextFactory, type AudioContextLike } from './webaudio';

export { UI_SOUND_BACKEND_CHOICES };
export type { UiSoundBackendChoice, UiSoundSilence };
/** Test-tone paths. */
export type UiSoundTestPath = UiSoundBackendId;

export interface UiSoundEngineOptions {
  /** Creates an `AudioContext` (tests inject a fake). Default `AudioContext` / `webkitAudioContext`. */
  createContext?: () => AudioContextLike | null;
  /** Creates an audio element. Default `new Audio()`. */
  createAudio?: () => AudioElementLike;
  /** Where contexts are registered (and closed). Default: one registry for the app. */
  contexts?: AudioContextRegistry;
  enabled?: boolean;
  volume?: UiSoundVolume;
  backend?: UiSoundBackendChoice;
  platformId?: string;
  probeMs?: number;
  now?: () => number;
  random?: () => number;
}

export interface UiSoundDiagnostics {
  readonly choice: UiSoundBackendChoice;
  /** The path sounds go to now. */
  readonly active: UiSoundBackendId;
  /** The browser's `auto` left WebAudio. */
  readonly fallback: boolean;
  /** Why the sounds are silent now; `null`: they play. */
  readonly silence: UiSoundSilence | null;
  /** Whether an `AudioContext` exists (and its state). */
  readonly audioContext: AudioContextPresence;
  readonly webaudio: WebAudioStatus;
  readonly element: ElementStatus;
  readonly webaudioToneWithElement: boolean | null;
}

export interface UiSoundEngine {
  play(sound: UiSound, gain?: number): void;
  resume(): void;
  suspend(): void;
  setMuted(muted: boolean, reason?: 'player' | 'hidden'): void;
  readonly muted: boolean;
  setEnabled(enabled: boolean): void;
  setVolume(volume: UiSoundVolume): void;
  readonly enabled: boolean;
  readonly volume: UiSoundVolume;
  setBackend(choice: UiSoundBackendChoice): void;
  readonly backend: UiSoundBackendChoice;
  setPlatform(platformId: string): void;
  testTone(path: UiSoundTestPath): void;
  diagnostics(): UiSoundDiagnostics;
  dispose(): void;
}

const EMPTY_WEBAUDIO: WebAudioStatus = {
  created: false,
  broken: false,
  state: null,
  sampleRate: null,
  advancing: null,
  keepAlive: false,
};

const EMPTY_ELEMENT: ElementStatus = {
  created: false,
  broken: false,
  loaded: 0,
  total: 4,
  attached: 0,
  lastError: null,
  keepAlive: false,
  keepAliveAdvancing: null,
  clips: [],
};

interface Running {
  /** The engine's backend setting (`auto` only in a browser). */
  readonly mode: UiSoundBackendChoice;
  readonly engine: BaseEngine;
  readonly elements: AudioElementLike[];
}

const isTv = (id: string): boolean => id === 'webos' || id === 'tizen';

function defaultCreateAudio(): AudioElementLike {
  return new Audio();
}

/** Gives an element's source back (its engine is gone; it is never used again). */
function releaseElement(el: AudioElementLike): void {
  try {
    el.pause();
  } catch {
    // ignore
  }
  try {
    el.removeAttribute('src');
    el.load();
  } catch {
    // ignore
  }
}

export function createUiSoundEngine(options: UiSoundEngineOptions = {}): UiSoundEngine {
  const contexts = options.contexts ?? sharedAudioContexts;
  const createContext = contexts.factory(options.createContext ?? defaultAudioContextFactory);
  const baseAudio = options.createAudio ?? defaultCreateAudio;
  let enabled = options.enabled === true;
  let volume: UiSoundVolume = options.volume ?? 'medium';
  let choice: UiSoundBackendChoice = options.backend ?? 'auto';
  let platformId = options.platformId ?? 'browser';
  let muted = false;
  let muteReason: 'player' | 'hidden' | undefined;
  let running: Running | null = null;

  /** `auto` on a TV is the element backend (no `AudioContext` there). */
  function mode(): UiSoundBackendChoice {
    if (choice === 'auto' && isTv(platformId)) return 'element';
    return choice;
  }

  /** Creates the engine for the current mode (it creates nothing while disabled). */
  function start(): Running {
    const m = mode();
    const elements: AudioElementLike[] = [];
    const engine = createBaseEngine({
      createContext,
      createAudio: () => {
        const el = baseAudio();
        elements.push(el);
        return el;
      },
      volume,
      backend: m,
      platformId,
      probeMs: options.probeMs,
      now: options.now,
      random: options.random,
    });
    if (muted) engine.setMuted(true, muteReason);
    engine.setEnabled(enabled);
    return { mode: m, engine, elements };
  }

  /** Disposes the running engine, releases its elements and closes every context. */
  function teardown(): void {
    const current = running;
    running = null;
    if (current) {
      try {
        current.engine.dispose();
      } catch {
        // ignore
      }
      for (const el of current.elements) releaseElement(el);
      current.elements.length = 0;
    }
    contexts.closeAll();
  }

  function ensure(): Running {
    running ??= start();
    return running;
  }

  /** The choice or platform changed: another mode replaces the running engine. */
  function reselect(): void {
    if (!running || running.mode === mode()) return;
    teardown();
    if (enabled) running = start();
  }

  function active(): UiSoundBackendId {
    const m = mode();
    if (m !== 'auto') return m;
    return running ? running.engine.diagnostics().active : 'webaudio';
  }

  return {
    play(sound, gain) {
      if (!enabled) return;
      ensure().engine.play(sound, gain);
    },
    resume() {
      if (!enabled) return;
      ensure().engine.resume();
    },
    suspend() {
      running?.engine.suspend();
    },
    setMuted(next, reason) {
      muted = next;
      muteReason = next ? reason : undefined;
      running?.engine.setMuted(next, muteReason);
    },
    get muted() {
      return muted;
    },
    setEnabled(next) {
      enabled = next;
      if (running) running.engine.setEnabled(next);
      else if (next) running = start();
    },
    setVolume(next) {
      volume = next;
      running?.engine.setVolume(next);
    },
    get enabled() {
      return enabled;
    },
    get volume() {
      return volume;
    },
    setBackend(next) {
      if (!UI_SOUND_BACKEND_CHOICES.includes(next) || next === choice) return;
      choice = next;
      reselect();
    },
    get backend() {
      return choice;
    },
    setPlatform(next) {
      if (next === platformId) return;
      platformId = next;
      const before = running;
      reselect();
      if (running && running === before) running.engine.setPlatform(next);
    },
    testTone(path) {
      if (muted) return;
      ensure().engine.testTone(path);
    },
    diagnostics() {
      const current = running;
      const silence: UiSoundSilence | null = !enabled
        ? 'disabled'
        : muted
          ? (muteReason ?? 'muted')
          : null;
      const base = {
        choice,
        active: active(),
        silence,
        audioContext: contexts.presence(),
      };
      if (!current) {
        return {
          ...base,
          fallback: false,
          webaudio: EMPTY_WEBAUDIO,
          element: EMPTY_ELEMENT,
          webaudioToneWithElement: null,
        };
      }
      const d = current.engine.diagnostics();
      return {
        ...base,
        fallback: d.fallback,
        webaudio: d.webaudio,
        element: d.element,
        webaudioToneWithElement: d.webaudioToneWithElement,
      };
    },
    dispose() {
      teardown();
    },
  };
}
