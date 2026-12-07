import type { UiSound, UiSoundVolume } from './specs';

/** How the navigation sounds reach the speakers. */
export type UiSoundBackendId = 'webaudio' | 'element';
/** The setting: a fixed backend or `auto` (see `engine.ts`). */
export type UiSoundBackendChoice = 'auto' | UiSoundBackendId;

export const UI_SOUND_BACKEND_CHOICES: readonly UiSoundBackendChoice[] = [
  'auto',
  'webaudio',
  'element',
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

/** One sound's elements (or the keep-alive's, the test tone's). */
export interface ElementClipStatus {
  readonly name: 'move' | 'select' | 'back' | 'blocked' | 'keepAlive' | 'testTone';
  /** `readyState` per element (4 = can play through); -1: no source / not created. */
  readonly readyStates: readonly number[];
  /**
   * Per element, what made it usable: a media event, `readyState` >= 2, or
   * `timeout` (1.5 s after `load()` without any ready signal); `null`: not yet.
   */
  readonly usableVia: readonly (
    'canplaythrough' | 'canplay' | 'loadeddata' | 'readyState' | 'timeout' | null
  )[];
  /** Successful and rejected `play()` calls, `playing` and `ended` events, summed. */
  readonly plays: number;
  readonly rejects: number;
  readonly playing: number;
  readonly ended: number;
}

export interface ElementStatus {
  readonly created: boolean;
  readonly broken: boolean;
  /** Sounds with at least one element that can play through / all sounds. */
  readonly loaded: number;
  readonly total: number;
  /**
   * `<audio>` elements that currently hold a source (on webOS each one may
   * hold a native media pipeline). 0 while muted or disabled.
   */
  readonly attached: number;
  /** How the WAVs are addressed: Blob URLs, or data URIs after Blob URLs failed. */
  readonly urlKind: 'blob' | 'data' | null;
  /**
   * The last `play()` rejection (e.g. `NotAllowedError`) or media error
   * (e.g. `MediaError 4 (SRC_NOT_SUPPORTED)`).
   */
  readonly lastError: string | null;
  /** The keep-alive element holds its source and is not paused. */
  readonly keepAlive: boolean;
  /**
   * Its `currentTime` moved since the previous status (`null`: first look,
   * not known yet; `false` also when it is not playing).
   */
  readonly keepAliveAdvancing: boolean | null;
  readonly clips: readonly ElementClipStatus[];
}

/**
 * One way of playing the sounds. The engine decides when a backend is awake;
 * a backend never creates anything before its first `wake()` / `testTone()`.
 */
export interface UiSoundBackend<Status> {
  readonly id: UiSoundBackendId;
  /**
   * Turns the output on (creating what is needed on first use). With
   * `keepAlive` the inaudible keep-alive signal runs, so the TV's audio path
   * stays open between sounds. `gesture`: called from a key press, which
   * may let a browser start audio it held back. Returns `false` if the
   * backend cannot work.
   */
  wake(keepAlive: boolean, gesture?: boolean): boolean;
  /** Stops every sound and the keep-alive and releases the output. Creates nothing. */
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
