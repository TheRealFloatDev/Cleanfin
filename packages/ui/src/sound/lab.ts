/**
 * Sound lab („Ton-Labor"): ten buttons, each playing a clearly audible 1 s
 * test tone (440 → 660 Hz, about -10 dBFS, the same WAV for every element
 * variant) in exactly one constellation – independent of the sound engines –
 * so that one pass on a TV shows which way of playing audio is heard there.
 *
 * Before every variant the baseline is restored: the engine is torn down
 * (`beforeBaseline`, the app's `enterLab()`), every `AudioContext` is closed
 * and the lab's previous elements are stopped, emptied and removed. Then:
 *
 *  1. `new Audio(blobUrl).play()`
 *  2. the same with a `data:` URI
 *  3. as 1, the element appended to the document
 *  4. `createElement('audio')`, `src`, explicit `load()`, `play()`
 *  5. as 1 after a release cycle on the same element (loaded, then
 *     `removeAttribute('src')` + `load()`, source set again)
 *  6. as 1 while a SUSPENDED `AudioContext` exists
 *  7. as 1 while a RUNNING `AudioContext` exists
 *  8. the tone through WebAudio alone (no audio element)
 *  9. the tone through WebAudio while an audio element plays (keep-alive)
 * 10. as 1 with ten further elements loaded (the engine's pool: 4/2/2/2)
 *
 * Every step is guarded; what the browser reports (`playing`, `ended`, the
 * error name, the context state) is kept per variant for the screen.
 */
import {
  sharedAudioContexts,
  type AudioContextPresence,
  type AudioContextRegistry,
} from './contexts';
import { wavDataUri, type AudioElementLike } from './element';
import { TEST_TONE, UI_SOUNDS, type UiSound } from './specs';
import {
  encodeWav,
  renderKeepAlive,
  renderTestTone,
  renderUiSound,
  WAV_SAMPLE_RATE,
} from './synth';
import {
  defaultAudioContextFactory,
  type AudioContextLike,
  type AudioNodeLike,
  type ScheduledSourceLike,
} from './webaudio';

export const SOUND_LAB_VARIANTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export type SoundLabVariant = (typeof SOUND_LAB_VARIANTS)[number];

/** `preparing`: setting up the constellation; `waiting`: `play()` called, nothing heard of yet. */
export type SoundLabPhase = 'idle' | 'preparing' | 'waiting' | 'playing' | 'ended' | 'error';

export interface SoundLabStatus {
  readonly phase: SoundLabPhase;
  /** `play()` rejection or media error (e.g. `NotAllowedError`, `MediaError 4`). */
  readonly error: string | null;
  /** The variant's own `AudioContext` (6–9): its state, live while it is the current test. */
  readonly context: AudioContextPresence | null;
  /** Variant 9: the playing element's phase. */
  readonly keepAlive: SoundLabPhase | null;
  /** Variant 10: how many of the ten further elements loaded. */
  readonly loaded: number | null;
}

/** The ten further elements of variant 10: the engine's pool. */
export const SOUND_LAB_POOL: Readonly<Record<UiSound, number>> = {
  move: 4,
  select: 2,
  back: 2,
  blocked: 2,
};

export interface SoundLabOptions {
  /** `new Audio(src)`. */
  createAudio?: (src?: string) => AudioElementLike;
  /** `document.createElement('audio')` (variant 4). */
  createElement?: () => AudioElementLike;
  createContext?: () => AudioContextLike | null;
  /** Default `URL.createObjectURL` (`null`: data URIs). */
  createBlobUrl?: (bytes: Uint8Array, type: string) => string | null;
  revokeBlobUrl?: (url: string) => void;
  /** Where variant 3 appends its element. Default `document.body`. */
  container?: () => Pick<Node, 'appendChild' | 'removeChild'> | null;
  /** Shared with the engine, so the baseline closes its contexts too. */
  contexts?: AudioContextRegistry;
  /** Called first in every baseline (the app tears its engine down here). */
  beforeBaseline?: () => void;
  /** Something about a variant changed. */
  onChange?: (variant: SoundLabVariant) => void;
  /** Variants 5, 9 and 10 go on after this long without a ready signal (ms). Default 1500. */
  readyTimeoutMs?: number;
}

