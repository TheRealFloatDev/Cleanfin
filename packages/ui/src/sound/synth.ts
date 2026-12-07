/**
 * A tiny offline synthesiser: renders the sounds of `specs.ts` into PCM
 * samples in plain JS, the way the WebAudio graph of `webaudio.ts` plays
 * them (same oscillators, glides, envelopes and biquad formulas from the
 * Web Audio spec), and encodes them as 16-bit WAV for `<audio>` elements.
 * Not sample-identical to a browser's WebAudio, but the same sound.
 */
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
  type SoundSpec,
  type ToneSpec,
  type TransientSpec,
  type UiSound,
} from './specs';

export const WAV_SAMPLE_RATE = 48000;

/** Silence after the last envelope ends, so filters can ring out before the final fade. */
const TAIL = 0.008;
/** The very end fades out over this long (raised cosine), the last sample is exactly 0. */
const END_FADE = 0.003;

/**
 * Click-free envelope, as `webaudio.ts` automates its gains: 0 → peak
 * (linear), → floor (exponential), → 0 (linear).
 */
export function envelopeAt(
  t: number,
  peak: number,
  attack: number,
  decay: number,
  release = ENVELOPE_RELEASE,
): number {
  if (t <= 0 || peak <= 0) return 0;
  if (t < attack) return (peak * t) / attack;
  const d = t - attack;
  if (d < decay) {
    if (peak <= ENVELOPE_FLOOR) return peak;
    return peak * (ENVELOPE_FLOOR / peak) ** (d / decay);
  }
  const r = d - decay;
  if (r < release) return Math.min(peak, ENVELOPE_FLOOR) * (1 - r / release);
  return 0;
}

/** Biquad filter with the coefficient formulas of the Web Audio spec (Q in dB for low-pass). */
export interface Biquad {
  process(x: number): number;
}

export function createBiquad(
  type: 'lowpass' | 'bandpass',
  frequency: number,
  q: number,
  sampleRate: number,
): Biquad {
  const w0 = (2 * Math.PI * Math.min(frequency, sampleRate / 2)) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;
  if (type === 'lowpass') {
    const alpha = sin / (2 * 10 ** (q / 20));
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else {
    const alpha = sin / (2 * Math.max(q, 0.0001));
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  }
  b0 /= a0;
  b1 /= a0;
  b2 /= a0;
  a1 /= a0;
  a2 /= a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return {
    process(x) {
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      return y;
    },
  };
}

/** Small deterministic PRNG (mulberry32), so rendered noise is reproducible. */
export function seededRandom(seed = 0x2f6b1d): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How long a sound's envelopes run (s), without the tail. */
export function soundLength(spec: SoundSpec): number {
  let end = 0;
  for (const p of spec.partials) end = Math.max(end, p.attack + p.decay + ENVELOPE_RELEASE);
  if (spec.transient) {
    end = Math.max(end, TRANSIENT_ATTACK + spec.transient.decay + ENVELOPE_RELEASE);
  }
  return end;
}

function renderPartial(out: Float32Array, p: ToneSpec, gain: number, sampleRate: number): void {
  const filter =
    p.lowpass === undefined
      ? null
      : createBiquad('lowpass', p.lowpass, PARTIAL_LOWPASS_Q, sampleRate);
  const ratio = p.to !== undefined && p.glide ? p.to / p.from : 1;
  const glide = p.glide ?? 0;
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const env = envelopeAt(t, p.peak * gain, p.attack, p.decay);
    const wave = p.wave === 'sine' ? Math.sin(phase) : (2 / Math.PI) * Math.asin(Math.sin(phase));
    const v = wave * env;
    out[i] = (out[i] ?? 0) + (filter ? filter.process(v) : v);
    const f = glide > 0 && ratio !== 1 ? p.from * ratio ** (Math.min(t, glide) / glide) : p.from;
    phase += (2 * Math.PI * f) / sampleRate;
    if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
  }
}

function renderTransient(
  out: Float32Array,
  tr: TransientSpec,
  gain: number,
  sampleRate: number,
  random: () => number,
): void {
  const filter = createBiquad(tr.filter, tr.frequency, tr.q, sampleRate);
  const noiseLength = Math.max(1, Math.round(sampleRate * NOISE_SECONDS));
  for (let i = 0; i < out.length; i++) {
    const noise = i < noiseLength ? random() * 2 - 1 : 0;
    const filtered = filter.process(noise);
    const env = envelopeAt(i / sampleRate, tr.peak * gain, TRANSIENT_ATTACK, tr.decay);
    out[i] = (out[i] ?? 0) + filtered * env;
  }
}

