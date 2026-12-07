/**
 * WebAudio backend: one lazily created `AudioContext` builds every sound
 * from oscillators, filtered noise and gain automation at play time (very
 * low latency). While awake with `keepAlive`, a looped noise buffer at about
 * -90 dBFS keeps the audio output open, so the first sound after a pause is
 * not swallowed while a TV or soundbar wakes up its audio path.
 *
 * Only APIs that Chromium 68 (webOS 5/6, Tizen) has: factory methods
 * (`createGain`, …), `AudioParam` automation, `webkitAudioContext` fallback.
 * Every call is guarded: without WebAudio (or when it throws) the backend is
 * silent, never broken.
 */
import type { UiSoundBackend, WebAudioStatus } from './backend';
import {
  ENVELOPE_FLOOR,
  ENVELOPE_RELEASE,
  KEEP_ALIVE_PEAK,
  KEEP_ALIVE_SECONDS,
  MASTER_LOWPASS_HZ,
  MASTER_LOWPASS_Q,
  NOISE_SECONDS,
  PARTIAL_LOWPASS_Q,
  TEST_TONE,
  TRANSIENT_ATTACK,
  UI_SOUND_SPECS,
  UI_SOUND_VOLUME_GAIN,
  type ToneSpec,
  type TransientSpec,
  type UiSoundVolume,
} from './specs';

// ---- the subset of WebAudio the backend uses (fakes implement just this) ----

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
  loop?: boolean;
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

/** Sounds start this far ahead of `currentTime`, so the attack is never cut. */
const LOOKAHEAD = 0.004;

export interface WebAudioBackendOptions {
  /** Creates the context. Default `defaultAudioContextFactory`; `null` = no WebAudio. */
  createContext?: () => AudioContextLike | null;
  volume?: UiSoundVolume;
  /** Noise source. Default `Math.random`. */
  random?: () => number;
  /** Clock (ms) for "is `currentTime` advancing". Default `Date.now`. */
  now?: () => number;
}

export interface WebAudioBackend extends UiSoundBackend<WebAudioStatus> {
  /** The context, if created (the engine's `auto` check reads its clock). */
  context(): AudioContextLike | null;
}

