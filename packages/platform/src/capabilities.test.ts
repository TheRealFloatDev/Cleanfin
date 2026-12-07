import { describe, expect, it } from 'vitest';
import { probeBrowserCapabilities } from './browser';
import { normalizeDolbyVision } from './capabilities';
import { fakeProbe } from './test-utils';
import type { MediaCapabilities } from './types';
import {
  capabilityEntryFor,
  resolveWebosCapabilities,
  WEBOS_CAPABILITY_TABLE,
  type WebosCapabilityEntry,
  type WebosCapabilityOverrides,
} from './webos-capabilities';

const DV5_MIME = 'video/mp4; codecs="dvh1.05.06"';

const BASE: MediaCapabilities = {
  containers: ['mp4', 'mkv'],
  video: [
    {
      codec: 'hevc',
      profiles: ['main 10'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
      hdr: ['hdr10', 'dolbyVision'],
    },
    { codec: 'h264', profiles: ['high'], maxWidth: 1920, maxHeight: 1080, maxBitDepth: 8 },
  ],
  audio: ['aac'],
  audioPassthrough: [],
  hdr: ['hdr10', 'dolbyVision'],
};

/** The invariant core relies on, checked globally and per codec. */
function expectDolbyVisionConsistent(caps: MediaCapabilities): void {
  const dv = caps.hdr.includes('dolbyVision');
  if (dv) {
    expect(caps.dolbyVision?.profiles.length).toBeGreaterThan(0);
    expect(caps.dolbyVision?.containers.length).toBeGreaterThan(0);
    expect(caps.dolbyVision?.profiles).not.toContain(7);
  } else {
    expect(caps.dolbyVision).toBeUndefined();
  }
  for (const codec of caps.video) {
    for (const format of codec.hdr ?? []) expect(caps.hdr).toContain(format);
    if (codec.hdr) expect(codec.hdr.length).toBeGreaterThan(0);
  }
}

describe('normalizeDolbyVision', () => {
  it('keeps a complete DV claim and cleans up its profiles', () => {
    const caps = normalizeDolbyVision({
      ...BASE,
      dolbyVision: { profiles: [8, 7, 5, 8], containers: ['mp4', 'ts', 'mp4'] },
    });
    expect(caps.dolbyVision).toEqual({ profiles: [5, 8], containers: ['mp4', 'ts'] });
    expect(caps.hdr).toEqual(['hdr10', 'dolbyVision']);
    expect(caps.video[0]?.hdr).toEqual(['hdr10', 'dolbyVision']);
  });

  it.each<[string, MediaCapabilities['dolbyVision']]>([
    ['missing', undefined],
    ['without profiles', { profiles: [], containers: ['mp4'] }],
    ['with only profile 7', { profiles: [7], containers: ['mp4'] }],
    ['without containers', { profiles: [8], containers: [] }],
  ])('drops DV from hdr and every codec when the DV details are %s', (_, dolbyVision) => {
    const caps = normalizeDolbyVision({ ...BASE, ...(dolbyVision ? { dolbyVision } : {}) });
    expect(caps.dolbyVision).toBeUndefined();
    expect(caps.hdr).toEqual(['hdr10']);
    expect(caps.video[0]?.hdr).toEqual(['hdr10']);
    expect(caps.video[1]?.hdr).toBeUndefined();
  });

  it('drops DV details and per-codec DV when hdr has no dolbyVision', () => {
    const caps = normalizeDolbyVision({
      ...BASE,
      hdr: [],
      dolbyVision: { profiles: [8], containers: ['mp4'] },
    });
    expect(caps.dolbyVision).toBeUndefined();
    expect(caps.video[0]).not.toHaveProperty('hdr');
  });

  it('keeps unrelated fields', () => {
    const caps = normalizeDolbyVision({
      ...BASE,
      canSwitchAudioTracks: true,
      maxStreamingBitrate: 1,
      audioMaxChannels: { flac: 2 },
    });
    expect(caps).toMatchObject({
      canSwitchAudioTracks: true,
      maxStreamingBitrate: 1,
      audioMaxChannels: { flac: 2 },
    });
  });
});

describe('Dolby Vision consistency in all adapters', () => {
  const bools = [true, false];
  const overrideCombos: WebosCapabilityOverrides[] = [];
  for (const dts of bools)
    for (const passthrough of bools)
      for (const dolbyVisionProfile8 of bools)
        for (const canSwitchAudioTracks of bools)
          overrideCombos.push({ dts, passthrough, dolbyVisionProfile8, canSwitchAudioTracks });

  it('webOS: every version × UHD × DV5 probe × override combination', () => {
    for (const entry of WEBOS_CAPABILITY_TABLE) {
      for (const uhd of [true, false, null]) {
        for (const supported of [[], [DV5_MIME]]) {
          for (const overrides of overrideCombos) {
            const caps = resolveWebosCapabilities(entry, {
              probe: fakeProbe(supported),
              uhd,
              overrides,
            });
            expectDolbyVisionConsistent(caps);
            const dvExpected =
              uhd !== false && (overrides.dolbyVisionProfile8 === true || supported.length > 0);
            expect(caps.hdr.includes('dolbyVision')).toBe(dvExpected);
          }
        }
      }
    }
  });

  it('webOS: DV fully removed when no DV container survives', () => {
    const entry: WebosCapabilityEntry = { ...capabilityEntryFor(6), dolbyVisionContainers: [] };
    const caps = resolveWebosCapabilities(entry, { probe: fakeProbe([]) });
    expectDolbyVisionConsistent(caps);
    expect(caps.hdr).toEqual(['hdr10', 'hlg']);
    expect(caps.video.find((v) => v.codec === 'hevc')?.hdr).toEqual(['hdr10', 'hlg']);
  });

  it('browser: never reports DV, with and without an HDR display', () => {
    for (const matches of [true, false]) {
      const caps = probeBrowserCapabilities(
        { canPlayType: () => true, isTypeSupported: () => true },
        { matchMedia: () => ({ matches }) as MediaQueryList },
      );
      expectDolbyVisionConsistent(caps);
      expect(caps.hdr).not.toContain('dolbyVision');
    }
  });
});
