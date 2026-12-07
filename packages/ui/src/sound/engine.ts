/**
 * UI sounds: four short navigation sounds, synthesised (no audio files),
 * played through one of two backends:
 *
 * - `webaudio` (`webaudio.ts`): an `AudioContext` builds each sound at play
 *   time – lowest latency.
 * - `element` (`element.ts`): the sounds are rendered once into in-memory
 *   WAVs and played through preloaded `<audio>` elements – the media path
 *   video and theme music use, which TVs route to their output reliably.
 *
 * `auto` (the default) uses the element backend on TVs (webOS, Tizen): on
 * the LG A1 WebAudio stayed silent although its context ran. In a browser it
 * uses WebAudio – unless the context does not really run there (`state !==
 * 'running'` or `currentTime` stands still ~300 ms after it woke; a context
 * that has not started is only judged after a key press), then it falls back
 * to the element backend.
 *
 * Outside the player the active backend stays awake while sounds are on: no
 * idle suspend, and an inaudible keep-alive signal (noise at about -90 dBFS)
 * keeps the TV's audio path (eARC, soundbar) open, so short sounds are not
 * swallowed while it wakes up. Muted (player, app hidden) or disabled:
 * every sound stops, the keep-alive stops, the output is released. Nothing
 * is created while sounds are disabled (except on demand for a test tone).
 */
import {
  UI_SOUND_BACKEND_CHOICES,
  type ElementStatus,
  type UiSoundBackendChoice,
  type UiSoundBackendId,
  type WebAudioStatus,
} from './backend';
import { createElementBackend, type AudioElementLike } from './element';
import { TEST_TONE, type UiSound, type UiSoundVolume } from './specs';
import { createWebAudioBackend, type AudioContextLike } from './webaudio';

export type { UiSound, UiSoundVolume } from './specs';
export { UI_SOUND_SPECS, UI_SOUND_VOLUMES, UI_SOUND_VOLUME_GAIN, UI_SOUNDS } from './specs';
export type { AudioContextLike } from './webaudio';
export { defaultAudioContextFactory } from './webaudio';
export type { AudioElementLike } from './element';
export type {
  ElementClipStatus,
  ElementStatus,
  UiSoundBackendChoice,
  UiSoundBackendId,
  WebAudioStatus,
} from './backend';
export { UI_SOUND_BACKEND_CHOICES };

/** The same sound again within this time (ms) is dropped (e.g. a preview and its key). */
const DEDUPE_MS = 40;

export interface UiSoundEngineOptions {
  /**
   * Creates the WebAudio context (tests inject a fake). Default:
   * `AudioContext` or `webkitAudioContext` of `window`; `null` = no WebAudio.
   */
  createContext?: () => AudioContextLike | null;
  /** Creates an audio element for the element backend. Default `new Audio()`. */
  createAudio?: () => AudioElementLike;
  /** Object URL for WAV bytes (`null`: use data URIs). Default `URL.createObjectURL`. */
  createBlobUrl?: (bytes: Uint8Array, type: string) => string | null;
  /** Default `false`: nothing is ever created while disabled. */
  enabled?: boolean;
  volume?: UiSoundVolume;
  /** Default `auto`. */
  backend?: UiSoundBackendChoice;
  /** `webos` / `tizen` make `auto` pick the element backend. Default `browser`. */
  platformId?: string;
  /** How long `auto` waits before checking that WebAudio's clock moves (ms). Default 300. */
  probeMs?: number;
  /** Clock (ms). Default `Date.now`. */
  now?: () => number;
  /** Noise source of the WebAudio backend. Default `Math.random`. */
  random?: () => number;
}

/** Why nothing plays right now: the player, the app hidden, muted otherwise, sounds off. */
export type UiSoundSilence = 'player' | 'hidden' | 'muted' | 'disabled';

export interface UiSoundDiagnostics {
  readonly choice: UiSoundBackendChoice;
  /** The backend sounds go to now. */
  readonly active: UiSoundBackendId;
  /** `auto` left WebAudio because it does not work here. */
  readonly fallback: boolean;
  readonly webaudio: WebAudioStatus;
  readonly element: ElementStatus;
  /** Why the sounds are silent now; `null`: they play. */
  readonly silence: UiSoundSilence | null;
  /**
   * The last WebAudio test tone: whether an audio element was playing at the
   * same time (the keep-alive); `null`: none played yet.
   */
  readonly webaudioToneWithElement: boolean | null;
}

