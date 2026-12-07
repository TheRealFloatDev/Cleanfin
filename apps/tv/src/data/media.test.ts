import { describe, expect, it } from 'vitest';
import type { MediaStream } from '@cleanfin/core';
import { item, source, userData } from './fixtures';
import { fileInfo, itemProgress, remainingSeconds, resumePosition } from './media';

const movie = (data: Parameters<typeof userData>[0]) =>
  item('m1', { durationSeconds: 6000, userData: userData(data) });

describe('progress and resume position', () => {
  it('has none for an item that was never started', () => {
    const m = movie({});
    expect(itemProgress(m)).toBeUndefined();
    expect(resumePosition(m)).toBe(0);
    expect(remainingSeconds(m)).toBeUndefined();
    expect(itemProgress(item('m2'))).toBeUndefined();
  });

  it('reports a partially watched item', () => {
    const m = movie({ positionSeconds: 1500, playedPercentage: 25 });
    expect(itemProgress(m)).toBe(0.25);
    expect(resumePosition(m)).toBe(1500);
    expect(remainingSeconds(m)).toBe(4500);
  });

  it('falls back to position / runtime without a percentage', () => {
    expect(itemProgress(movie({ positionSeconds: 3000 }))).toBe(0.5);
  });

  it('has none for a watched item without a position', () => {
    const m = movie({ played: true, playCount: 1 });
    expect(itemProgress(m)).toBeUndefined();
    expect(resumePosition(m)).toBe(0);
    expect(remainingSeconds(m)).toBeUndefined();
  });

  it('resumes a watched item that is being watched again', () => {
    // Jellyfin keeps Played and stores the new position (the item is in "Continue watching").
    const m = movie({ played: true, playCount: 1, positionSeconds: 3360, playedPercentage: 56 });
    expect(itemProgress(m)).toBe(0.56);
    expect(resumePosition(m)).toBe(3360);
    expect(remainingSeconds(m)).toBe(2640);
  });
});

describe('file info', () => {
  const audio = (patch: Partial<MediaStream>): MediaStream => ({
    index: 1,
    type: 'audio',
    isDefault: true,
    isForced: false,
    isExternal: false,
    ...patch,
  });
  const names: Record<string, string> = { eng: 'Englisch', deu: 'Deutsch' };
  const info = (...streams: MediaStream[]) =>
    fileInfo(item('m1', { mediaSources: [source({ streams })] }), (code) => names[code]);

  it('builds audio lines from language, codec and channels instead of the display title', () => {
    expect(
      info(
        audio({
          language: 'eng',
          codec: 'aac',
          channels: 2,
          channelLayout: 'stereo',
          displayTitle: 'AAC - Stereo - Standard',
        }),
        audio({
          index: 2,
          language: 'ger',
          codec: 'eac3',
          channels: 6,
          title: 'IsoMedia File Produced by Google, 5-11-2011',
          displayTitle: 'IsoMedia File Produced by Google, 5-11-2011 - Deutsch - Dolby Digital+',
        }),
        audio({ index: 3, codec: 'ac3', channels: 6, title: 'Commentary' }),
      )?.audio,
    ).toEqual([
      'Englisch · AAC · Stereo',
      'Deutsch · Dolby Digital+ · 5.1',
      'Commentary · Dolby Digital · 5.1',
    ]);
  });
});
