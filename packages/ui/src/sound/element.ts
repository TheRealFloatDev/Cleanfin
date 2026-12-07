/**
 * Audio-element backend: ONE fresh `new Audio(dataUri).play()` per sound –
 * the only way a sound was ever heard on the LG OLED A1 (webOS 6,
 * Chromium 79; variant 2 of the former sound lab).
 *
 * Findings on that TV:
 * - Through a Blob URL (`URL.createObjectURL`) the same WAV loaded, reported
 *   `playing` and `ended` – and stayed silent; WebAudio was silent as well.
 *   Only a `data:audio/wav;base64,…` source was audible.
 * - Many loaded elements at once (a preloaded pool of ten plus a looping
 *   keep-alive) left everything silent and hung the app until webOS
 *   reloaded it: every loaded media element holds one of the platform's few
 *   media pipelines.
 *
 * So:
 * - At most ONE audio element exists at any time. Nothing is created before
 *   the first sound; no pool, no preloading, no keep-alive.
 * - Each sound: the previous element is released (pause, `src` removed,
 *   `load()`, listeners ignored from then on), then `new Audio(dataUri)` and
 *   `play()` (a rejection is only counted).
 * - While the current element has been started but has not reported
 *   `playing`, `ended` or `error` – and for less than 400 ms – new sounds are
 *   dropped instead of piling up elements.
 * - After `ended` or `error` the element is released at once, at the latest
 *   2.5 s after it started, so no pipeline stays held while idle.
 * - `sleep()` (player, app hidden, sounds off) releases it completely: no
 *   loaded audio element exists while video plays.
 * - The test tone takes the very same path.
 *
 * The WAVs (48 kHz stereo, 16 bit, like the lab's tone) are rendered and
 * encoded once; the data URIs are cached. Everything is guarded: failures
 * leave it silent.
 */
import type { ElementPlayState, ElementSoundName, ElementStatus, UiSoundBackend } from './backend';
import { UI_SOUND_VOLUME_GAIN, type UiSoundVolume } from './specs';
import { encodeWav, renderTestTone, renderUiSound, WAV_SAMPLE_RATE } from './synth';

/** The part of `HTMLAudioElement` the backend uses (fakes implement just this). */
export interface AudioElementLike {
  src: string;
  volume: number;
  readonly paused: boolean;
  readonly error?: { readonly code: number } | null;
  play(): Promise<void> | undefined;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void): void;
}

/** New sounds are dropped while the current one has not started for less than this (ms). */
export const ELEMENT_PENDING_MS = 400;
/** An element is released this long after it started, whatever it reported (ms). */
export const ELEMENT_MAX_LIFETIME_MS = 2500;

export interface ElementBackendOptions {
  /** `new Audio(src)` (tests inject a fake). */
  createAudio?: (src: string) => AudioElementLike;
  volume?: UiSoundVolume;
  /** Clock (ms). Default `Date.now`. */
  now?: () => number;
}

/** The prefix of every source the backend sets. */
export const WAV_DATA_URI_PREFIX = 'data:audio/wav;base64,';

const MEDIA_ERRORS: Readonly<Record<number, string>> = {
  1: 'ABORTED',
  2: 'NETWORK',
  3: 'DECODE',
  4: 'SRC_NOT_SUPPORTED',
};

function defaultCreateAudio(src: string): AudioElementLike {
  return new Audio(src);
}

/**
 * `data:audio/wav;base64,…` – `btoa` over a binary string built in chunks
 * (works on Chromium 68).
 */
export function wavDataUri(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk) as unknown as number[]);
  }
  return WAV_DATA_URI_PREFIX + btoa(binary);
}

const uriCache = new Map<ElementSoundName, string>();

/** The data URI of a sound or the test tone (rendered once, then cached). */
export function elementSoundUri(name: ElementSoundName): string {
  let uri = uriCache.get(name);
  if (uri === undefined) {
    const samples =
      name === 'testTone'
        ? renderTestTone(WAV_SAMPLE_RATE)
        : renderUiSound(name, { sampleRate: WAV_SAMPLE_RATE });
    uri = wavDataUri(encodeWav(samples, WAV_SAMPLE_RATE, 2));
    uriCache.set(name, uri);
  }
  return uri;
}