export interface UiSoundEngine {
  /** Plays a sound; `gain` scales it (0…1, e.g. quieter on key repeat). */
  play(sound: UiSound, gain?: number): void;
  /**
   * Call on a key press (a user gesture): wakes the output if enabled (a
   * browser only lets audio start after a gesture), and lets `auto` check
   * that WebAudio really runs.
   */
  resume(): void;
  /** Releases the output until the next `resume()` / `play()`. */
  suspend(): void;
  /**
   * While muted (the player is active, the app is hidden) nothing plays:
   * sounds already started stop, the keep-alive stops, the output is
   * released; `play()` and `resume()` do nothing. `reason` is shown in the
   * diagnostics.
   */
  setMuted(muted: boolean, reason?: 'player' | 'hidden'): void;
  readonly muted: boolean;
  setEnabled(enabled: boolean): void;
  setVolume(volume: UiSoundVolume): void;
  readonly enabled: boolean;
  readonly volume: UiSoundVolume;
  setBackend(choice: UiSoundBackendChoice): void;
  readonly backend: UiSoundBackendChoice;
  /** The platform (`webos`, `tizen`, `browser`): decides what `auto` picks. */
  setPlatform(platformId: string): void;
  /**
   * Plays the 1 s diagnostic tone through that path – whatever backend is
   * selected and even while the navigation sounds are off.
   */
  testTone(path: UiSoundBackendId): void;
  diagnostics(): UiSoundDiagnostics;
  /** Stops timers and releases the output. */
  dispose(): void;
}