export interface SoundLab {
  run(variant: SoundLabVariant): void;
  status(variant: SoundLabVariant): SoundLabStatus;
  /** Restores the baseline (also what every `run()` does first). */
  baseline(): void;
  /** Baseline plus the Blob URLs revoked; the lab can still run afterwards. */
  dispose(): void;
}

const WAV_TYPE = 'audio/wav';

const IDLE: SoundLabStatus = {
  phase: 'idle',
  error: null,
  context: null,
  keepAlive: null,
  loaded: null,
};

function defaultCreateAudio(src?: string): AudioElementLike {
  return src === undefined ? new Audio() : new Audio(src);
}

function defaultCreateElement(): AudioElementLike {
  return document.createElement('audio');
}

function defaultCreateBlobUrl(bytes: Uint8Array, type: string): string | null {
  if (typeof Blob === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
}

function defaultRevokeBlobUrl(url: string): void {
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
}

function defaultContainer(): Pick<Node, 'appendChild' | 'removeChild'> | null {
  return typeof document === 'undefined' ? null : document.body;
}

function errorName(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error) {
    const name = error.name;
    if (typeof name === 'string' && name) return name;
  }
  return 'Error';
}

/** Calls `next` once the promise-like settles (at once without one, at the latest after `ms`). */
function settle(result: unknown, ms: number, next: () => void): void {
  let done = false;
  const go = (): void => {
    if (done) return;
    done = true;
    next();
  };
  if (result && typeof (result as Promise<unknown>).then === 'function') {
    (result as Promise<unknown>).then(go, go);
    setTimeout(go, ms);
  } else go();
}

interface LabElement {
  readonly el: AudioElementLike;
  inDocument: boolean;
}

