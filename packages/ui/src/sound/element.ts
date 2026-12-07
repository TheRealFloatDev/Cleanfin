/**
 * Audio-element backend: the sounds are rendered once (`synth.ts`) into WAV
 * files held in memory (Blob URLs; data URIs if Blob URLs do not load, e.g.
 * from `file://`) and played through a pool of `HTMLAudioElement`s – the
 * same media path as video and the theme music, which TVs route to their
 * speakers or soundbar reliably.
 *
 * - `wake()` creates and loads the WHOLE pool at once (`ELEMENT_POOL_SIZE`)
 *   and, with `keepAlive`, starts a looped WAV of noise at about -90 dBFS
 *   that keeps the TV's audio path open.
 * - An element is played once it is usable: `canplaythrough`, `canplay` or
 *   `loadeddata` fired, or `readyState` >= 2 – or, failing all of these,
 *   1.5 s after its `load()` (then `play()` is simply tried, as the version
 *   confirmed on the LG A1 did; a rejection is counted). Until then a tick
 *   stays silent rather than starting a half-loaded element. The keep-alive
 *   and the test tone start the moment their element becomes usable.
 * - `sleep()` (player active, app hidden, sounds off) RELEASES every element:
 *   pause, remove `src`, `load()` – on webOS each element holding a source
 *   may hold one of the few native media pipelines the video needs. The
 *   next `wake()` loads the whole pool again.
 * - An element that reports a media error is released and dropped; it is
 *   created again on the next wake (or right away when switching to data
 *   URIs). The error stays visible in the diagnostics.
 * - The test tone's element plays once it is usable and is released only
 *   after `ended` (plus a margin), at the latest after 10 s.
 *
 * Everything is guarded: failures leave it silent.
 */
import type { ElementClipStatus, ElementStatus, UiSoundBackend } from './backend';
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
  /** `HTMLMediaElement.readyState` (4 = `HAVE_ENOUGH_DATA`). */
  readonly readyState: number;
  readonly error?: { readonly code: number } | null;
  play(): Promise<void> | undefined;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void): void;
}

/**
 * Elements per sound (round-robin, so quick ticks overlap). The size that
 * worked on the LG A1 (webOS 6); the whole pool is created and loaded as
 * soon as the backend wakes – a source set on first use was not ready in
 * time there.
 */
export const ELEMENT_POOL_SIZE: Readonly<Record<UiSound, number>> = {
  move: 4,
  select: 2,
  back: 2,
  blocked: 2,
};

/** An element counts as usable this long after `load()` even without a ready signal. */
export const ELEMENT_USABLE_AFTER_MS = 1500;

/** The test tone's element is released this long after `ended` … */
export const TEST_TONE_RELEASE_AFTER_END_MS = 500;
/** … or at the latest this long after it was asked for. */
export const TEST_TONE_MAX_MS = 10_000;