export function createWebAudioBackend(options: WebAudioBackendOptions = {}): WebAudioBackend {
  const createContext = options.createContext ?? defaultAudioContextFactory;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  let volume: UiSoundVolume = options.volume ?? 'medium';

  let ctx: AudioContextLike | null = null;
  let broken = false;
  let master: GainNodeLike | null = null;
  let noise: AudioBufferLike | null = null;
  let keepAliveBuffer: AudioBufferLike | null = null;
  let keepAlive: { source: AudioBufferSourceNodeLike; gain: GainNodeLike } | null = null;
  /**
   * The state the context should be in. `ctx.state` lags behind: it stays
   * `suspended` until a `resume()` promise settles, so decisions use this.
   */
  let wanted: 'running' | 'suspended' = 'suspended';
  /** `resume()` calls in flight / a `suspend()` in flight. */
  let resuming = 0;
  let suspending = false;
  /** Sources started and not ended yet, with their release (silenced on sleep). */
  const voices = new Map<ScheduledSourceLike, () => void>();
  let clockSample: { time: number; at: number } | null = null;
  let advancing: boolean | null = null;

  function context(): AudioContextLike | null {
    if (ctx || broken) return ctx;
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
      tone.Q.value = MASTER_LOWPASS_Q;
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

  function noiseBuffer(c: AudioContextLike, seconds: number, peak: number): AudioBufferLike {
    const length = Math.max(1, Math.round(c.sampleRate * seconds));
    const buffer = c.createBuffer(1, length, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (random() * 2 - 1) * peak;
    return buffer;
  }

  /** Click-free envelope: 0 → peak (linear) → -80 dB (exponential) → 0 (linear). */
  function envelope(param: AudioParamLike, t: number, peak: number, attack: number, decay: number) {
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + attack);
    param.exponentialRampToValueAtTime(ENVELOPE_FLOOR, t + attack + decay);
    param.linearRampToValueAtTime(0, t + attack + decay + ENVELOPE_RELEASE);
  }

  /** Tracks a started voice; `onended` (or sleep) disconnects its nodes. */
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

  function playPartial(c: AudioContextLike, bus: AudioNodeLike, p: ToneSpec, t: number, g: number) {
    const osc = c.createOscillator();
    osc.type = p.wave;
    osc.frequency.setValueAtTime(p.from, t);
    if (p.to !== undefined && p.glide !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(p.to, t + p.glide);
    }
    const amp = c.createGain();
    envelope(amp.gain, t, p.peak * g, p.attack, p.decay);
    osc.connect(amp);
    const nodes: AudioNodeLike[] = [osc, amp];
    if (p.lowpass !== undefined) {
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = p.lowpass;
      filter.Q.value = PARTIAL_LOWPASS_Q;
      amp.connect(filter);
      filter.connect(bus);
      nodes.push(filter);
    } else {
      amp.connect(bus);
    }
    track(osc, nodes);
    osc.start(t);
    osc.stop(t + p.attack + p.decay + ENVELOPE_RELEASE + 0.02);
  }

  function playTransient(
    c: AudioContextLike,
    bus: AudioNodeLike,
    tr: TransientSpec,
    t: number,
    g: number,
  ) {
    noise ??= noiseBuffer(c, NOISE_SECONDS, 1);
    const source = c.createBufferSource();
    source.buffer = noise;
    const filter = c.createBiquadFilter();
    filter.type = tr.filter;
    filter.frequency.value = tr.frequency;
    filter.Q.value = tr.q;
    const amp = c.createGain();
    envelope(amp.gain, t, tr.peak * g, TRANSIENT_ATTACK, tr.decay);
    source.connect(filter);
    filter.connect(amp);
    amp.connect(bus);
    track(source, [source, filter, amp]);
    source.start(t);
    source.stop(t + TRANSIENT_ATTACK + tr.decay + ENVELOPE_RELEASE + 0.01);
  }

  /**
   * Moves the context towards `wanted`. A suspend waits until pending
   * resumes settled, and the other way round. A browser may keep a
   * `resume()` pending until a user gesture lets audio start, so a wake from
   * a key press (`gesture`) asks again even while one is pending.
   */
  function sync(gesture = false): void {
    const c = ctx;
    if (!c) return;
    let result: unknown;
    let op: 'resume' | 'suspend';
    try {
      if (wanted === 'running') {
        if (c.state === 'running' || c.state === 'closed' || suspending) return;
        if (resuming > 0 && !gesture) return;
        op = 'resume';
        result = c.resume();
      } else {
        if (c.state !== 'running' || resuming > 0 || suspending) return;
        op = 'suspend';
        result = c.suspend();
      }
    } catch {
      return; // stays as it is: sounds simply do not play
    }
    if (!result || typeof (result as Promise<unknown>).then !== 'function') return;
    if (op === 'resume') resuming += 1;
    else suspending = true;
    const done = (): void => {
      if (op === 'resume') resuming -= 1;
      else suspending = false;
      // Only a change of mind needs another call (no resume loop if the
      // context does not start).
      if ((op === 'resume') !== (wanted === 'running')) sync();
    };
    (result as Promise<unknown>).then(done, done);
  }

  function startKeepAlive(c: AudioContextLike): void {
    if (keepAlive) return;
    try {
      keepAliveBuffer ??= noiseBuffer(c, KEEP_ALIVE_SECONDS, KEEP_ALIVE_PEAK);
      const source = c.createBufferSource();
      source.buffer = keepAliveBuffer;
      source.loop = true;
      // Straight to the output: neither the volume nor the low-pass touch it.
      const gain = c.createGain();
      gain.gain.value = 1;
      source.connect(gain);
      gain.connect(c.destination);
      source.start(c.currentTime);
      keepAlive = { source, gain };
    } catch {
      keepAlive = null;
    }
  }

  function stopKeepAlive(): void {
    const running = keepAlive;
    if (!running) return;
    keepAlive = null;
    try {
      running.source.stop(0);
    } catch {
      // already stopped
    }
    for (const node of [running.source, running.gain]) {
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
  }

  function wake(withKeepAlive: boolean, gesture = false): boolean {
    const c = context();
    if (!c) return false;
    wanted = 'running';
    sync(gesture);
    if (withKeepAlive) startKeepAlive(c);
    else stopKeepAlive();
    return true;
  }

  return {
    id: 'webaudio',
    get broken() {
      return broken;
    },
    context: () => ctx,
    wake,
    sleep() {
      silence();
      stopKeepAlive();
      wanted = 'suspended';
      sync();
    },
    play(sound, gain) {
      const c = context();
      const bus = master;
      if (!c || !bus) return;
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
    testTone() {
      const c = context();
      if (!c) return;
      wanted = 'running';
      sync();
      try {
        const { from, to, glide, peak, attack, duration, release } = TEST_TONE;
        const t = c.currentTime + LOOKAHEAD;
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
        track(osc, [osc, amp]);
        osc.start(t);
        osc.stop(t + duration + 0.02);
      } catch {
        // silent
      }
    },
    status() {
      const c = ctx;
      if (c) {
        try {
          const time = c.currentTime;
          const at = now();
          if (!clockSample) clockSample = { time, at };
          else if (at - clockSample.at >= 100) {
            advancing = time > clockSample.time;
            clockSample = { time, at };
          }
        } catch {
          advancing = null;
        }
      }
      return {
        created: c !== null,
        broken,
        state: c ? c.state : null,
        sampleRate: c ? c.sampleRate : null,
        advancing,
        keepAlive: keepAlive !== null,
      };
    },
  };
}
