import type { MediaCapabilities } from '@cleanfin/platform';
import { describe, expect, it } from 'vitest';
import { summarizeCapabilities } from './device-info';

describe('summarizeCapabilities', () => {
  it('joins the reported capabilities into short readable lines', () => {
    const caps: MediaCapabilities = {
      containers: ['mp4', 'mkv'],
      video: [
        { codec: 'h264', profiles: ['high'], maxWidth: 1920, maxHeight: 1080, maxBitDepth: 8 },
        { codec: 'hevc', profiles: ['main 10'], maxWidth: 3840, maxHeight: 2160, maxBitDepth: 10 },
      ],
      audio: ['aac', 'ac3', 'eac3'],
      audioPassthrough: ['eac3'],
      hdr: ['hdr10', 'dolbyVision'],
      dolbyVision: { profiles: [5, 8], containers: ['mp4'] },
    };
    expect(summarizeCapabilities(caps)).toEqual({
      video: 'H.264 · HEVC · 2160p',
      hdr: 'HDR10 · Dolby Vision (5, 8)',
      audio: 'AAC · Dolby Digital · Dolby Digital Plus',
      passthrough: 'Dolby Digital Plus',
      containers: 'MP4 · MKV',
    });
  });

  it('reports nothing as empty strings', () => {
    const caps: MediaCapabilities = {
      containers: [],
      video: [],
      audio: [],
      audioPassthrough: [],
      hdr: [],
    };
    expect(summarizeCapabilities(caps)).toEqual({
      video: '',
      hdr: '',
      audio: '',
      passthrough: '',
      containers: '',
    });
  });
});