export function createSoundLab(options: SoundLabOptions = {}): SoundLab {
  const contexts = options.contexts ?? sharedAudioContexts;
  const createContext = contexts.factory(options.createContext ?? defaultAudioContextFactory);
  const createAudio = options.createAudio ?? defaultCreateAudio;
  const createElement = options.createElement ?? defaultCreateElement;
  const createBlobUrl = options.createBlobUrl ?? defaultCreateBlobUrl;
  const revokeBlobUrl = options.revokeBlobUrl ?? defaultRevokeBlobUrl;
  const container = options.container ?? defaultContainer;
  const readyMs = options.readyTimeoutMs ?? 1500;

  const statuses = new Map<SoundLabVariant, SoundLabStatus>();
  const urls = new Map<string, string>();
  const blobUrls: string[] = [];
  let elements: LabElement[] = [];
  let voices: ScheduledSourceLike[] = [];
  let nodes: AudioNodeLike[] = [];
  let ctx: AudioContextLike | null = null;
  let current: SoundLabVariant | null = null;
  /** Bumped by every baseline: callbacks of an earlier run do nothing. */
  let generation = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  function later(ms: number, fn: () => void): void {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  }

  function update(variant: SoundLabVariant, patch: Partial<SoundLabStatus>): void {
    statuses.set(variant, { ...(statuses.get(variant) ?? IDLE), ...patch });
    options.onChange?.(variant);
  }

  /** A WAV's URL: a Blob URL (created once), or its data URI (`data` or no Blob URLs). */
  function url(key: string, samples: () => Float32Array, data = false, loop = false): string {
    const id = `${key}${data ? ':data' : ''}`;
    const known = urls.get(id);
    if (known) return known;
    const bytes = encodeWav(samples(), WAV_SAMPLE_RATE, 2, loop);
    let made: string | null = null;
    if (!data) {
      try {
        made = createBlobUrl(bytes, WAV_TYPE);
      } catch {
        made = null;
      }
      if (made) blobUrls.push(made);
    }
    const result = made ?? wavDataUri(bytes);
    urls.set(id, result);
    return result;
  }

  const toneUrl = (data = false): string =>
    url('tone', () => renderTestTone(WAV_SAMPLE_RATE), data);

  function track(el: AudioElementLike): AudioElementLike {
    elements.push({ el, inDocument: false });
    return el;
  }

  /** Follows the tested element: `playing`, `ended`, media errors. */
  function watch(
    el: AudioElementLike,
    gen: number,
    report: (patch: Partial<SoundLabStatus>) => void,
  ): void {
    el.addEventListener('playing', () => {
      if (gen === generation) report({ phase: 'playing' });
    });
    el.addEventListener('ended', () => {
      if (gen === generation) report({ phase: 'ended' });
    });
    el.addEventListener('error', () => {
      if (gen !== generation) return;
      const code = el.error?.code;
      report({
        phase: 'error',
        error: `MediaError${code === undefined ? '' : ` ${String(code)}`}`,
      });
    });
  }

  function play(
    el: AudioElementLike,
    gen: number,
    report: (patch: Partial<SoundLabStatus>) => void,
  ): void {
    try {
      el.volume = 1;
      report({ phase: 'waiting' });
      const result = el.play();
      if (result && typeof result.then === 'function') {
        result.then(
          () => undefined,
          (error: unknown) => {
            if (gen === generation) report({ phase: 'error', error: errorName(error) });
          },
        );
      }
    } catch (error) {
      report({ phase: 'error', error: errorName(error) });
    }
  }

  /** The tested element of most variants: `new Audio(blobUrl)`, watched, played. */
  function playSimple(variant: SoundLabVariant, gen: number, source = toneUrl()): AudioElementLike {
    const report = (patch: Partial<SoundLabStatus>): void => {
      update(variant, patch);
    };
    const el = track(createAudio(source));
    watch(el, gen, report);
    play(el, gen, report);
    return el;
  }

  /** Calls `next` once the element can play (or after `readyMs`). */
  function whenReady(el: AudioElementLike, gen: number, next: () => void): void {
    let done = false;
    const go = (): void => {
      if (done || gen !== generation) return;
      done = true;
      next();
    };
    el.addEventListener('canplaythrough', go);
    el.addEventListener('loadeddata', go);
    later(readyMs, go);
  }

  function newContext(variant: SoundLabVariant): AudioContextLike | null {
    let created: AudioContextLike | null;
    try {
      created = createContext();
    } catch (error) {
      update(variant, { phase: 'error', error: errorName(error) });
      return null;
    }
    if (!created) {
      update(variant, { phase: 'error', error: 'NoAudioContext' });
      return null;
    }
    ctx = created;
    return created;
  }

  /** The 1 s test tone through WebAudio, straight to the output. */
  function webTone(c: AudioContextLike, variant: SoundLabVariant, gen: number): void {
    try {
      const { from, to, glide, peak, attack, duration, release } = TEST_TONE;
      const t = c.currentTime + 0.01;
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(from, t);
      osc.frequency.exponentialRampToValueAtTime(to, t + glide);
      const amp = c.createGain();
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(peak, t + attack);
      amp.gain.setValueAtTime(peak, t + duration - release);
      amp.gain.linearRampToValueAtTime(0, t + duration);
      osc.connect(amp);
      amp.connect(c.destination);
      osc.onended = () => {
        if (gen === generation) update(variant, { phase: 'ended' });
      };
      voices.push(osc);
      nodes.push(osc, amp);
      osc.start(t);
      osc.stop(t + duration + 0.02);
      update(variant, { phase: 'playing' });
    } catch (error) {
      update(variant, { phase: 'error', error: errorName(error) });
    }
  }

  function baseline(): void {
    generation += 1;
    // The finished variant keeps the context state it had (read before
    // anything below closes it).
    if (current !== null && ctx) {
      let state: string;
      try {
        state = ctx.state;
      } catch {
        state = 'closed';
      }
      statuses.set(current, { ...(statuses.get(current) ?? IDLE), context: state });
    }
    current = null;
    try {
      options.beforeBaseline?.();
    } catch {
      // the lab still runs
    }
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const voice of voices) {
      try {
        voice.onended = null;
        voice.stop(0);
      } catch {
        // not started / stopped
      }
    }
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // already
      }
    }
    voices = [];
    nodes = [];
    for (const item of elements) {
      const el = item.el;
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
      if (item.inDocument) {
        try {
          container()?.removeChild(el as unknown as Node);
        } catch {
          // gone
        }
      }
    }
    elements = [];
    ctx = null;
    contexts.closeAll();
  }

  function run(variant: SoundLabVariant): void {
    baseline();
    const gen = generation;
    current = variant;
    statuses.set(variant, { ...IDLE, phase: 'preparing' });
    options.onChange?.(variant);
    const report = (patch: Partial<SoundLabStatus>): void => {
      update(variant, patch);
    };
    try {
      switch (variant) {
        case 1:
          playSimple(variant, gen);
          break;
        case 2:
          playSimple(variant, gen, toneUrl(true));
          break;
        case 3: {
          const el = track(createAudio(toneUrl()));
          const item = elements[elements.length - 1];
          const parent = container();
          if (parent && item) {
            parent.appendChild(el as unknown as Node);
            item.inDocument = true;
          }
          watch(el, gen, report);
          play(el, gen, report);
          break;
        }
        case 4: {
          const el = track(createElement());
          watch(el, gen, report);
          el.src = toneUrl();
          el.load();
          play(el, gen, report);
          break;
        }
        case 5: {
          const source = toneUrl();
          const el = track(createAudio(source));
          watch(el, gen, report);
          whenReady(el, gen, () => {
            try {
              el.removeAttribute('src');
              el.load();
              el.src = source;
            } catch (error) {
              report({ phase: 'error', error: errorName(error) });
              return;
            }
            play(el, gen, report);
          });
          break;
        }
        case 6: {
          const c = newContext(variant);
          if (!c) break;
          settle(c.suspend(), readyMs, () => {
            if (gen === generation) playSimple(variant, gen);
          });
          break;
        }
        case 7: {
          const c = newContext(variant);
          if (!c) break;
          settle(c.resume(), readyMs, () => {
            if (gen === generation) playSimple(variant, gen);
          });
          break;
        }
        case 8: {
          const c = newContext(variant);
          if (!c) break;
          settle(c.resume(), readyMs, () => {
            if (gen === generation) webTone(c, variant, gen);
          });
          break;
        }
        case 9: {
          const keep = track(
            createAudio(url('keepAlive', () => renderKeepAlive(WAV_SAMPLE_RATE), false, true)),
          );
          keep.loop = true;
          const keepReport = (patch: Partial<SoundLabStatus>): void => {
            if (patch.phase) update(variant, { keepAlive: patch.phase });
            if (patch.error) update(variant, { error: patch.error });
          };
          watch(keep, gen, keepReport);
          let started = false;
          const startTone = (): void => {
            if (started || gen !== generation) return;
            started = true;
            const c = newContext(variant);
            if (!c) return;
            settle(c.resume(), readyMs, () => {
              if (gen === generation) webTone(c, variant, gen);
            });
          };
          keep.addEventListener('playing', startTone);
          later(readyMs, startTone);
          play(keep, gen, keepReport);
          break;
        }
        case 10: {
          let loaded = 0;
          const total = UI_SOUNDS.reduce((sum, sound) => sum + SOUND_LAB_POOL[sound], 0);
          report({ loaded: 0 });
          let started = false;
          const startTone = (): void => {
            if (started || gen !== generation) return;
            started = true;
            playSimple(variant, gen);
          };
          for (const sound of UI_SOUNDS) {
            const source = url(sound, () => renderUiSound(sound, { sampleRate: WAV_SAMPLE_RATE }));
            for (let i = 0; i < SOUND_LAB_POOL[sound]; i++) {
              // As the engine loads its pool: element, preload, source, load().
              const el = track(createAudio());
              el.preload = 'auto';
              let counted = false;
              const count = (): void => {
                if (counted || gen !== generation) return;
                counted = true;
                loaded += 1;
                report({ loaded });
                if (loaded === total) startTone();
              };
              el.addEventListener('canplaythrough', count);
              el.addEventListener('loadeddata', count);
              el.src = source;
              el.load();
            }
          }
          later(readyMs, startTone);
          break;
        }
      }
    } catch (error) {
      report({ phase: 'error', error: errorName(error) });
    }
  }

  return {
    run,
    baseline,
    status(variant) {
      const status = statuses.get(variant) ?? IDLE;
      if (variant === current && ctx) {
        let state: string;
        try {
          state = ctx.state;
        } catch {
          state = 'closed';
        }
        return { ...status, context: state };
      }
      return status;
    },
    dispose() {
      baseline();
      for (const blob of blobUrls) revokeBlobUrl(blob);
      blobUrls.length = 0;
      urls.clear();
    },
  };
}
