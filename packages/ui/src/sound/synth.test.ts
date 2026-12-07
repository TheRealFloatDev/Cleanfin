import { describe, expect, it } from 'vitest';
import {
  KEEP_ALIVE_SECONDS,
  TEST_TONE,
  UI_SOUNDS,
  UI_SOUND_SPECS,
  UI_SOUND_VOLUME_GAIN,
  UI_SOUND_VOLUMES,
} from './specs';
import {
  decodeWav,
  encodeWav,
  envelopeAt,
  renderKeepAlive,
  renderTestTone,
  renderUiSound,
  soundLength,
  WAV_SAMPLE_RATE,
} from './synth';

const peakOf = (x: Float32Array): number => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const dbfs = (x: number): number => 20 * Math.log10(x);
/** Time (ms) after which the signal stays below -40 dB re its peak: the audible length. */
function audibleMs(x: Float32Array, sampleRate = WAV_SAMPLE_RATE): number {
  const limit = peakOf(x) * 0.01;
  let last = 0;
  x.forEach((v, i) => {
    if (Math.abs(v) > limit) last = i;
  });
  return (last / sampleRate) * 1000;
}
/** Highest frequency (Hz) of any partial: bounds the sample-to-sample slope. */
function maxFrequency(sound: (typeof UI_SOUNDS)[number]): number {
  return Math.max(...UI_SOUND_SPECS[sound].partials.map((p) => Math.max(p.from, p.to ?? 0)));
}

describe('offline synth', () => {
  it('peaks at about -6 dBFS on "high", -12 on "medium", -18 on "low"', () => {
    const target = { low: -18, medium: -12, high: -6 } as const;
    for (const sound of UI_SOUNDS) {
      for (const volume of UI_SOUND_VOLUMES) {
        const x = renderUiSound(sound, { gain: UI_SOUND_VOLUME_GAIN[volume] });
        expect(Math.abs(dbfs(peakOf(x)) - target[volume])).toBeLessThan(1);
      }
    }
  });

  it('a held-key repeat (gain 0.6) is about 4.4 dB quieter', () => {
    const full = peakOf(renderUiSound('move'));
    const repeat = peakOf(renderUiSound('move', { gain: 0.6 }));
    expect(dbfs(full) - dbfs(repeat)).toBeCloseTo(4.4, 0);
  });

  it('the move tick is audible for 50–60 ms; the others stay short', () => {
    expect(audibleMs(renderUiSound('move'))).toBeGreaterThan(50);
    expect(audibleMs(renderUiSound('move'))).toBeLessThan(60);
    for (const sound of UI_SOUNDS) expect(audibleMs(renderUiSound(sound))).toBeLessThan(110);
  });

  it('starts and ends at exactly 0, with no step beyond what the waveform implies', () => {
    for (const sound of UI_SOUNDS) {
      const x = renderUiSound(sound);
      expect(x[0]).toBe(0);
      expect(x[x.length - 1]).toBe(0);
      expect(x.length).toBe(Math.ceil((soundLength(UI_SOUND_SPECS[sound]) + 0.008) * 48000));
      // A sine of amplitude A at f moves at most 2πfA/sr per sample; noise
      // transients add a little. A click would be far above this.
      const peak = peakOf(x);
      const slope = (2 * Math.PI * maxFrequency(sound) * peak) / WAV_SAMPLE_RATE;
      let maxStep = 0;
      for (let i = 1; i < x.length; i++) {
        maxStep = Math.max(maxStep, Math.abs((x[i] ?? 0) - (x[i - 1] ?? 0)));
      }
      expect(maxStep).toBeLessThan(slope * 1.6 + 0.02);
      // The last 5 ms are practically silent: no cut-off tail.
      const tail = x.subarray(x.length - 240);
      expect(peakOf(tail)).toBeLessThan(peak * 0.001);
    }
  });

  it('envelopes are 0 at both ends and continuous', () => {
    expect(envelopeAt(0, 0.5, 0.002, 0.1)).toBe(0);
    expect(envelopeAt(0.002, 0.5, 0.002, 0.1)).toBeCloseTo(0.5);
    expect(envelopeAt(0.102, 0.5, 0.002, 0.1)).toBeCloseTo(0.0001, 6);
    expect(envelopeAt(0.1045, 0.5, 0.002, 0.1)).toBe(0);
    expect(envelopeAt(0.103, 0.5, 0.002, 0.1)).toBeCloseTo(0.00005, 6);
  });

  it('the test tone is 1 s at about -10 dBFS, gliding 440 → 660 Hz', () => {
    const x = renderTestTone();
    expect(x.length).toBe(WAV_SAMPLE_RATE * TEST_TONE.duration);
    expect(dbfs(peakOf(x))).toBeCloseTo(-10, 0);
    expect(x[0]).toBe(0);
    expect(x[x.length - 1]).toBe(0);
    // Zero crossings in the last 0.3 s (≈ 660 Hz → ~396 crossings).
    const end = x.subarray(x.length - 0.3 * 48000);
    let crossings = 0;
    for (let i = 1; i < end.length; i++)
      if ((end[i - 1] ?? 0) < 0 !== (end[i] ?? 0) < 0) crossings++;
    expect(crossings / 0.3 / 2).toBeGreaterThan(640);
    expect(crossings / 0.3 / 2).toBeLessThan(680);
  });

  it('the keep-alive is never digital silence, yet inaudible (≈ -90 dBFS RMS)', () => {
    const x = renderKeepAlive();
    expect(x.length).toBe(WAV_SAMPLE_RATE * KEEP_ALIVE_SECONDS);
    const decoded = decodeWav(encodeWav(x, WAV_SAMPLE_RATE, 2, true)).samples;
    expect(decoded.every((v) => v !== 0)).toBe(true);
    const rms = Math.sqrt(decoded.reduce((s, v) => s + v * v, 0) / decoded.length);
    expect(dbfs(rms)).toBeGreaterThan(-92);
    expect(dbfs(rms)).toBeLessThan(-86);
    expect(dbfs(peakOf(decoded))).toBeLessThan(-80);
  });
});

describe('WAV encoding', () => {
  it('writes a correct 16-bit PCM RIFF header and data', () => {
    const x = renderUiSound('select');
    const bytes = encodeWav(x, 48000, 2);
    const view = new DataView(bytes.buffer);
    const text = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4));
    expect(text(0)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(bytes.length - 8);
    expect(text(8)).toBe('WAVE');
    expect(text(12)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(48000 * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(text(36)).toBe('data');
    expect(view.getUint32(40, true)).toBe(x.length * 4);
    expect(bytes.length).toBe(44 + x.length * 4);
    // Both channels carry the signal; round trip within one 16-bit step.
    const peakIndex = x.reduce(
      (best, v, i) => (Math.abs(v) > Math.abs(x[best] ?? 0) ? i : best),
      0,
    );
    const left = view.getInt16(44 + peakIndex * 4, true);
    const right = view.getInt16(46 + peakIndex * 4, true);
    expect(left).toBe(right);
    const decoded = decodeWav(bytes);
    expect(decoded.samples.length).toBe(x.length);
    expect(Math.abs((decoded.samples[peakIndex] ?? 0) - (x[peakIndex] ?? 0))).toBeLessThan(
      1 / 32767,
    );
    expect(decoded.samples[0]).toBe(0);
    expect(decoded.samples[x.length - 1]).toBe(0);
  });

  it('clamps out-of-range samples', () => {
    const bytes = encodeWav(new Float32Array([2, -2]), 8000, 1);
    const view = new DataView(bytes.buffer);
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32767);
  });
});
