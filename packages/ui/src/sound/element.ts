/**
 * Audio-element backend: the sounds are rendered once (`synth.ts`) into WAV
 * files held in memory (Blob URLs; data URIs if Blob URLs do not load, e.g.
 * from `file://`) and played through a small pool of preloaded
 * `HTMLAudioElement`s – the same media path as video and the theme music,
 * which TVs route to their speakers or soundbar reliably. Round-robin per
 * sound, so quick ticks overlap instead of cutting each other off.
 *
 * While awake with `keepAlive`, a looped WAV of noise at about -90 dBFS keeps
 * the audio path open. Everything is guarded: failures leave it silent.
 */
import type { ElementStatus, UiSoundBackend } from './backend';
import { UI_SOUNDS, UI_SOUND_VOLUME_GAIN, type UiSound, type UiSoundVolume } from './specs';
import {
  encodeWav,
  renderKeepAlive,
  renderTestTone,
  renderUiSound,
  WAV_SAMPLE_RATE,
} from './synth';

/** The part of `HTMLAudioElement` the backend uses (fakes implement just this). */
export interface AudioElementLike {
  src: string;
  volume: number;
  loop: boolean;
  preload: string;
  currentTime: number;
  readonly paused: boolean;
  readonly error?: { readonly code: number } | null;
  play(): Promise<void> | undefined;
  pause(): void;
  load(): void;
  addEventListener(type: string, listener: () => void): void;
}

export interface ElementBackendOptions {
  /** Creates an audio element. Default `new Audio()`. */
  createAudio?: () => AudioElementLike;
  /** Object URL for WAV bytes; `null` = not available (data URIs are used). */
  createBlobUrl?: (bytes: Uint8Array, type: string) => string | null;
  volume?: UiSoundVolume;
  /** Elements per sound (round-robin). */
  poolSize?: Partial<Record<UiSound, number>>;
  sampleRate?: number;
  /** Channels of the WAVs (the mono signal duplicated). Default 2. */
  channels?: number;
}

const DEFAULT_POOL: Readonly<Record<UiSound, number>> = { move: 4, select: 2, back: 2, blocked: 2 };
const WAV_TYPE = 'audio/wav';

function defaultCreateAudio(): AudioElementLike {
  return new Audio();
}

function defaultCreateBlobUrl(bytes: Uint8Array, type: string): string | null {
  if (typeof Blob === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
}

/** `data:audio/wav;base64,…` */
export function wavDataUri(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk) as unknown as number[]);
  }
  return `data:${WAV_TYPE};base64,${btoa(binary)}`;
}

function errorName(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error) {
    const name = error.name;
    if (typeof name === 'string' && name) return name;
  }
  return 'Error';
}

/** A WAV with its current URL (switched to a data URI if Blob URLs fail). */
interface Clip {
  readonly bytes: Uint8Array;
  url: string;
  readonly elements: AudioElementLike[];
}