export interface ElementBackendOptions {
  /** Creates an audio element. Default `new Audio()`. */
  createAudio?: () => AudioElementLike;
  /** Object URL for WAV bytes; `null` = not available (data URIs are used). */
  createBlobUrl?: (bytes: Uint8Array, type: string) => string | null;
  volume?: UiSoundVolume;
  sampleRate?: number;
  /** Channels of the WAVs (the mono signal duplicated). Default 2. */
  channels?: number;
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

type UsableVia = NonNullable<ElementClipStatus['usableVia'][number]>;

/** One element: whether it holds a source, whether that can play, and what it did. */
interface Slot {
  readonly el: AudioElementLike;
  readonly clip: Clip;
  attached: boolean;
  /** Usable since the source was attached, and what said so (`null`: not yet). */
  via: UsableVia | null;
  /** Fail-open: marks it usable 1.5 s after `load()`. */
  timer: ReturnType<typeof setTimeout> | undefined;
  plays: number;
  rejects: number;
  playing: number;
  ended: number;
}

type ClipName = ElementClipStatus['name'];

/** A WAV, its current URL and the elements playing it (`undefined`: not created / dropped). */
interface Clip {
  readonly name: ClipName;
  readonly bytes: Uint8Array;
  url: string;
  readonly slots: (Slot | undefined)[];
  next: number;
  readonly loop: boolean;
}

const HAVE_CURRENT_DATA = 2;

export function createElementBackend(
  options: ElementBackendOptions = {},
): UiSoundBackend<ElementStatus> {
  const createAudio = options.createAudio ?? defaultCreateAudio;
  const createBlobUrl = options.createBlobUrl ?? defaultCreateBlobUrl;
  const sampleRate = options.sampleRate ?? WAV_SAMPLE_RATE;
  const channels = options.channels ?? 2;
  let volume: UiSoundVolume = options.volume ?? 'medium';

  let broken = false;
  let urlKind: 'blob' | 'data' | null = null;
  let lastError: string | null = null;
  let sounds: Record<UiSound, Clip> | null = null;
  let keepAlive: Clip | null = null;
  let tone: Clip | null = null;
  /** The pool is wanted (between `wake()` and `sleep()`). */
  let awake = false;
  let keepAliveWanted = false;
  /** The test tone waits for its element to be ready. */
  let tonePending = false;
  let toneTimer: ReturnType<typeof setTimeout> | undefined;
  /** Keep-alive position at an earlier `status()` and when (to see it advance). */
  let keepAliveLast: { time: number; at: number } | null = null;
  let keepAliveVerdict: boolean | null = null;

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

  function clipOf(name: ClipName, samples: Float32Array, size: number, loop = false): Clip {
    const bytes = encodeWav(samples, sampleRate, channels, loop);
    return {
      name,
      bytes,
      url: urlFor(bytes),
      slots: new Array<Slot | undefined>(size),
      next: 0,
      loop,
    };
  }

  function clearUsable(slot: Slot): void {
    slot.via = null;
    if (slot.timer !== undefined) clearTimeout(slot.timer);
    slot.timer = undefined;
  }

  /** The element can be played now: start what was waiting for it. */
  function markUsable(slot: Slot, via: UsableVia): void {
    if (!slot.attached || slot.via !== null) return;
    if (slot.timer !== undefined) clearTimeout(slot.timer);
    slot.timer = undefined;
    slot.via = via;
    onReady(slot.clip, slot);
  }

  /** Gives the element's media pipeline back: pause, no source, `load()`. */
  function release(slot: Slot): void {
    const wasAttached = slot.attached;
    slot.attached = false;
    clearUsable(slot);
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
    clearUsable(slot);
    slot.el.src = url;
    slot.el.load();
    // Fail-open: no ready signal at all (a TV pipeline may never send one).
    slot.timer = setTimeout(() => {
      slot.timer = undefined;
      markUsable(slot, 'timeout');
    }, ELEMENT_USABLE_AFTER_MS);
  }

  function isReady(slot: Slot | undefined): slot is Slot {
    if (!slot?.attached) return false;
    if (slot.via === null) {
      let state = 0;
      try {
        state = slot.el.readyState;
      } catch {
        // not ready
      }
      if (state >= HAVE_CURRENT_DATA) markUsable(slot, 'readyState');
    }
    return slot.via !== null;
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

  function start(slot: Slot, gain: number, rewind: boolean): void {
    const el = slot.el;
    try {
      el.volume = Math.max(0, Math.min(1, gain));
      if (rewind) {
        try {
          el.currentTime = 0;
        } catch {
          // not seekable: plays from where it is
        }
      }
      const result = el.play();
      if (result && typeof result.then === 'function') {
        result.then(
          () => {
            slot.plays++;
            if (lastError && !lastError.startsWith('MediaError')) lastError = null;
          },
          (error: unknown) => {
            slot.rejects++;
            lastError = errorName(error);
          },
        );
      } else {
        slot.plays++;
      }
    } catch (error) {
      slot.rejects++;
      lastError = errorName(error);
    }
  }

  function releaseClip(clip: Clip | null): void {
    for (const slot of clip?.slots ?? []) if (slot) release(slot);
  }

  function releaseTone(): void {
    if (toneTimer !== undefined) clearTimeout(toneTimer);
    toneTimer = undefined;
    tonePending = false;
    releaseClip(tone);
  }

  function scheduleToneRelease(ms: number): void {
    if (toneTimer !== undefined) clearTimeout(toneTimer);
    toneTimer = setTimeout(releaseTone, ms);
  }

  /** A clip's element can play through: start what was waiting for it. */
  function onReady(clip: Clip, slot: Slot): void {
    if (clip === keepAlive && keepAliveWanted && slot.el.paused) start(slot, 1, false);
    if (clip === tone && tonePending) {
      tonePending = false;
      start(slot, 1, true);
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
      const created: Slot = {
        el,
        clip,
        attached: false,
        via: null,
        timer: undefined,
        plays: 0,
        rejects: 0,
        playing: 0,
        ended: 0,
      };
      for (const type of ['canplaythrough', 'canplay', 'loadeddata'] as const) {
        el.addEventListener(type, () => {
          markUsable(created, type);
        });
      }
      el.addEventListener('playing', () => {
        created.playing++;
      });
      el.addEventListener('ended', () => {
        created.ended++;
        if (clip === tone) scheduleToneRelease(TEST_TONE_RELEASE_AFTER_END_MS);
      });
      el.addEventListener('error', () => {
        // Errors of a released element (no source) are not ours to report.
        if (!created.attached) return;
        const code = el.error?.code;
        lastError =
          code === undefined
            ? 'MediaError'
            : `MediaError ${String(code)} (${MEDIA_ERRORS[code] ?? 'UNKNOWN'})`;
        // Drop it: released now, created again on the next wake.
        release(created);
        if (clip.slots[index] === created) clip.slots[index] = undefined;
        // A Blob URL that cannot be loaded (seen with file:// pages): data
        // URIs, and the dropped element comes back with one right away.
        if (urlKind === 'blob') {
          useDataUris();
          if (awake && clip !== tone) {
            try {
              slotAt(clip, index);
            } catch {
              // stays silent
            }
          }
        }
      });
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
          sound,
          renderUiSound(sound, { sampleRate }),
          Math.max(1, ELEMENT_POOL_SIZE[sound]),
        );
      }
      sounds = created;
      return true;
    } catch {
      broken = true;
      return false;
    }
  }