function errorName(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error) {
    const name = error.name;
    if (typeof name === 'string' && name) return name;
  }
  return 'Error';
}

/** The one live element and what it did. */
interface Live {
  readonly el: AudioElementLike;
  readonly startedAt: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

export function createElementBackend(
  options: ElementBackendOptions = {},
): UiSoundBackend<ElementStatus> {
  const createAudio = options.createAudio ?? defaultCreateAudio;
  const now = options.now ?? Date.now;
  let volume: UiSoundVolume = options.volume ?? 'medium';

  let broken = false;
  let awake = false;
  let live: Live | null = null;
  let last: { name: ElementSoundName; state: ElementPlayState } | null = null;
  let plays = 0;
  let dropped = 0;
  let lastError: string | null = null;

  /** Gives the element's media pipeline back (as the lab's baseline did). */
  function release(): void {
    const current = live;
    live = null;
    if (!current) return;
    clearTimeout(current.timer);
    const el = current.el;
    try {
      el.pause();
    } catch {
      // unusable anyway
    }
    try {
      el.removeAttribute('src');
      el.load();
    } catch {
      // unusable anyway
    }
  }

  function pending(): boolean {
    if (!live || last?.state !== 'started') return false;
    return now() - live.startedAt < ELEMENT_PENDING_MS;
  }

  function start(name: ElementSoundName, gain: number): void {
    if (broken) return;
    if (pending()) {
      dropped++;
      return;
    }
    release();
    let el: AudioElementLike;
    try {
      el = createAudio(elementSoundUri(name));
    } catch {
      broken = true; // no audio elements (or no `btoa`) here
      return;
    }
    const entry: Live = {
      el,
      startedAt: now(),
      timer: setTimeout(() => {
        if (live === entry) release();
      }, ELEMENT_MAX_LIFETIME_MS),
    };
    live = entry;
    const state = { name, state: 'started' as ElementPlayState };
    last = state;
    plays++;
    // Events of an element that is no longer the live one change nothing.
    const mine = (): boolean => live === entry;
    try {
      el.addEventListener('playing', () => {
        if (mine()) state.state = 'playing';
      });
      el.addEventListener('ended', () => {
        if (!mine()) return;
        state.state = 'ended';
        release();
      });
      el.addEventListener('error', () => {
        if (!mine()) return;
        const code = el.error?.code;
        lastError =
          code === undefined
            ? 'MediaError'
            : `MediaError ${String(code)} (${MEDIA_ERRORS[code] ?? 'UNKNOWN'})`;
        state.state = 'error';
        release();
      });
      el.volume = Math.max(0, Math.min(1, gain));
      const result = el.play();
      if (result && typeof result.then === 'function') {
        result.then(
          () => {
            if (lastError && !lastError.startsWith('MediaError')) lastError = null;
          },
          (error: unknown) => {
            lastError = errorName(error);
            if (!mine()) return;
            state.state = 'error';
            release();
          },
        );
      }
    } catch (error) {
      lastError = errorName(error);
      state.state = 'error';
      release();
    }
  }

  return {
    id: 'element',
    get broken() {
      return broken;
    },
    wake() {
      // Nothing is created here: the first sound creates its element.
      awake = true;
      return !broken;
    },
    sleep() {
      awake = false;
      release();
    },
    play(sound, gain) {
      if (!awake) return;
      start(sound, UI_SOUND_VOLUME_GAIN[volume] * Math.min(1, gain));
    },
    setVolume(next) {
      volume = next;
    },
    testTone() {
      start('testTone', 1);
    },
    status() {
      return {
        broken,
        live: live !== null,
        last: last ? { name: last.name, state: last.state } : null,
        plays,
        dropped,
        lastError,
      };
    },
  };
}