export interface RenderOptions {
  readonly sampleRate?: number;
  /** Overall gain (volume step × repeat gain). Default 1. */
  readonly gain?: number;
  /** Noise source. Default: a seeded PRNG (reproducible). */
  readonly random?: () => number;
}

/** Renders a spec through the master low-pass; first and last sample are exactly 0. */
export function renderSpec(spec: SoundSpec, options: RenderOptions = {}): Float32Array {
  const sampleRate = options.sampleRate ?? WAV_SAMPLE_RATE;
  const gain = options.gain ?? 1;
  const random = options.random ?? seededRandom();
  const length = Math.ceil((soundLength(spec) + TAIL) * sampleRate);
  const bus = new Float32Array(length);
  for (const p of spec.partials) renderPartial(bus, p, gain, sampleRate);
  if (spec.transient) renderTransient(bus, spec.transient, gain, sampleRate, random);
  const master = createBiquad('lowpass', MASTER_LOWPASS_HZ, MASTER_LOWPASS_Q, sampleRate);
  for (let i = 0; i < length; i++) bus[i] = master.process(bus[i] ?? 0);
  fadeEdges(bus, sampleRate);
  return bus;
}

export function renderUiSound(sound: UiSound, options: RenderOptions = {}): Float32Array {
  return renderSpec(UI_SOUND_SPECS[sound], options);
}

/** The 1 s diagnostic tone (about -10 dBFS). */
export function renderTestTone(sampleRate = WAV_SAMPLE_RATE): Float32Array {
  const { from, to, glide, peak, duration } = TEST_TONE;
  const length = Math.round(duration * sampleRate);
  const out = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    out[i] = Math.sin(phase) * peak * testToneEnvelope(t);
    const f = from * (to / from) ** (Math.min(t, glide) / glide);
    phase += (2 * Math.PI * f) / sampleRate;
    if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
  }
  out[length - 1] = 0;
  return out;
}

/** 0…1 envelope of the test tone: linear attack, hold, linear release ending at `duration`. */
export function testToneEnvelope(t: number): number {
  const { attack, duration, release } = TEST_TONE;
  if (t <= 0 || t >= duration) return 0;
  if (t < attack) return t / attack;
  if (t > duration - release) return (duration - t) / release;
  return 1;
}

/** The keep-alive loop: uniform noise at about -90 dBFS RMS (never all zero). */
export function renderKeepAlive(
  sampleRate = WAV_SAMPLE_RATE,
  random: () => number = seededRandom(0x51ce),
): Float32Array {
  const length = Math.round(KEEP_ALIVE_SECONDS * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = (random() * 2 - 1) * KEEP_ALIVE_PEAK;
  return out;
}

function fadeEdges(samples: Float32Array, sampleRate: number): void {
  const n = samples.length;
  if (n === 0) return;
  const fade = Math.min(n, Math.round(END_FADE * sampleRate));
  for (let i = 0; i < fade; i++) {
    const k = n - fade + i;
    const w = 0.5 * (1 + Math.cos((Math.PI * (i + 1)) / fade));
    samples[k] = (samples[k] ?? 0) * w;
  }
  samples[0] = 0;
  samples[n - 1] = 0;
}

// ---- WAV -------------------------------------------------------------------

/**
 * 16-bit PCM WAV (RIFF). `channels` > 1 duplicates the mono signal (some TV
 * audio paths treat mono files oddly). `keepTiny`: values that would round
 * to 0 but are not 0 become ±1 step (the keep-alive must never be digital
 * silence).
 */
export function encodeWav(
  samples: Float32Array,
  sampleRate = WAV_SAMPLE_RATE,
  channels = 2,
  keepTiny = false,
): Uint8Array {
  const frames = samples.length;
  const dataLength = frames * channels * 2;
  const bytes = new Uint8Array(44 + dataLength);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true); // byte rate
  view.setUint16(32, channels * 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataLength, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    let v = Math.round(s * 32767);
    if (keepTiny && v === 0 && s !== 0) v = s > 0 ? 1 : -1;
    for (let c = 0; c < channels; c++) {
      view.setInt16(offset, v, true);
      offset += 2;
    }
  }
  return bytes;
}

/** Reads the first channel of a 16-bit PCM WAV back (tests, diagnostics). */
export function decodeWav(bytes: Uint8Array): {
  sampleRate: number;
  channels: number;
  samples: Float32Array;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const dataLength = view.getUint32(40, true);
  const frames = dataLength / (channels * 2);
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) samples[i] = view.getInt16(44 + i * channels * 2, true) / 32767;
  return { sampleRate, channels, samples };
}
