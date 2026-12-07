/**
 * Audio-element backend: the sounds are rendered once (`synth.ts`) into WAV
 * files held in memory (Blob URLs; data URIs if Blob URLs do not load, e.g.
 * from `file://`) and played through `HTMLAudioElement`s – the same media
 * path as video and the theme music, which TVs route to their speakers or
 * soundbar reliably.
 *
 * On webOS every `<audio>`/`<video>` that holds a source may hold one of the
 * few native media pipelines – even paused. So the backend is frugal:
 * - Footprint per platform (`configure`): in a browser a round-robin pool
 *   per sound, preloaded on wake (quick ticks overlap); on TVs ONE element
 *   per sound, created and loaded on first use (a quick tick restarts the
 *   previous one). Plus the keep-alive element while awake.
 * - `sleep()` (player active, app hidden, sounds off) RELEASES every element:
 *   pause, remove `src`, `load()` – the pipeline is given back, not just
 *   paused. Sources are attached again lazily on the next use.
 * - An element that reports a media error is released and dropped; it is
 *   recreated on the next use. The error stays visible in the diagnostics.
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
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void): void;
}

/** How many elements the backend may hold, and when they load. */
export interface ElementFootprint {
  /** Elements per sound (round-robin). */
  readonly poolSize: Readonly<Record<UiSound, number>>;
  /** Load every pool element on wake (`true`) or each one on its first use. */
  readonly preload: boolean;
}

/** Browser: overlapping ticks, everything preloaded. */
export const BROWSER_FOOTPRINT: ElementFootprint = {
  poolSize: { move: 4, select: 2, back: 2, blocked: 2 },
  preload: true,
};
/** webOS / Tizen: one element per sound, loaded on first use (few media pipelines). */
export const TV_FOOTPRINT: ElementFootprint = {
  poolSize: { move: 1, select: 1, back: 1, blocked: 1 },
  preload: false,
};

export interface ElementBackendOptions {
  /** Creates an audio element. Default `new Audio()`. */
  createAudio?: () => AudioElementLike;
  /** Object URL for WAV bytes; `null` = not available (data URIs are used). */
  createBlobUrl?: (bytes: Uint8Array, type: string) => string | null;
  volume?: UiSoundVolume;
  /** Default `BROWSER_FOOTPRINT`. */
  footprint?: ElementFootprint;
  sampleRate?: number;
  /** Channels of the WAVs (the mono signal duplicated). Default 2. */
  channels?: number;
}

export interface ElementBackend extends UiSoundBackend<ElementStatus> {
  /** Changes the footprint; every element is released and dropped first. */
  configure(footprint: ElementFootprint): void;
}

const WAV_TYPE = 'audio/wav';
const MEDIA_ERRORS: Readonly<Record<number, string>> = {
  1: 'ABORTED',
  2: 'NETWORK',
  3: 'DECODE',
  4: 'SRC_NOT_SUPPORTED',
};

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

/** One element and whether it currently holds a source. */
interface Slot {
  readonly el: AudioElementLike;
  attached: boolean;
  loaded: boolean;
}

/** A WAV, its current URL and the elements playing it (`undefined`: not created / dropped). */
interface Clip {
  readonly bytes: Uint8Array;
  url: string;
  slots: (Slot | undefined)[];
  next: number;
  readonly loop: boolean;
}

