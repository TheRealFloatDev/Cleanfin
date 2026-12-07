import type { MediaStream } from '@cleanfin/core';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n';
import {
  ORIGINAL_BITRATE,
  qualityOptions,
  qualityOptionText,
  qualitySource,
  resolutionClass,
  sameQualityOptions,
  type QualitySource,
} from './quality';

const de = createTranslator('de');
const en = createTranslator('en');

const videoStream = (width: number, height: number): MediaStream =>
  ({ type: 'video', index: 0, width, height }) as unknown as MediaStream;

const labels = (
  source: QualitySource,
  globalLimit: number | null = null,
  override?: number,
): string[] =>
  qualityOptions(source, globalLimit, override).map((o) => {
    const text = qualityOptionText(o, source, globalLimit, de);
    return text.detail ? `${text.label} | ${text.detail}` : text.label;
  });

describe('resolutionClass', () => {
  it.each([
    [3840, 2160, '4K'],
    [3840, 1600, '4K'],
    [1920, 1080, '1080p'],
    [1920, 800, '1080p'],
    [1280, 720, '720p'],
    [720, 576, '480p'],
    [640, 360, 'SD'],
  ])('%i×%i → %s', (w, h, expected) => {
    expect(resolutionClass(w, h)).toBe(expected);
  });

  it('is unknown without a size', () => {
    expect(resolutionClass(undefined, undefined)).toBeUndefined();
  });
});

describe('quality options', () => {
  it('1080p source at 8 Mbit/s: automatic with the source, steps strictly below it', () => {
    const source = qualitySource({ bitrate: 8_000_000, streams: [videoStream(1920, 1080)] });
    expect(labels(source)).toEqual([
      'Automatisch | Original · 1080p · 8 Mbit/s',
      '720p · 4 Mbit/s',
      '480p · 3 Mbit/s',
      '480p · 1,5 Mbit/s',
    ]);
  });

  it('4K source at 90 Mbit/s offers every step', () => {
    const source = qualitySource({ bitrate: 90_000_000, streams: [videoStream(3840, 2160)] });
    expect(labels(source).slice(1)).toEqual([
      '4K · 80 Mbit/s',
      '4K · 60 Mbit/s',
      '4K · 40 Mbit/s',
      '1080p · 20 Mbit/s',
      '1080p · 10 Mbit/s',
      '720p · 8 Mbit/s',
      '720p · 4 Mbit/s',
      '480p · 3 Mbit/s',
      '480p · 1,5 Mbit/s',
    ]);
  });

  it('hides resolution classes above the source (high-bitrate 1080p remux)', () => {
    const source = qualitySource({ bitrate: 35_000_000, streams: [videoStream(1920, 1080)] });
    expect(labels(source).slice(1, 3)).toEqual(['1080p · 20 Mbit/s', '1080p · 10 Mbit/s']);
  });

  it('unknown source bitrate: all steps up to the resolution, detail without bitrate', () => {
    const source = qualitySource({ bitrate: undefined, streams: [videoStream(1280, 720)] });
    expect(labels(source)).toEqual([
      'Automatisch | Original · 720p',
      '720p · 8 Mbit/s',
      '720p · 4 Mbit/s',
      '480p · 3 Mbit/s',
      '480p · 1,5 Mbit/s',
    ]);
  });

  it('global limit below the source: automatic shows the setting, "Original" lifts it', () => {
    const source = qualitySource({ bitrate: 25_000_000, streams: [videoStream(1920, 1080)] });
    const options = qualityOptions(source, 10_000_000);
    expect(options[1]).toEqual({ kind: 'original', bitrate: ORIGINAL_BITRATE });
    expect(labels(source, 10_000_000).slice(0, 3)).toEqual([
      'Automatisch | Einstellung · 10 Mbit/s',
      'Original | 1080p · 25 Mbit/s',
      '1080p · 20 Mbit/s',
    ]);
  });

  it('unknown source bitrate with a global limit: "Original" lifts it', () => {
    const source = qualitySource({ bitrate: undefined, streams: [videoStream(1920, 1080)] });
    expect(qualityOptions(source, 10_000_000)[1]).toEqual({
      kind: 'original',
      bitrate: ORIGINAL_BITRATE,
    });
    expect(labels(source, 10_000_000).slice(0, 2)).toEqual([
      'Automatisch | Einstellung · 10 Mbit/s',
      'Original | 1080p',
    ]);
    // Without a global limit there is nothing to lift.
    expect(qualityOptions(source, null).some((o) => o.kind === 'original')).toBe(false);
  });

  it('global limit above the source changes nothing', () => {
    const source = qualitySource({ bitrate: 8_000_000, streams: [videoStream(1920, 1080)] });
    expect(labels(source, 20_000_000)[0]).toBe('Automatisch | Original · 1080p · 8 Mbit/s');
    expect(qualityOptions(source, 20_000_000).some((o) => o.kind === 'original')).toBe(false);
  });

  it('keeps an active override that is not a step (chosen for a previous episode)', () => {
    const source = qualitySource({ bitrate: 6_000_000, streams: [videoStream(1920, 1080)] });
    expect(labels(source, null, 20_000_000)).toEqual([
      'Automatisch | Original · 1080p · 6 Mbit/s',
      '20 Mbit/s',
      '720p · 4 Mbit/s',
      '480p · 3 Mbit/s',
      '480p · 1,5 Mbit/s',
    ]);
    // A step override adds nothing.
    expect(qualityOptions(source, null, 4_000_000)).toHaveLength(4);
  });

  it('English labels', () => {
    const source = qualitySource({ bitrate: 8_000_000, streams: [videoStream(1920, 1080)] });

    expect(qualityOptionText({ kind: 'auto', bitrate: undefined }, source, null, en)).toEqual({
      label: 'Automatic',
      detail: 'Original · 1080p · 8 Mbit/s',
    });
  });

  it('compares lists by kind and bitrate', () => {
    const source = qualitySource({ bitrate: 8_000_000, streams: [videoStream(1920, 1080)] });
    expect(sameQualityOptions(qualityOptions(source, null), qualityOptions(source, null))).toBe(
      true,
    );
    expect(
      sameQualityOptions(qualityOptions(source, null), qualityOptions(source, null, 20_000_000)),
    ).toBe(false);
  });
});
