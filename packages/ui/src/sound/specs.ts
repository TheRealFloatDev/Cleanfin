/**
 * The sound design of the navigation sounds: one table both backends play
 * from. WebAudio builds it from oscillators and filters at play time; the
 * audio-element backend renders the same parameters once into WAV files
 * (`synth.ts`). No audio files are shipped.
 *
 * Every voice is a sine/triangle partial (optionally with a pitch glide)
 * under a click-free envelope – a 2–4 ms linear attack, then an exponential
 * decay to -80 dB and a short linear fade to exactly 0 – plus, for the
 * tick-like sounds, a few milliseconds of filtered noise as a soft transient.
 * Everything runs through the volume and a gentle low-pass that takes the
 * edge off on bright TV speakers.
 */

export type UiSound = 'move' | 'select' | 'back' | 'blocked';
export type UiSoundVolume = 'low' | 'medium' | 'high';

export const UI_SOUNDS: readonly UiSound[] = ['move', 'select', 'back', 'blocked'];
export const UI_SOUND_VOLUMES: readonly UiSoundVolume[] = ['low', 'medium', 'high'];

/**
 * Gain per volume step. The sounds themselves peak at about -6 dBFS, so
 * "Laut" peaks at about -6, "Mittel" at about -12 and "Leise" at about
 * -18 dBFS – loud enough for the chain TV → eARC → soundbar, which
 * swallows quiet, very short sounds.
 */
export const UI_SOUND_VOLUME_GAIN: Readonly<Record<UiSoundVolume, number>> = {
  low: 0.25,
  medium: 0.5,
  high: 1,
};

/** One oscillator with its envelope. Times in seconds. */
export interface ToneSpec {
  readonly wave: 'sine' | 'triangle';
  /** Start frequency (Hz) and, optionally, where it glides to (exponentially). */
  readonly from: number;
  readonly to?: number;
  readonly glide?: number;
  /** Peak gain (before volume). */
  readonly peak: number;
  readonly attack: number;
  /** Exponential decay from the peak to -80 dB (`ENVELOPE_FLOOR`). */
  readonly decay: number;
  /** Optional low-pass on this partial (muffles a triangle into a thud). */
  readonly lowpass?: number;
}

/** A burst of filtered noise: the soft "t" at the start of a tick. */
export interface TransientSpec {
  readonly filter: 'bandpass' | 'lowpass';
  readonly frequency: number;
  readonly q: number;
  readonly peak: number;
  readonly decay: number;
}

export interface SoundSpec {
  readonly partials: readonly ToneSpec[];
  readonly transient?: TransientSpec;
}

/**
 * The four sounds. Soft and short so they stay pleasant when repeated
 * quickly; pitches avoid the region below ~200 Hz that TV speakers cannot
 * reproduce, and the region above ~5 kHz that sounds shrill on them.
 */
export const UI_SOUND_SPECS: Readonly<Record<UiSound, SoundSpec>> = {
  // ≈ 55 ms audible: a soft, rounded tick – a high sine that drops slightly
  // in pitch, with a 12 ms breath of band-passed noise for definition.
  move: {
    partials: [
      { wave: 'sine', from: 1480, to: 1240, glide: 0.045, peak: 0.48, attack: 0.002, decay: 0.1 },
    ],
    transient: { filter: 'bandpass', frequency: 3800, q: 0.9, peak: 0.15, decay: 0.012 },
  },
  // ≈ 90 ms audible: a fuller blip – fundamental and a quieter fifth above it that
  // fades sooner, with a tiny upward bloom of the pitch.
  select: {
    partials: [
      { wave: 'sine', from: 840, to: 880, glide: 0.014, peak: 0.41, attack: 0.003, decay: 0.16 },
      { wave: 'sine', from: 1260, to: 1320, glide: 0.014, peak: 0.15, attack: 0.003, decay: 0.09 },
    ],
    transient: { filter: 'bandpass', frequency: 3200, q: 1, peak: 0.09, decay: 0.008 },
  },
  // ≈ 90 ms audible: a soft tone falling a fifth (660 → 440 Hz), with a faint octave
  // on top for presence on small speakers.
  back: {
    partials: [
      { wave: 'sine', from: 660, to: 440, glide: 0.09, peak: 0.48, attack: 0.004, decay: 0.16 },
      { wave: 'sine', from: 1320, to: 880, glide: 0.09, peak: 0.08, attack: 0.004, decay: 0.07 },
    ],
  },
  // ≈ 60 ms audible: a dull, muted thud – a low-passed triangle sagging in pitch and
  // a short low noise thump. Felt more than heard.
  blocked: {
    partials: [
      {
        wave: 'triangle',
        from: 230,
        to: 165,
        glide: 0.06,
        peak: 0.53,
        attack: 0.003,
        decay: 0.11,
        lowpass: 700,
      },
    ],
    transient: { filter: 'lowpass', frequency: 520, q: 0.7, peak: 0.21, decay: 0.022 },
  },
};

/** -80 dB: the end of every exponential decay (exponential ramps cannot reach 0). */
export const ENVELOPE_FLOOR = 0.0001;
/** After the decay, the envelope fades linearly from the floor to exactly 0. */
export const ENVELOPE_RELEASE = 0.002;
/** Attack of the noise transients. */
export const TRANSIENT_ATTACK = 0.001;
/** Gentle low-pass on the master bus (Q in dB, as WebAudio's low-pass reads it). */
export const MASTER_LOWPASS_HZ = 7000;
export const MASTER_LOWPASS_Q = 0.5;
/** Q (dB) of the low-pass on a partial. */
export const PARTIAL_LOWPASS_Q = 0.7;
/** Length of the noise buffer the transients read from. */
export const NOISE_SECONDS = 0.05;

/**
 * The inaudible keep-alive signal: white noise at about -90 dBFS RMS
 * (uniform noise, peak = RMS · √3 ≈ -85 dBFS, i.e. ±1–2 steps of 16-bit
 * audio). Truly non-zero, so TV audio paths and soundbars that switch off on
 * digital silence stay open, yet far below anything audible.
 */
export const KEEP_ALIVE_RMS = 10 ** (-90 / 20);
export const KEEP_ALIVE_PEAK = KEEP_ALIVE_RMS * Math.sqrt(3);
/** Length of the looped keep-alive buffer / WAV. */
export const KEEP_ALIVE_SECONDS = 1;

/**
 * The diagnostic test tone: 1 s, clearly audible (about -10 dBFS), gliding
 * from 440 to 660 Hz, with soft edges. Played at this level whatever the
 * volume setting says.
 */
export const TEST_TONE = {
  from: 440,
  to: 660,
  glide: 0.6,
  peak: 10 ** (-10 / 20),
  attack: 0.02,
  duration: 1,
  release: 0.12,
} as const;