export function createElementBackend(options: ElementBackendOptions = {}): ElementBackend {
  const createAudio = options.createAudio ?? defaultCreateAudio;
  const createBlobUrl = options.createBlobUrl ?? defaultCreateBlobUrl;
  const sampleRate = options.sampleRate ?? WAV_SAMPLE_RATE;
  const channels = options.channels ?? 2;
  let footprint = options.footprint ?? BROWSER_FOOTPRINT;
  let volume: UiSoundVolume = options.volume ?? 'medium';

  let broken = false;
  let urlKind: 'blob' | 'data' | null = null;
  let lastError: string | null = null;
  let sounds: Record<UiSound, Clip> | null = null;
  let keepAlive: Clip | null = null;
  let tone: Clip | null = null;

  const allClips = (): Clip[] => {
    const current = sounds;
    const list: Clip[] = current ? UI_SOUNDS.map((s) => current[s]) : [];
    if (keepAlive) list.push(keepAlive);
    if (tone) list.push(tone);
    return list;
  };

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

  function clipOf(samples: Float32Array, size: number, loop = false): Clip {
    const bytes = encodeWav(samples, sampleRate, channels, loop);
    return { bytes, url: urlFor(bytes), slots: new Array<Slot | undefined>(size), next: 0, loop };
  }

  /** Gives the element's media pipeline back: pause, no source, `load()`. */
  function release(slot: Slot): void {
    const wasAttached = slot.attached;
    slot.attached = false;
    slot.loaded = false;
    if (!wasAttached) return;
    try {
      slot.el.pause();
      slot.el.removeAttribute('src');
      slot.el.load();
    } catch {
      // unusable anyway
    }
  }

  function attach(slot: Slot, url: string): void {
    if (slot.attached && slot.el.src === url) return;
    slot.attached = true;
    slot.loaded = false;
    slot.el.src = url;
    slot.el.load();
  }

  /** Every clip switches to data URIs (Blob URLs did not load); attached elements follow. */
  function useDataUris(): void {
    if (urlKind === 'data') return;
    urlKind = 'data';
    for (const clip of allClips()) {
      clip.url = wavDataUri(clip.bytes);
      for (const slot of clip.slots) {
        if (!slot?.attached) continue;
        try {
          attach(slot, clip.url);
        } catch {
          // stays silent
        }
      }
    }
  }

  /** The element at `index` of `clip`, created and given its source if needed. */
  function slotAt(clip: Clip, index: number): Slot {
    let slot = clip.slots[index];
    if (!slot) {
      let el: AudioElementLike;
      try {
        el = createAudio();
      } catch (error) {
        broken = true; // no audio elements here
        throw error;
      }
      el.preload = 'auto';
      el.loop = clip.loop;
      const created: Slot = { el, attached: false, loaded: false };
      const ready = (): void => {
        if (created.attached) created.loaded = true;
      };
      el.addEventListener('canplaythrough', ready);
      el.addEventListener('loadeddata', ready);
      el.addEventListener('error', () => {
        // Errors of a released element (no source) are not ours to report.
        if (!created.attached) return;
        const code = el.error?.code;
        lastError =
          code === undefined
            ? 'MediaError'
            : `MediaError ${String(code)} (${MEDIA_ERRORS[code] ?? 'UNKNOWN'})`;
        // Drop it: released now, recreated on the next use.
        release(created);
        if (clip.slots[index] === created) clip.slots[index] = undefined;
        // A Blob URL that cannot be loaded (seen with file:// pages): data URIs.
        if (urlKind === 'blob') useDataUris();
      });
      if (clip === tone) {
        el.addEventListener('ended', () => {
          release(created);
        });
      }
      clip.slots[index] = created;
      slot = created;
    }
    attach(slot, clip.url);
    return slot;
  }

  function ensure(): boolean {
    if (sounds) return true;
    if (broken) return false;
    try {
      const created = {} as Record<UiSound, Clip>;
      for (const sound of UI_SOUNDS) {
        created[sound] = clipOf(
          renderUiSound(sound, { sampleRate }),
          Math.max(1, footprint.poolSize[sound]),
        );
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
            if (lastError && !lastError.startsWith('MediaError')) lastError = null;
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
      keepAlive ??= clipOf(renderKeepAlive(sampleRate), 1, true);
      const slot = slotAt(keepAlive, 0);
      if (slot.el.paused) start(slot.el, 1, false);
    } catch {
      // stays silent
    }
  }

  function releaseClip(clip: Clip | null): void {
    for (const slot of clip?.slots ?? []) if (slot) release(slot);
  }

  function releaseAll(): void {
    for (const clip of allClips()) releaseClip(clip);
  }

  return {
    id: 'element',
    get broken() {
      return broken;
    },
    configure(next) {
      if (next === footprint) return;
      releaseAll();
      footprint = next;
      if (sounds) {
        for (const sound of UI_SOUNDS) {
          const clip = sounds[sound];
          clip.slots = new Array<Slot | undefined>(Math.max(1, next.poolSize[sound]));
          clip.next = 0;
        }
      }
    },
    wake(withKeepAlive) {
      if (!ensure() || !sounds) return false;
      if (footprint.preload) {
        try {
          for (const sound of UI_SOUNDS) {
            const clip = sounds[sound];
            for (let i = 0; i < clip.slots.length; i++) slotAt(clip, i);
          }
        } catch {
          // stays silent
        }
      }
      if (withKeepAlive) startKeepAlive();
      else releaseClip(keepAlive);
      return !broken;
    },
    sleep: releaseAll,
    play(sound, gain) {
      if (broken || !ensure() || !sounds) return;
      const clip = sounds[sound];
      const index = clip.next;
      clip.next = (clip.next + 1) % clip.slots.length;
      try {
        const slot = slotAt(clip, index);
        start(slot.el, UI_SOUND_VOLUME_GAIN[volume] * Math.min(1, gain), true);
      } catch {
        // stays silent
      }
    },
    setVolume(next) {
      volume = next;
    },
    testTone() {
      try {
        tone ??= clipOf(renderTestTone(sampleRate), 1);
        start(slotAt(tone, 0).el, 1, true);
      } catch {
        // stays silent
      }
    },
    status() {
      let attached = 0;
      for (const clip of allClips()) for (const slot of clip.slots) if (slot?.attached) attached++;
      const loaded = sounds
        ? UI_SOUNDS.filter((s) => sounds?.[s].slots.some((slot) => slot?.loaded)).length
        : 0;
      const keep = keepAlive?.slots[0];
      return {
        created: sounds !== null,
        broken,
        loaded,
        total: UI_SOUNDS.length,
        attached,
        urlKind,
        lastError,
        keepAlive: keep !== undefined && keep.attached && !keep.el.paused,
      };
    },
  };
}
