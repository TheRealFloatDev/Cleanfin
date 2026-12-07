/**
 * The app's sound engine: picks one of the engines and runs exactly one of
 * them at a time.
 *
 * - `legacy` („Klassisch"): the engine exactly as it was at commit 883ff75
 *   (`legacy/`), the last state heard on the LG A1: ten preloaded `<audio>`
 *   elements plus the keep-alive, only paused in the player, no
 *   `AudioContext` unless its WebAudio test tone is pressed.
 * - `element` / `webaudio`: the newer engine (`engine.ts`) fixed to that
 *   path; `auto` in a browser is the newer engine's `auto` (unchanged).
 *
 * `auto` on webOS and Tizen = `legacy`. Nothing is created before the
 * sounds are enabled (or a test tone is asked for). Switching to another
 * engine tears the previous one down completely: it is disposed, every
 * audio element it created gives its source back, and every `AudioContext`
 * is CLOSED (not just suspended). The sound lab (`enterLab()`) does the same
 * and keeps everything off until `leaveLab()` brings the selected engine
 * back.
 */
import type { ElementStatus, WebAudioStatus } from './backend';
import {
  sharedAudioContexts,
  type AudioContextPresence,
  type AudioContextRegistry,
} from './contexts';
import type { AudioElementLike } from './element';
import {
  createUiSoundEngine as createModernEngine,
  type UiSoundEngine as ModernEngine,
  type UiSoundSilence as ModernSilence,
} from './engine';
import type {
  ElementStatus as LegacyElementStatus,
  WebAudioStatus as LegacyWebAudioStatus,
} from './legacy/backend';
import {
  createUiSoundEngine as createLegacyEngine,
  type UiSoundEngine as LegacyEngine,
} from './legacy/engine';
import type { UiSound, UiSoundVolume } from './specs';
import { defaultAudioContextFactory, type AudioContextLike } from './webaudio';

/** The setting „Töne abspielen über". */
export type UiSoundBackendChoice = 'auto' | 'legacy' | 'element' | 'webaudio';
export const UI_SOUND_BACKEND_CHOICES: readonly UiSoundBackendChoice[] = [
  'auto',
  'legacy',
  'element',
  'webaudio',
];
/** Where the sounds go now. */
export type UiSoundEngineKind = 'legacy' | 'element' | 'webaudio';
/** Test-tone paths. */
export type UiSoundTestPath = 'webaudio' | 'element';
/** Why nothing plays: the newer engine's reasons, plus the sound lab being open. */
export type UiSoundSilence = ModernSilence | 'lab';

export interface UiSoundEngineOptions {
  /** Creates an `AudioContext` (tests inject a fake). Default `AudioContext` / `webkitAudioContext`. */
  createContext?: () => AudioContextLike | null;
  /** Creates an audio element. Default `new Audio()`. */
  createAudio?: () => AudioElementLike;
  /** Object URL for WAV bytes (`null`: data URIs). Default `URL.createObjectURL`. */
  createBlobUrl?: (bytes: Uint8Array, type: string) => string | null;
  /** Where contexts are registered (and closed). Default: shared with the sound lab. */
  contexts?: AudioContextRegistry;
  enabled?: boolean;
  volume?: UiSoundVolume;
  backend?: UiSoundBackendChoice;
  platformId?: string;
  probeMs?: number;
  now?: () => number;
  random?: () => number;
}

/** What the classic engine reports (its own, older status shapes). */
export interface LegacyDiagnostics {
  readonly element: LegacyElementStatus;
  readonly webaudio: LegacyWebAudioStatus;
}

export interface UiSoundDiagnostics {
  readonly choice: UiSoundBackendChoice;
  /** The engine sounds go to now. */
  readonly active: UiSoundEngineKind;
  /** The newer engine's `auto` left WebAudio (browser only). */
  readonly fallback: boolean;
  /** Why the sounds are silent now; `null`: they play. */
  readonly silence: UiSoundSilence | null;
  /** Whether an `AudioContext` exists (and its state). */
  readonly audioContext: AudioContextPresence;
  /** The classic engine's status while it is the one running; else `null`. */
  readonly legacy: LegacyDiagnostics | null;
  /** The newer engine's paths (empty while the classic engine runs). */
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
  /** The engine the current choice and platform select (`legacy` for `auto` on a TV). */
  engineKind(): UiSoundEngineKind;
  testTone(path: UiSoundTestPath): void;
  diagnostics(): UiSoundDiagnostics;
  /** The sound lab opened: everything torn down (contexts closed), nothing plays. */
  enterLab(): void;
  /** The sound lab closed: the selected engine is brought back. */
  leaveLab(): void;
  readonly inLab: boolean;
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
  urlKind: null,
  lastError: null,
  keepAlive: false,
  keepAliveAdvancing: null,
  clips: [],
};

