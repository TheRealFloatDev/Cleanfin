/**
 * UI sounds: four short navigation sounds synthesised with WebAudio (no audio
 * files). One lazily created `AudioContext` mixes them with very low latency.
 *
 * Every voice is a sine/triangle partial (optionally with a pitch glide) under
 * a click-free envelope – a 2–4 ms linear attack, then an exponential decay to
 * -80 dB – plus, for the tick-like sounds, a few milliseconds of band-passed
 * noise as a soft transient. Everything runs through a master gain (volume)
 * and a gentle low-pass that takes the edge off on bright TV speakers.
 *
 * Only APIs that Chromium 68 (webOS 5/6, Tizen) has: factory methods
 * (`createGain`, …), `AudioParam` automation, `webkitAudioContext` fallback.
 * Every call is guarded: without WebAudio (or when it throws) the engine is
 * silent, never broken.
 */

export type UiSound = 'move' | 'select' | 'back' | 'blocked';
export type UiSoundVolume = 'low' | 'medium' | 'high';

export const UI_SOUND_VOLUMES: readonly UiSoundVolume[] = ['low', 'medium', 'high'];

/** Master gain per volume step (the sounds' own peaks are already modest). */
export const UI_SOUND_VOLUME_GAIN: Readonly<Record<UiSoundVolume, number>> = {
  low: 0.35,
  medium: 0.6,
  high: 1,
};

// ---- the subset of WebAudio the engine uses (fakes implement just this) ----

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
  exponentialRampToValueAtTime(value: number, time: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: 'lowpass' | 'highpass' | 'bandpass';
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface ScheduledSourceLike extends AudioNodeLike {
  start(when: number): void;
  stop(when: number): void;
  onended: (() => void) | null;
}

export interface OscillatorNodeLike extends ScheduledSourceLike {
  type: 'sine' | 'triangle';
  readonly frequency: AudioParamLike;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends ScheduledSourceLike {
  buffer: AudioBufferLike | null;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly state: string;
  readonly destination: AudioNodeLike;
  createGain(): GainNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  resume(): unknown;
  suspend(): unknown;
}

// ---- sound design ----

/** One oscillator with its envelope. Times in seconds. */
interface Tone {
  readonly wave: 'sine' | 'triangle';
  /** Start frequency (Hz) and, optionally, where it glides to (exponentially). */
  readonly from: number;
  readonly to?: number;
  readonly glide?: number;
  /** Peak gain (before volume). */
  readonly peak: number;
  readonly attack: number;
  /** Exponential decay from the peak to -80 dB. */
  readonly decay: number;
  /** Optional low-pass on this partial (muffles a triangle into a thud). */
  readonly lowpass?: number;
}

/** A burst of filtered noise: the soft "t" at the start of a tick. */
interface Transient {
  readonly filter: 'bandpass' | 'lowpass';
  readonly frequency: number;
  readonly q: number;
  readonly peak: number;
  readonly decay: number;
}

interface SoundSpec {
  readonly partials: readonly Tone[];
  readonly transient?: Transient;
}

/**
 * The four sounds. Kept short and soft so they stay pleasant when repeated
 * quickly; pitches avoid the region below ~200 Hz that TV speakers cannot
 * reproduce, and the region above ~5 kHz that sounds shrill on them.
 */
export const UI_SOUND_SPECS: Readonly<Record<UiSound, SoundSpec>> = {
  // ≈ 40 ms: a soft, rounded tick – a short high sine that drops slightly in
  // pitch, with a 10 ms breath of band-passed noise for definition.
  move: {
    partials: [
      { wave: 'sine', from: 1480, to: 1240, glide: 0.035, peak: 0.16, attack: 0.002, decay: 0.05 },
    ],
    transient: { filter: 'bandpass', frequency: 3800, q: 0.9, peak: 0.05, decay: 0.01 },
  },
  // ≈ 120 ms: a fuller blip – fundamental and a quieter fifth above it that
  // fades sooner, with a tiny upward bloom of the pitch.
  select: {
    partials: [
      { wave: 'sine', from: 840, to: 880, glide: 0.014, peak: 0.13, attack: 0.003, decay: 0.12 },
      { wave: 'sine', from: 1260, to: 1320, glide: 0.014, peak: 0.05, attack: 0.003, decay: 0.07 },
    ],
    transient: { filter: 'bandpass', frequency: 3200, q: 1, peak: 0.03, decay: 0.008 },
  },
  // ≈ 130 ms: a soft tone falling a fifth (660 → 440 Hz), with a faint octave
  // on top for presence on small speakers.
  back: {
    partials: [
      { wave: 'sine', from: 660, to: 440, glide: 0.09, peak: 0.13, attack: 0.004, decay: 0.125 },
      { wave: 'sine', from: 1320, to: 880, glide: 0.09, peak: 0.022, attack: 0.004, decay: 0.06 },
    ],
  },
  // ≈ 90 ms: a dull, muted thud – a low-passed triangle sagging in pitch and
  // a short low noise thump. Felt more than heard.
  blocked: {
    partials: [
      {
        wave: 'triangle',
        from: 230,
        to: 165,
        glide: 0.06,
        peak: 0.2,
        attack: 0.003,
        decay: 0.085,
        lowpass: 700,
      },
    ],
    transient: { filter: 'lowpass', frequency: 520, q: 0.7, peak: 0.08, decay: 0.022 },
  },
};

/** Sounds start this far ahead of `currentTime`, so the attack is never cut. */
const LOOKAHEAD = 0.004;
/** -80 dB: the end of every exponential decay (exponential ramps cannot reach 0). */
const FLOOR = 0.0001;
/** Gentle low-pass on the master bus. */
const MASTER_LOWPASS_HZ = 7000;
/** The same sound again within this time (ms) is dropped (e.g. a preview and its key). */
const DEDUPE_MS = 40;

export interface UiSoundEngineOptions {
  /**
   * Creates the context (tests inject a fake). Default: `AudioContext` or
   * `webkitAudioContext` of `window`; `null` = no WebAudio.
   */
  createContext?: () => AudioContextLike | null;
  /** Default `false`: no context is ever created while disabled. */
  enabled?: boolean;
  volume?: UiSoundVolume;
  /**
   * Suspend the context after this long without sounds (ms), so an idle app
   * does not keep the TV's audio output busy. Default 10000.
   */
  idleSuspendMs?: number;
  /** Clock for de-duplication (ms). Default `Date.now`. */
  now?: () => number;
  /** Noise source. Default `Math.random`. */
  random?: () => number;
}

export interface UiSoundEngine {
  /** Plays a sound; `gain` scales it (0…1, e.g. quieter on key repeat). */
  play(sound: UiSound, gain?: number): void;
  /**
   * Call on a key press (a user gesture): creates the context if enabled and
   * resumes it if it was suspended, so the following sound is not delayed.
   */
  resume(): void;
  /**
   * Suspends the context (also one whose `resume()` is still pending: the
   * suspend follows once it settled).
   */
  suspend(): void;
  /**
   * While muted (e.g. the player is active) nothing plays: sounds already
   * scheduled are stopped, the context is suspended, `play()` and
   * `resume()` do nothing.
   */
  setMuted(muted: boolean): void;
  readonly muted: boolean;
  setEnabled(enabled: boolean): void;
  setVolume(volume: UiSoundVolume): void;
  readonly enabled: boolean;
  readonly volume: UiSoundVolume;
  /** Stops timers and suspends the context. */
  dispose(): void;
}

type ContextConstructor = new () => AudioContextLike;

/** `AudioContext` / `webkitAudioContext` of the current window, if any. */
export function defaultAudioContextFactory(): AudioContextLike | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: ContextConstructor;
    webkitAudioContext?: ContextConstructor;
  };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  return Ctor ? new Ctor() : null;
}

