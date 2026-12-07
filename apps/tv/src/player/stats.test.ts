import type { MediaStream, PlaybackPlan, TrackOption } from '@cleanfin/core';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n';
import {
  audioChannelsLabel,
  buildStats,
  codecLevel,
  containerLabel,
  rangeLabel,
  transcodeReasonLabel,
  type StatsInput,
  type StatsSection,
} from './stats';

const i18n = createTranslator('en');

const video = {
  type: 'video',
  index: 0,
  codec: 'hevc',
  profile: 'Main 10',
  level: 153,
  bitDepth: 10,
  width: 3840,
  height: 2160,
  videoRange: 'HDR',
  videoRangeType: 'DOVIWithHDR10',
  dolbyVisionProfile: 8,
  frameRate: 23.976,
  bitRate: 58_000_000,
} as unknown as MediaStream;

const truehd = {
  type: 'audio',
  index: 1,
  codec: 'truehd',
  channels: 8,
  channelLayout: '7.1',
  language: 'eng',
  spatialFormat: 'DolbyAtmos',
  bitRate: 4_000_000,
} as unknown as MediaStream;

function plan(overrides: Partial<PlaybackPlan>): PlaybackPlan {
  return {
    itemId: 'i',
    method: 'directPlay',
    url: 'http://srv/Videos/i/stream.mkv?static=true',
    protocol: 'file',
    container: 'mkv',
    transcodeReasons: [],
    mediaSource: { container: 'mkv', bitrate: 62_000_000, streams: [video, truehd] },
    audioStream: truehd,
    ...overrides,
  } as unknown as PlaybackPlan;
}

function input(overrides: Partial<StatsInput> = {}): StatsInput {
  return {
    snapshot: {
      plan: plan({}),
      stage: 'direct',
      attempts: [{ stage: 'direct', method: 'directPlay' }],
      positionSeconds: 600,
      bufferedSeconds: 630,
      subtitle: { index: -1, status: 'off' },
      audioStreamIndex: 1,
      subtitleTracks: [],
      rate: 1,
    },
    capabilities: { audioPassthrough: ['truehd', 'eac3', 'ac3'] },
    engine: 'file',
    video: { width: 3840, height: 2160, droppedFrames: 3, totalFrames: 14_400 },
    device: {
      platformId: 'webos',
      webosVersion: 6,
      chromium: 79,
      model: 'OLED55A16LA',
      firmware: '03.33.85',
    },
    appVersion: '1.2.3',
    serverVersion: '10.11.2',
    maxBitrate: null,
    ...overrides,
  };
}

/** `{ "Section › Label": value }` for easy assertions. */
function flat(sections: StatsSection[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const section of sections) {
    for (const row of section.rows) out[`${section.title} › ${row.label}`] = row.value;
  }
  return out;
}