  function startKeepAlive(): void {
    try {
      keepAlive ??= clipOf('keepAlive', renderKeepAlive(sampleRate), 1, true);
      const slot = slotAt(keepAlive, 0);
      // Not usable yet: `markUsable` starts it.
      if (isReady(slot) && slot.el.paused) start(slot, 1, false);
    } catch {
      // stays silent
    }
  }

  /** Creates and loads every pool element that is missing or released. */
  function loadPool(): void {
    if (!sounds) return;
    try {
      for (const sound of UI_SOUNDS) {
        const clip = sounds[sound];
        for (let i = 0; i < clip.slots.length; i++) slotAt(clip, i);
      }
    } catch {
      // stays silent
    }
  }

  function summary(clip: Clip): ElementClipStatus {
    let plays = 0;
    let rejects = 0;
    let playing = 0;
    let ended = 0;
    const readyStates: number[] = [];
    const usableVia: (UsableVia | null)[] = [];
    for (const slot of clip.slots) {
      if (!slot) {
        readyStates.push(-1);
        usableVia.push(null);
        continue;
      }
      usableVia.push(isReady(slot) ? slot.via : null);
      plays += slot.plays;
      rejects += slot.rejects;
      playing += slot.playing;
      ended += slot.ended;
      let state = -1;
      try {
        if (slot.attached) state = slot.el.readyState;
      } catch {
        // unknown
      }
      readyStates.push(state);
    }
    return { name: clip.name, readyStates, usableVia, plays, rejects, playing, ended };
  }

  return {
    id: 'element',
    get broken() {
      return broken;
    },
    wake(withKeepAlive) {
      if (!ensure() || !sounds) return false;
      awake = true;
      loadPool();
      keepAliveWanted = withKeepAlive;
      if (withKeepAlive) startKeepAlive();
      else releaseClip(keepAlive);
      return !broken;
    },
    sleep() {
      awake = false;
      keepAliveWanted = false;
      for (const clip of allClips()) if (clip !== tone) releaseClip(clip);
      releaseTone();
    },
    play(sound, gain) {
      if (broken || !awake || !sounds) return;
      const clip = sounds[sound];
      const size = clip.slots.length;
      // The next usable element in turn; none usable yet: silent.
      for (let k = 0; k < size; k++) {
        const index = (clip.next + k) % size;
        let slot = clip.slots[index];
        if (!slot?.attached) {
          try {
            slot = slotAt(clip, index); // a dropped element comes back (silent this time)
          } catch {
            continue;
          }
        }
        if (!isReady(slot)) continue;
        clip.next = (index + 1) % size;
        start(slot, UI_SOUND_VOLUME_GAIN[volume] * Math.min(1, gain), true);
        return;
      }
    },
    setVolume(next) {
      volume = next;
    },
    testTone() {
      try {
        tone ??= clipOf('testTone', renderTestTone(sampleRate), 1);
        const slot = slotAt(tone, 0);
        scheduleToneRelease(TEST_TONE_MAX_MS);
        if (isReady(slot)) {
          tonePending = false;
          start(slot, 1, true);
        } else {
          tonePending = true; // `markUsable` starts it
        }
      } catch {
        // stays silent
      }
    },
    status() {
      let attached = 0;
      for (const clip of allClips()) for (const slot of clip.slots) if (slot?.attached) attached++;
      const current = sounds;
      const loaded = current
        ? UI_SOUNDS.filter((s) => current[s].slots.some((slot) => isReady(slot))).length
        : 0;
      const keep = keepAlive?.slots[0];
      const playing = keep !== undefined && keep.attached && !keep.el.paused;
      let advancing: boolean | null = false;
      if (keep && playing) {
        const time = keep.el.currentTime;
        const at = Date.now();
        if (keepAliveLast === null) {
          keepAliveLast = { time, at };
          keepAliveVerdict = null;
        } else if (time !== keepAliveLast.time) {
          keepAliveLast = { time, at };
          keepAliveVerdict = true;
        } else if (at - keepAliveLast.at >= 200) {
          // Readings closer together could fall within one audio callback.
          keepAliveVerdict = false;
        }
        advancing = keepAliveVerdict;
      } else {
        keepAliveLast = null;
        keepAliveVerdict = null;
      }
      return {
        created: sounds !== null,
        broken,
        loaded,
        total: UI_SOUNDS.length,
        attached,
        urlKind,
        lastError,
        keepAlive: playing,
        keepAliveAdvancing: advancing,
        clips: allClips().map(summary),
      };
    },
  };
}