export function createElementBackend(
  options: ElementBackendOptions = {},
): UiSoundBackend<ElementStatus> {
  const createAudio = options.createAudio ?? defaultCreateAudio;
  const createBlobUrl = options.createBlobUrl ?? defaultCreateBlobUrl;
  const sampleRate = options.sampleRate ?? WAV_SAMPLE_RATE;
  const channels = options.channels ?? 2;
  const poolSize = { ...DEFAULT_POOL, ...options.poolSize };
  let volume: UiSoundVolume = options.volume ?? 'medium';

  let broken = false;
  let urlKind: 'blob' | 'data' | null = null;
  let lastError: string | null = null;
  const loaded = new Set<UiSound>();
  let sounds: Record<UiSound, Clip & { next: number }> | null = null;
  let keepAlive: Clip | null = null;
  let tone: Clip | null = null;

  function urlFor(bytes: Uint8Array): string {
    if (urlKind !== 'data') {
      try {
        const url = createBlobUrl(bytes, WAV_TYPE);
        if (url) {
          urlKind = 'blob';
          return url;
        }
      } catch {
        // fall through to a data URI
      }
    }
    urlKind = 'data';
    return wavDataUri(bytes);
  }

  /** Every clip and its elements switch to data URIs (Blob URLs did not load). */
  function useDataUris(): void {
    if (urlKind === 'data') return;
    urlKind = 'data';
    const clips = [...(sounds ? UI_SOUNDS.map((s) => sounds?.[s]) : []), keepAlive, tone];
    for (const clip of clips) {
      if (!clip) continue;
      clip.url = wavDataUri(clip.bytes);
      for (const el of clip.elements) {
        try {
          el.src = clip.url;
          el.load();
        } catch {
          // stays silent
        }
      }
    }
  }

  function element(clip: Clip, onLoaded?: () => void): AudioElementLike {
    const el = createAudio();
    el.preload = 'auto';
    const ready = (): void => {
      onLoaded?.();
    };
    el.addEventListener('canplaythrough', ready);
    el.addEventListener('loadeddata', ready);
    el.addEventListener('error', () => {
      const code = el.error?.code;
      lastError = `MediaError${code === undefined ? '' : ` ${String(code)}`}`;
      // A Blob URL that cannot be loaded (seen with file:// pages): data URIs.
      if (urlKind === 'blob') useDataUris();
    });
    el.src = clip.url;
    el.load();
    clip.elements.push(el);
    return el;
  }

  function clipOf(samples: Float32Array, keepTiny = false): Clip {
    const bytes = encodeWav(samples, sampleRate, channels, keepTiny);
    return { bytes, url: urlFor(bytes), elements: [] };
  }

  function ensure(): boolean {
    if (sounds) return true;
    if (broken) return false;
    try {
      const created = {} as Record<UiSound, Clip & { next: number }>;
      for (const sound of UI_SOUNDS) {
        const clip = { ...clipOf(renderUiSound(sound, { sampleRate })), next: 0 };
        created[sound] = clip;
        for (let i = 0; i < Math.max(1, poolSize[sound]); i++) {
          element(clip, () => loaded.add(sound));
        }
      }
      sounds = created;
      return true;
    } catch {
      broken = true;
      return false;
    }
  }

  function start(el: AudioElementLike, gain: number, rewind: boolean): void {
    try {
      el.volume = Math.max(0, Math.min(1, gain));
      if (rewind) {
        try {
          el.currentTime = 0;
        } catch {
          // not seekable yet: plays from where it is
        }
      }
      const result = el.play();
      if (result && typeof result.then === 'function') {
        result.then(
          () => {
            lastError = null;
          },
          (error: unknown) => {
            lastError = errorName(error);
          },
        );
      }
    } catch (error) {
      lastError = errorName(error);
    }
  }

  function startKeepAlive(): void {
    try {
      if (!keepAlive) {
        keepAlive = clipOf(renderKeepAlive(sampleRate), true);
        const el = element(keepAlive);
        el.loop = true;
      }
      const el = keepAlive.elements[0];
      if (el?.paused) start(el, 1, false);
    } catch {
      // stays silent
    }
  }

  function pause(clip: Clip | null): void {
    for (const el of clip?.elements ?? []) {
      try {
        el.pause();
      } catch {
        // ignore
      }
    }
  }

  return {
    id: 'element',
    get broken() {
      return broken;
    },
    wake(withKeepAlive) {
      if (!ensure()) return false;
      if (withKeepAlive) startKeepAlive();
      else pause(keepAlive);
      return true;
    },
    sleep() {
      if (sounds) for (const sound of UI_SOUNDS) pause(sounds[sound]);
      pause(keepAlive);
      pause(tone);
    },
    play(sound, gain) {
      if (!ensure() || !sounds) return;
      const clip = sounds[sound];
      const el = clip.elements[clip.next];
      clip.next = (clip.next + 1) % clip.elements.length;
      if (el) start(el, UI_SOUND_VOLUME_GAIN[volume] * Math.min(1, gain), true);
    },
    setVolume(next) {
      volume = next;
    },
    testTone() {
      try {
        tone ??= clipOf(renderTestTone(sampleRate));
        const el = tone.elements[0] ?? element(tone);
        start(el, 1, true);
      } catch {
        // stays silent
      }
    },
    status() {
      const keep = keepAlive?.elements[0];
      return {
        created: sounds !== null,
        broken,
        loaded: loaded.size,
        total: UI_SOUNDS.length,
        urlKind,
        lastError,
        keepAlive: keep !== undefined && !keep.paused,
      };
    },
  };
}
