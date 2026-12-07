import type { UiSound, UiSoundVolume } from './specs';

/** How the navigation sounds reach the speakers. */
export type UiSoundBackendId = 'webaudio' | 'element';
/** The setting: a fixed backend or `auto` (see `engine.ts`). */
export type UiSoundBackendChoice = 'auto' | UiSoundBackendId;

export const UI_SOUND_BACKEND_CHOICES: readonly UiSoundBackendChoice[] = [
  'auto',
  'element',
  'webaudio',
];

/** What a backend reports for the diagnostics row. */
export interface WebAudioStatus {
  /** A context exists (it is created on first use only). */
  readonly created: boolean;
  /** WebAudio is missing or failed to start. */
  readonly broken: boolean;
  readonly state: string | null;
  readonly sampleRate: number | null;
  /** Whether `currentTime` moved since the previous status (`null`: not known yet). */
  readonly advancing: boolean | null;
  readonly keepAlive: boolean;
}

/** What the element backend plays: a navigation sound or the test tone. */
export type ElementSoundName = 'move' | 'select' | 'back' | 'blocked' | 'testTone';

/** The element of the last play: started (`play()` called), `playing`, `ended`, or an error. */
export type ElementPlayState = 'started' | 'playing' | 'ended' | 'error';

export interface ElementStatus {
  readonly broken: boolean;
  /** An audio element exists right now (at most one; none while idle). */
  readonly live: boolean;
  /** The last sound started and how far it got; `null`: nothing played yet. */
  readonly last: { readonly name: ElementSoundName; readonly state: ElementPlayState } | null;
  /** Sounds started (`new Audio(…).play()`). */
  readonly plays: number;
  /** Sounds dropped because the previous one had not started yet. */
  readonly dropped: number;
  /**
   * The last `play()` rejection (e.g. `NotAllowedError`) or media error
   * (e.g. `MediaError 4 (SRC_NOT_SUPPORTED)`).
   */
  readonly lastError: string | null;
}

/**
 * One way of playing the sounds. The engine decides when a backend is awake;
 * a backend never creates anything before its first `wake()` / `testTone()`.
 */
export interface UiSoundBackend<Status> {
  readonly id: UiSoundBackendId;
  /**
   * Turns the output on (WebAudio creates its context here; the element
   * backend creates nothing before a sound plays). With `keepAlive` WebAudio
   * runs its inaudible keep-alive signal (the element backend has none). `gesture`: called from a key press, which
   * may let a browser start audio it held back. Returns `false` if the
   * backend cannot work.
   */
  wake(keepAlive: boolean, gesture?: boolean): boolean;
  /**
   * Stops every sound: the element backend releases its element completely
   * (pause, source removed, `load()`), WebAudio suspends its context and
   * stops its keep-alive. Creates nothing.
   */
  sleep(): void;
  /** Plays a sound at the current volume, scaled by `gain` (0…1). */
  play(sound: UiSound, gain: number): void;
  setVolume(volume: UiSoundVolume): void;
  /** The 1 s diagnostic tone (about -10 dBFS), independent of the volume. */
  testTone(): void;
  status(): Status;
  /** The API is missing or failed: the backend stays silent for good. */
  readonly broken: boolean;
}
