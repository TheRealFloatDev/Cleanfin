/**
 * Theme music on detail pages: one quiet `<audio>` element for the whole app.
 *
 * A page asks for its song with `play(request)` and gets a ticket; giving the
 * ticket back (`stop(ticket)`) fades the song out. Only the latest request
 * counts – a new one ends the previous at once, so two songs never overlap.
 *
 * States: idle → waiting (rest delay, then the song is looked up) → playing
 * (fade in to the target volume) → fading out → idle. Every failure (no song,
 * network, autoplay refused, media error) ends silently in idle.
 */

/** The part of `HTMLAudioElement` the service uses (injectable for tests). */
export interface ThemeAudio {
  src: string;
  volume: number;
  play(): Promise<void> | undefined;
  pause(): void;
  removeAttribute(name: string): void;
  load(): void;
  addEventListener(type: 'ended' | 'error', listener: () => void): void;
}

export interface ThemeMusicClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface ThemeMusicOptions {
  /** Creates the audio element (once, on first use). Default `new Audio()`. */
  createAudio?: () => ThemeAudio;
  clock?: ThemeMusicClock;
  /** Time the page must be at rest before the song starts. Default 1500 ms. */
  restMs?: number;
  /** Target volume. Default 0.25. */
  volume?: number;
  fadeInMs?: number;
  fadeOutMs?: number;
  /** Volume step interval of the fades. Default 50 ms. */
  stepMs?: number;
}

export interface ThemeMusicRequest {
  /** Looks up the song's URL; `undefined` = the item has none. */
  load(signal: AbortSignal): Promise<string | undefined>;
  /** The song actually started (after the rest delay). */
  onStart?: () => void;
}

export type ThemeMusicState = 'idle' | 'waiting' | 'playing' | 'fadingOut';

export interface ThemeMusicService {
  /** Starts the song of a page after the rest delay; returns the ticket for `stop`. */
  play(request: ThemeMusicRequest): number;
  /** Fades the song of `ticket` out (no-op if a newer request took over). `immediate`: cut. */
  stop(ticket: number, options?: { immediate?: boolean }): void;
  /** Ends whatever plays, at once (the app is hidden, video playback starts). */
  stopAll(): void;
  state(): ThemeMusicState;
}

const defaultClock: ThemeMusicClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
  now: () => Date.now(),
};

export function createThemeMusic(options: ThemeMusicOptions = {}): ThemeMusicService {
  const clock = options.clock ?? defaultClock;
  const restMs = options.restMs ?? 1500;
  const target = options.volume ?? 0.25;
  const fadeInMs = options.fadeInMs ?? 800;
  const fadeOutMs = options.fadeOutMs ?? 500;
  const stepMs = options.stepMs ?? 50;
  const createAudio = options.createAudio ?? ((): ThemeAudio => new Audio());

  let audio: ThemeAudio | null = null;
  let state: ThemeMusicState = 'idle';
  let ticket = 0;
  let timer: unknown = null;
  let abort: AbortController | null = null;

  const element = (): ThemeAudio => {
    if (!audio) {
      const created = createAudio();
      created.addEventListener('ended', () => {
        halt();
      });
      created.addEventListener('error', () => {
        halt();
      });
      audio = created;
    }
    return audio;
  };

  const clearTimer = (): void => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };

  /** Back to idle at once: no timers, no request, element silent and empty. */
  const halt = (): void => {
    clearTimer();
    abort?.abort();
    abort = null;
    if (audio && state !== 'idle' && state !== 'waiting') {
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // Ignore: the element is unusable anyway.
      }
    }
    state = 'idle';
  };

  /** Linear volume ramp; `done` runs at the end unless something else took over. */
  const fade = (from: number, to: number, ms: number, done?: () => void): void => {
    clearTimer();
    const started = clock.now();
    const stepFor = state;
    const step = (): void => {
      if (!audio || state !== stepFor) return;
      const t = ms <= 0 ? 1 : Math.min(1, (clock.now() - started) / ms);
      audio.volume = clamp(from + (to - from) * t);
      if (t < 1) timer = clock.setTimeout(step, stepMs);
      else {
        timer = null;
        done?.();
      }
    };
    step();
  };

  const start = (id: number, url: string, onStart?: () => void): void => {
    if (id !== ticket || state !== 'waiting') return;
    const el = element();
    try {
      el.volume = 0;
      el.src = url;
      state = 'playing';
      const result = el.play();
      if (result) {
        result.catch(() => {
          // Autoplay refused, unsupported format …: silently nothing.
          if (id === ticket) halt();
        });
      }
    } catch {
      halt();
      return;
    }
    onStart?.();
    fade(0, target, fadeInMs);
  };

  return {
    play(request) {
      halt();
      const id = ++ticket;
      state = 'waiting';
      const controller = new AbortController();
      abort = controller;
      timer = clock.setTimeout(() => {
        timer = null;
        let loading: Promise<string | undefined>;
        try {
          loading = request.load(controller.signal);
        } catch {
          if (id === ticket) halt();
          return;
        }
        loading.then(
          (url) => {
            if (id !== ticket || controller.signal.aborted) return;
            if (url) start(id, url, request.onStart);
            else halt();
          },
          () => {
            if (id === ticket) halt();
          },
        );
      }, restMs);
      return id;
    },
    stop(id, stopOptions) {
      if (id !== ticket || state === 'idle') return;
      if (stopOptions?.immediate || state === 'waiting' || !audio) {
        halt();
        return;
      }
      if (state === 'fadingOut') return;
      const from = audio.volume;
      state = 'fadingOut';
      abort = null;
      fade(from, 0, fadeOutMs * (from / target || 0), () => {
        halt();
      });
    },
    stopAll() {
      ticket++;
      halt();
    },
    state: () => state,
  };
}

function clamp(volume: number): number {
  return Math.max(0, Math.min(1, volume));
}

let shared: ThemeMusicService | null = null;

/** The app-wide instance (created on first use). */
export function themeMusic(): ThemeMusicService {
  shared ??= createThemeMusic();
  return shared;
}