type Mode = 'legacy' | 'auto' | 'element' | 'webaudio';

type Running =
  | {
      readonly mode: 'legacy';
      readonly engine: LegacyEngine;
      readonly elements: AudioElementLike[];
    }
  | {
      readonly mode: Exclude<Mode, 'legacy'>;
      readonly engine: ModernEngine;
      readonly elements: AudioElementLike[];
    };

const isTv = (id: string): boolean => id === 'webos' || id === 'tizen';

function defaultCreateAudio(): AudioElementLike {
  return new Audio();
}

/** Gives an element's source back (the engine is gone; it is never used again). */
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
  let lab = false;
  let running: Running | null = null;

  function mode(): Mode {
    if (choice === 'auto') return isTv(platformId) ? 'legacy' : 'auto';
    return choice;
  }

  /** Creates the selected engine with the current state (it creates nothing while disabled). */
  function start(): Running {
    const m = mode();
    const elements: AudioElementLike[] = [];
    const createAudio = (): AudioElementLike => {
      const el = baseAudio();
      elements.push(el);
      return el;
    };
    let next: Running;
    if (m === 'legacy') {
      next = {
        mode: m,
        elements,
        engine: createLegacyEngine({
          createContext,
          createAudio,
          createBlobUrl: options.createBlobUrl,
          volume,
          // On a TV exactly as at 883ff75 (`auto` = audio elements there);
          // in a browser fixed to its audio elements as well.
          backend: isTv(platformId) ? 'auto' : 'element',
          platformId,
          probeMs: options.probeMs,
          now: options.now,
          random: options.random,
        }),
      };
      if (muted) next.engine.setMuted(true);
    } else {
      next = {
        mode: m,
        elements,
        engine: createModernEngine({
          createContext,
          createAudio,
          createBlobUrl: options.createBlobUrl,
          volume,
          backend: m,
          platformId,
          probeMs: options.probeMs,
          now: options.now,
          random: options.random,
        }),
      };
      if (muted) next.engine.setMuted(true, muteReason);
    }
    next.engine.setEnabled(enabled);
    return next;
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

  /** The running engine, created on demand (never while the lab is open). */
  function ensure(): Running | null {
    if (lab) return null;
    running ??= start();
    return running;
  }

  /** The choice or platform changed: another engine replaces the running one. */
  function reselect(): void {
    if (!running || running.mode === mode()) return;
    teardown();
    if (enabled && !lab) running = start();
  }

  function kind(): UiSoundEngineKind {
    const m = mode();
    if (m === 'legacy') return 'legacy';
    if (m !== 'auto') return m;
    if (running && running.mode !== 'legacy') return running.engine.diagnostics().active;
    return 'webaudio';
  }

  return {
    play(sound, gain) {
      if (!enabled || lab) return;
      ensure()?.engine.play(sound, gain);
    },
    resume() {
      if (!enabled || lab) return;
      ensure()?.engine.resume();
    },
    suspend() {
      running?.engine.suspend();
    },
    setMuted(next, reason) {
      muted = next;
      muteReason = next ? reason : undefined;
      const current = running;
      if (!current) return;
      if (current.mode === 'legacy') current.engine.setMuted(next);
      else current.engine.setMuted(next, muteReason);
    },
    get muted() {
      return muted;
    },
    setEnabled(next) {
      enabled = next;
      if (lab) return;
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
    engineKind: kind,
    testTone(path) {
      if (lab || muted) return;
      ensure()?.engine.testTone(path);
    },
    diagnostics() {
      const current = running;
      const silence: UiSoundSilence | null = lab
        ? 'lab'
        : !enabled
          ? 'disabled'
          : muted
            ? (muteReason ?? 'muted')
            : null;
      const base = {
        choice,
        active: kind(),
        silence,
        audioContext: contexts.presence(),
      };
      if (current?.mode === 'legacy') {
        const d = current.engine.diagnostics();
        return {
          ...base,
          fallback: false,
          legacy: { element: d.element, webaudio: d.webaudio },
          webaudio: EMPTY_WEBAUDIO,
          element: EMPTY_ELEMENT,
          webaudioToneWithElement: null,
        };
      }
      if (current) {
        const d = current.engine.diagnostics();
        return {
          ...base,
          fallback: d.fallback,
          legacy: null,
          webaudio: d.webaudio,
          element: d.element,
          webaudioToneWithElement: d.webaudioToneWithElement,
        };
      }
      return {
        ...base,
        fallback: false,
        legacy: null,
        webaudio: EMPTY_WEBAUDIO,
        element: EMPTY_ELEMENT,
        webaudioToneWithElement: null,
      };
    },
    enterLab() {
      lab = true;
      teardown();
    },
    leaveLab() {
      if (!lab) return;
      lab = false;
      if (enabled) running = start();
    },
    get inLab() {
      return lab;
    },
    dispose() {
      teardown();
    },
  };
}