export function createUiSoundEngine(options: UiSoundEngineOptions = {}): UiSoundEngine {
  const createContext = options.createContext ?? defaultAudioContextFactory;
  const idleSuspendMs = options.idleSuspendMs ?? 10000;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  let enabled = options.enabled === true;
  let volume: UiSoundVolume = options.volume ?? 'medium';

  let ctx: AudioContextLike | null = null;
  /** WebAudio is missing or failed: stay silent for good. */
  let broken = false;
  let master: GainNodeLike | null = null;
  let noise: AudioBufferLike | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const lastPlayed: Partial<Record<UiSound, number>> = {};
  let muted = false;
  /**
   * The state the context should be in. `ctx.state` lags behind: it stays
   * `suspended` until a `resume()` promise settles, so decisions use this.
   */
  let wanted: 'running' | 'suspended' = 'suspended';
  /** A `resume()` / `suspend()` of the context is in flight (for `opFor`). */
  let busy = false;
  let opFor: 'running' | 'suspended' = 'suspended';
  /** Sources started and not ended yet, with their release (silenced when muted). */
  const voices = new Map<ScheduledSourceLike, () => void>();

  function context(): AudioContextLike | null {
    if (ctx || broken || !enabled) return ctx;
    try {
      const created = createContext();
      if (!created) {
        broken = true;
        return null;
      }
      const bus = created.createGain();
      bus.gain.value = UI_SOUND_VOLUME_GAIN[volume];
      const tone = created.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = MASTER_LOWPASS_HZ;
      tone.Q.value = 0.5;
      bus.connect(tone);
      tone.connect(created.destination);
      ctx = created;
      master = bus;
    } catch {
      broken = true;
      ctx = null;
      master = null;
    }
    return ctx;
  }

  function noiseBuffer(c: AudioContextLike): AudioBufferLike {
    if (!noise) {
      const length = Math.max(1, Math.round(c.sampleRate * 0.05));
      noise = c.createBuffer(1, length, c.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = random() * 2 - 1;
    }
    return noise;
  }

  /** Click-free envelope: 0 → peak (linear) → -80 dB (exponential) → 0. */
  function envelope(param: AudioParamLike, t: number, peak: number, attack: number, decay: number) {
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + attack);
    param.exponentialRampToValueAtTime(FLOOR, t + attack + decay);
    param.setValueAtTime(0, t + attack + decay + 0.001);
  }

  /** Tracks a started voice; `onended` (or muting) disconnects its nodes. */
  function track(source: ScheduledSourceLike, nodes: AudioNodeLike[]): void {
    const free = (): void => {
      voices.delete(source);
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          // already disconnected
        }
      }
    };
    voices.set(source, free);
    source.onended = free;
  }

  /** Stops and disconnects every voice (scheduled ones would play on the next resume). */
  function silence(): void {
    for (const [source, free] of [...voices]) {
      try {
        source.stop(0);
      } catch {
        // not started / already stopped
      }
      free();
    }
  }

  function playPartial(c: AudioContextLike, bus: AudioNodeLike, p: Tone, t: number, gain: number) {
    const osc = c.createOscillator();
    osc.type = p.wave;
    osc.frequency.setValueAtTime(p.from, t);
    if (p.to !== undefined && p.glide !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(p.to, t + p.glide);
    }
    const amp = c.createGain();
    envelope(amp.gain, t, p.peak * gain, p.attack, p.decay);
    osc.connect(amp);
    const nodes: AudioNodeLike[] = [osc, amp];
    if (p.lowpass !== undefined) {
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = p.lowpass;
      filter.Q.value = 0.7;
      amp.connect(filter);
      filter.connect(bus);
      nodes.push(filter);
    } else {
      amp.connect(bus);
    }
    track(osc, nodes);
    osc.start(t);
    osc.stop(t + p.attack + p.decay + 0.02);
  }

  function playTransient(
    c: AudioContextLike,
    bus: AudioNodeLike,
    tr: Transient,
    t: number,
    gain: number,
  ) {
    const source = c.createBufferSource();
    source.buffer = noiseBuffer(c);
    const filter = c.createBiquadFilter();
    filter.type = tr.filter;
    filter.frequency.value = tr.frequency;
    filter.Q.value = tr.q;
    const amp = c.createGain();
    envelope(amp.gain, t, tr.peak * gain, 0.001, tr.decay);
    source.connect(filter);
    filter.connect(amp);
    amp.connect(bus);
    track(source, [source, filter, amp]);
    source.start(t);
    source.stop(t + tr.decay + 0.01);
  }

  function armIdle(): void {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      suspend();
    }, idleSuspendMs);
  }

  /**
   * Moves the context towards `wanted`, one `resume()` / `suspend()` at a
   * time: a change of mind while one is in flight is applied once it settled.
   */
  function sync(): void {
    const c = ctx;
    if (!c || busy) return;
    const target = wanted;
    let result: unknown;
    try {
      if (target === 'running' && c.state !== 'running' && c.state !== 'closed') {
        result = c.resume();
      } else if (target === 'suspended' && c.state === 'running') {
        result = c.suspend();
      } else {
        return;
      }
    } catch {
      return; // stays as it is: sounds simply do not play
    }
    if (!result || typeof (result as Promise<unknown>).then !== 'function') return;
    busy = true;
    opFor = target;
    const done = (): void => {
      busy = false;
      if (wanted !== opFor) sync();
    };
    (result as Promise<unknown>).then(done, done);
  }

  function resume(): void {
    if (muted) return;
    const c = context();
    if (!c) return;
    wanted = 'running';
    sync();
    armIdle();
  }

  function suspend(): void {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = undefined;
    wanted = 'suspended';
    sync();
  }

  return {
    play(sound, gain = 1) {
      // Checked when the sound is scheduled: nothing plays while muted.
      if (!enabled || muted || gain <= 0) return;
      const time = now();
      const last = lastPlayed[sound];
      if (last !== undefined && time - last >= 0 && time - last < DEDUPE_MS) return;
      const c = context();
      const bus = master;
      if (!c || !bus) return;
      lastPlayed[sound] = time;
      wanted = 'running';
      sync();
      try {
        const spec = UI_SOUND_SPECS[sound];
        const t = c.currentTime + LOOKAHEAD;
        const scale = Math.min(1, gain);
        for (const tone of spec.partials) playPartial(c, bus, tone, t, scale);
        if (spec.transient) playTransient(c, bus, spec.transient, t, scale);
      } catch {
        // A broken audio stack must never break navigation.
      }
      armIdle();
    },
    resume,
    suspend,
    setMuted(next) {
      muted = next;
      if (!next) return;
      silence();
      suspend();
    },
    get muted() {
      return muted;
    },
    setEnabled(next) {
      enabled = next;
      if (!next) suspend();
    },
    setVolume(next) {
      volume = next;
      if (master) {
        try {
          master.gain.value = UI_SOUND_VOLUME_GAIN[next];
        } catch {
          // ignore
        }
      }
    },
    get enabled() {
      return enabled;
    },
    get volume() {
      return volume;
    },
    dispose() {
      suspend();
    },
  };
}