describe('stats overlay data', () => {
  it('describes a Dolby Vision direct play with Atmos passthrough on webOS', () => {
    const rows = flat(buildStats(input(), i18n));
    expect(rows['Playback › Method']).toBe('Direct Play');
    expect(rows['Playback › Engine']).toBe('HTML5 video (progressive)');
    expect(rows['Playback › Container']).toBe('MKV');
    expect(rows['Playback › Bitrate limit']).toBe('Automatic');
    expect(rows['Video › Codec']).toBe('HEVC · Main 10 · L5.1 · 10-bit');
    expect(rows['Video › Resolution']).toBe('3840×2160');
    expect(rows['Video › Dynamic range']).toBe('Dolby Vision P8 · HDR10');
    expect(rows['Video › Frame rate']).toBe('23.976 fps');
    expect(rows['Audio › Codec']).toBe('TRUEHD · Atmos');
    expect(rows['Audio › Channels']).toBe('7.1');
    expect(rows['Audio › Handling']).toBe('Bitstream (passthrough)');
    expect(rows['Buffer › Buffer']).toBe('30 s ahead');
    expect(rows['Buffer › Dropped frames']).toBe('3 of 14,400');
    expect(rows['Device › Platform']).toBe('webOS 6 · Chromium 79');
    expect(rows['Device › Model']).toBe('OLED55A16LA');
    expect(rows['Device › Server']).toBe('Jellyfin 10.11.2');
  });

  it('adds the buffer-after-stall target when it is on (a hold may use a lower cap)', () => {
    const buffer = (extra: Partial<StatsInput>): string | undefined =>
      flat(buildStats(input(extra), i18n))['Buffer › Buffer'];
    expect(buffer({})).toBe('30 s ahead');
    expect(buffer({ rebufferSeconds: 20 })).toBe('30 s ahead · Rebuffer to 20 s');
    expect(
      buffer({
        rebufferSeconds: 20,
        snapshot: { ...input().snapshot, rebuffer: { targetSeconds: 7, aheadSeconds: 3 } },
      }),
    ).toBe('30 s ahead · Rebuffer to 7 s');
  });

  it('says when the TV reports no buffer level (holds are off for the stream)', () => {
    const rows = flat(
      buildStats(
        input({
          rebufferSeconds: 20,
          snapshot: { ...input().snapshot, bufferLevelUnknown: true },
        }),
        i18n,
      ),
    );
    expect(rows['Buffer › Buffer']).toBe('Buffer level not available');
  });

  it('shows the quality chosen in the player as the effective limit', () => {
    const rows = (override: number | undefined, maxBitrate: number | null): string | undefined =>
      flat(
        buildStats(
          input({ maxBitrate, snapshot: { ...input().snapshot, maxBitrateOverride: override } }),
          i18n,
        ),
      )['Playback › Bitrate limit'];
    expect(rows(4_000_000, 20_000_000)).toBe('4 Mbit/s (chosen in the player)');
    expect(rows(undefined, 20_000_000)).toBe('20 Mbit/s');
    expect(rows(400_000_000, 10_000_000)).toBe('Original (chosen in the player)');
  });

  it('explains a transcode: reasons, target codecs, fallback attempts', () => {
    const transcode = plan({
      method: 'transcode',
      protocol: 'hls',
      container: 'ts',
      url: 'http://srv/Videos/i/master.m3u8?VideoCodec=h264&AudioCodec=aac&TranscodingMaxAudioChannels=6',
      transcodeReasons: ['VideoRangeTypeNotSupported', 'AudioCodecNotSupported'],
      isVideoDirect: false,
      isAudioDirect: false,
    });
    const sections = buildStats(
      input({
        engine: 'native-hls',
        maxBitrate: 20_000_000,
        snapshot: {
          ...input().snapshot,
          plan: transcode,
          stage: 'transcode',
          attempts: [
            {
              stage: 'direct',
              method: 'directPlay',
              error: { code: 'decode', detail: 'MediaError 3' },
            },
            { stage: 'remux', method: 'directStream', error: { code: 'startTimeout' } },
            { stage: 'transcode', method: 'transcode' },
          ],
        },
      }),
      i18n,
    );
    const rows = flat(sections);
    expect(rows['Playback › Method']).toBe('Transcode');
    expect(rows['Playback › Reasons']?.split('\n')).toEqual([
      'HDR format not supported',
      'Audio codec not supported',
    ]);
    expect(rows['Playback › Engine']).toBe('Native HLS');
    expect(rows['Playback › Container']).toBe('MKV → MPEG-TS');
    expect(rows['Playback › Bitrate limit']).toBe('20 Mbit/s');
    expect(rows['Playback › Attempts']?.split('\n')).toEqual([
      'Direct: Direct Play ✕ decode (MediaError 3)',
      'Remux: Remux (Direct Stream) ✕ startTimeout',
      'Transcode: Transcode',
    ]);
    expect(rows['Video › Handling']).toBe('Re-encoded → H264');
    expect(rows['Audio › Handling']).toBe('Re-encoded → AAC (6 ch)');
    const method = sections[0]?.rows.find((r) => r.label === 'Method');
    expect(method?.warn).toBe(true);
  });

  it('does not show a remux arrow for a direct play of a multi-name container', () => {
    // Jellyfin reports MP4 files as `mov,mp4,m4a,…`; the plan names the one it plays.
    const mp4 = plan({
      url: 'http://srv/Videos/i/stream.mp4?static=true',
      container: 'mp4',
      mediaSource: { container: 'mov,mp4,m4a,3gp,3g2,mj2', bitrate: 8_000_000, streams: [] },
    } as unknown as Partial<PlaybackPlan>);
    const rows = flat(buildStats(input({ snapshot: { ...input().snapshot, plan: mp4 } }), i18n));
    expect(rows['Playback › Container']).toBe('MP4');
  });

  it('does not show a remux arrow for a direct play of a file the server calls `mov`', () => {
    // PlaybackInfo can report an MP4 file as just `mov`; it is fetched as `.mp4` unchanged.
    const mov = plan({
      url: 'http://srv/Videos/i/stream.mp4?static=true',
      container: 'mp4',
      mediaSource: { container: 'mov', bitrate: 8_000_000, streams: [] },
    } as unknown as Partial<PlaybackPlan>);
    const rows = flat(buildStats(input({ snapshot: { ...input().snapshot, plan: mov } }), i18n));
    expect(rows['Playback › Container']).toBe('MP4');
  });

  it('shows the subtitle method and track', () => {
    const track = { index: 4, codec: 'SRT', language: 'deu' } as unknown as TrackOption;
    const rows = flat(
      buildStats(
        input({
          snapshot: {
            ...input().snapshot,
            subtitle: { index: 4, status: 'burnedIn' },
            subtitleTracks: [track],
          },
        }),
        i18n,
      ),
    );
    expect(rows['Subtitles › Method']).toBe('Burned in by the server · SRT German');
  });

  it('works before the stream is known and in the browser', () => {
    const rows = flat(
      buildStats(
        input({
          snapshot: { ...input().snapshot, plan: undefined, attempts: [] },
          device: { platformId: 'browser', userAgent: 'Mozilla/5.0 Chrome/120.0 Safari/537.36' },
        }),
        i18n,
      ),
    );
    expect(rows['Playback › Bitrate limit']).toBe('Automatic');
    expect(rows['Device › Platform']).toBe('Browser');
    expect(rows['Device › Browser']).toBe('Chromium 120');
  });

  it('names transcode reasons, containers and channel layouts readably', () => {
    expect(transcodeReasonLabel('ContainerBitrateExceedsLimit', i18n)).toBe(
      'Bitrate above the limit',
    );
    // A reason this client does not know yet stays raw.
    expect(transcodeReasonLabel('SomethingNew', i18n)).toBe('SomethingNew');
    expect(containerLabel('mov,mp4,m4a,3gp')).toBe('MOV');
    expect(containerLabel('webm')).toBe('WebM');
    expect(containerLabel('flv')).toBe('FLV');
    expect(containerLabel(undefined)).toBeUndefined();
    expect(audioChannelsLabel(6, '5.1(side)', i18n)).toBe('5.1');
    expect(audioChannelsLabel(2, 'stereo', i18n)).toBe('Stereo');
    expect(audioChannelsLabel(12, undefined, i18n)).toBe('12 ch');
    expect(audioChannelsLabel(undefined, undefined, i18n)).toBeUndefined();
  });

  it('formats codec levels and dynamic range', () => {
    expect(codecLevel('hevc', 153)).toBe('5.1');
    expect(codecLevel('h264', 41)).toBe('4.1');
    expect(codecLevel('h264', 40)).toBe('4.0');
    expect(codecLevel('h264', undefined)).toBeUndefined();
    expect(rangeLabel({ videoRangeType: 'HDR10' } as MediaStream)).toBe('HDR10');
    expect(rangeLabel({ videoRangeType: 'DOVI', dolbyVisionProfile: 5 } as MediaStream)).toBe(
      'Dolby Vision P5',
    );
    expect(rangeLabel(undefined)).toBeUndefined();
  });
});