export function createUiSoundEngine(options: UiSoundEngineOptions = {}): UiSoundEngine {
  const now = options.now ?? Date.now;
  const probeMs = options.probeMs ?? 300;
  let enabled = options.enabled === true;
  let muted = false;
  let muteReason: 'player' | 'hidden' | null = null;
  let webaudioToneWithElement: boolean | null = null;
  let volume: UiSoundVolume = options.volume ?? 'medium';
  let choice: UiSoundBackendChoice = options.backend ?? 'auto';
  let platformId = options.platformId ?? 'browser';

  const webaudio = createWebAudioBackend({
    createContext: options.createContext,
    random: options.random,
    now,
    volume,
  });
  const isTv = (id: string): boolean => id === 'webos' || id === 'tizen';
  const element = createElementBackend({
    createAudio: options.createAudio,
    createBlobUrl: options.createBlobUrl,
    volume,
  });
  const backends = { webaudio, element } as const;

  /** The backend that is awake (keep-alive running), if any. */
  let awake: UiSoundBackendId | null = null;
  /** `auto`: WebAudio did not start or its clock stood still. */
  let webaudioFailed = false;
  /** `auto`: WebAudio's clock was seen moving since it last woke. */
  let verified = false;
  let probe: ReturnType<typeof setTimeout> | undefined;
  /** The running probe follows a key press. */
  let probeGesture = false;
  let toneTimer: ReturnType<typeof setTimeout> | undefined;
  const lastPlayed: Partial<Record<UiSound, number>> = {};

  const onTv = (): boolean => isTv(platformId);

  /**
   * `auto`: the element backend on TVs (the only path heard on the LG A1),
   * WebAudio in a browser unless it fails its health check.
   */
  function active(): UiSoundBackendId {
    if (choice !== 'auto') return choice;
    if (onTv() || webaudioFailed || webaudio.broken) return 'element';
    return 'webaudio';
  }

  function cancelProbe(): void {
    if (probe !== undefined) clearTimeout(probe);
    probe = undefined;
  }

  function sleepAll(): void {
    cancelProbe();
    verified = false;
    awake = null;
    webaudio.sleep();
    element.sleep();
  }

  /** Wakes the backend sounds should go to (and puts the other one to sleep). */
  function wake(gesture = false): void {
    if (!enabled || muted) return;
    let id = active();
    if (awake !== null && awake !== id) {
      backends[awake].sleep();
      awake = null;
      cancelProbe();
      verified = false;
    }
    if (!backends[id].wake(true, gesture)) {
      // WebAudio is missing: `auto` goes on with the element backend.
      if (id === 'webaudio' && choice === 'auto') {
        webaudioFailed = true;
        id = 'element';
        if (!element.wake(true, gesture)) return;
      } else return;
    }
    awake = id;
    checkWebAudio(gesture);
  }

  /**
   * `auto`: shortly after WebAudio woke, the context must run and its clock
   * must have moved – otherwise sounds go to the element backend from now on.
   * A context that is merely not running yet only counts after a key press
   * (a browser may wait for a gesture; webOS and Tizen start it right away);
   * a running context with a frozen clock fails at once. Checked in the
   * background, never blocking input.
   */
  function checkWebAudio(gesture: boolean): void {
    if (choice !== 'auto' || awake !== 'webaudio' || verified) return;
    if (probe !== undefined) {
      if (!gesture || probeGesture) return;
      cancelProbe(); // start over: this one may fail on a context that is not running
    }
    probeGesture = gesture;
    const c = webaudio.context();
    if (!c) return;
    let start: number;
    try {
      start = c.currentTime;
    } catch {
      return;
    }
    probe = setTimeout(() => {
      probe = undefined;
      if (awake !== 'webaudio' || choice !== 'auto') return;
      let state: string;
      let moved: boolean;
      try {
        state = c.state;
        moved = c.currentTime > start;
      } catch {
        state = 'broken';
        moved = false;
      }
      if (state === 'running' && moved) {
        verified = true;
        return;
      }
      // Not started yet without a key press: wait for one.
      if (state !== 'running' && state !== 'broken' && !gesture) return;
      webaudioFailed = true;
      wake();
    }, probeMs);
  }

  return {
    play(sound, gain = 1) {
      // Checked when the sound is scheduled: nothing plays while muted.
      if (!enabled || muted || gain <= 0) return;
      const time = now();
      const last = lastPlayed[sound];
      if (last !== undefined && time - last >= 0 && time - last < DEDUPE_MS) return;
      wake();
      if (awake === null) return;
      lastPlayed[sound] = time;
      try {
        backends[awake].play(sound, gain);
      } catch {
        // A broken audio stack must never break navigation.
      }
    },
    resume() {
      if (muted || !enabled) return;
      wake(true);
    },
    suspend() {
      sleepAll();
    },
    setMuted(next, reason) {
      muted = next;
      muteReason = next ? (reason ?? null) : null;
      if (next) sleepAll();
      else wake();
    },
    get muted() {
      return muted;
    },
    setEnabled(next) {
      enabled = next;
      if (next) wake();
      else sleepAll();
    },
    setVolume(next) {
      volume = next;
      webaudio.setVolume(next);
      element.setVolume(next);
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
      if (next === 'auto') webaudioFailed = false;
      if (awake !== null) wake();
    },
    get backend() {
      return choice;
    },
    setPlatform(next) {
      if (next === platformId) return;
      platformId = next;
      if (awake !== null) wake();
    },
    testTone(path) {
      if (muted) return;
      if (path === 'element') {
        // The element releases itself after `ended` (at the latest after 10 s).
        element.testTone();
        return;
      }
      webaudioToneWithElement = element.status().keepAlive;
      webaudio.testTone();
      // Not the awake path: the context is released again after the tone.
      if (toneTimer !== undefined) clearTimeout(toneTimer);
      toneTimer = setTimeout(
        () => {
          toneTimer = undefined;
          if (awake !== 'webaudio') webaudio.sleep();
        },
        TEST_TONE.duration * 1000 + 300,
      );
    },
    diagnostics() {
      return {
        choice,
        active: active(),
        fallback: choice === 'auto' && !onTv() && (webaudioFailed || webaudio.broken),
        webaudio: webaudio.status(),
        element: element.status(),
        silence: !enabled ? 'disabled' : muted ? (muteReason ?? 'muted') : null,
        webaudioToneWithElement,
      };
    },
    dispose() {
      if (toneTimer !== undefined) clearTimeout(toneTimer);
      toneTimer = undefined;
      sleepAll();
    },
  };
}
