import { describe, expect, it } from 'vitest';
import type { MediaSourceInfo, PlaybackInfoResponse } from '../api/dto';
import { createApiClient } from '../http/client';
import type { UserSession } from '../session';
import { createMockFetch, TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { secondsToTicks, ticksToSeconds } from '../util/ticks';
import { buildDeviceProfile } from './device-profile';
import { getPlaybackInfo, normalizePlaybackInfo, PlaybackError } from './playback-info';
import {
  playbackStateFromPlan,
  reportPlaybackProgress,
  reportPlaybackStart,
  reportPlaybackStopped,
  stopTranscoding,
} from './reporting';

function setup() {
  const mock = createMockFetch();
  const api = createApiClient({
    address: 'http://srv:8096',
    accessToken: 'tok',
    device: TEST_DEVICE,
    client: TEST_CLIENT,
    fetch: mock.fetch,
  });
  const session: UserSession = { api, serverId: 'srv1', userId: 'u1' };
  return { mock, api, session };
}

const STREAMS: MediaSourceInfo['MediaStreams'] = [
  {
    Index: 0,
    Type: 'Video',
    Codec: 'hevc',
    Profile: 'Main 10',
    Level: 153,
    BitDepth: 10,
    Width: 3840,
    Height: 2160,
    BitRate: 60_000_000,
    VideoRange: 'HDR',
    VideoRangeType: 'DOVIWithHDR10',
    AudioSpatialFormat: 'None',
  },
  {
    Index: 1,
    Type: 'Audio',
    Codec: 'truehd',
    Channels: 8,
    IsDefault: true,
    VideoRange: 'Unknown',
    VideoRangeType: 'Unknown',
    AudioSpatialFormat: 'DolbyAtmos',
  },
  {
    Index: 2,
    Type: 'Audio',
    Codec: 'eac3',
    Channels: 6,
    BitRate: 768_000,
    VideoRange: 'Unknown',
    VideoRangeType: 'Unknown',
    AudioSpatialFormat: 'DolbyAtmos',
  },
  {
    Index: 3,
    Type: 'Subtitle',
    Codec: 'subrip',
    Language: 'ger',
    DisplayTitle: 'Deutsch - SUBRIP',
    IsDefault: true,
    DeliveryMethod: 'External',
    DeliveryUrl: '/Videos/m1/src1/Subtitles/3/0/Stream.vtt',
    IsExternalUrl: false,
    VideoRange: 'Unknown',
    VideoRangeType: 'Unknown',
    AudioSpatialFormat: 'None',
  },
  {
    Index: 4,
    Type: 'Subtitle',
    Codec: 'PGSSUB',
    Language: 'eng',
    DeliveryMethod: 'Encode',
    VideoRange: 'Unknown',
    VideoRangeType: 'Unknown',
    AudioSpatialFormat: 'None',
  },
];

function source(extra: Partial<MediaSourceInfo>): MediaSourceInfo {
  return {
    Id: 'src1',
    Container: 'mkv',
    ETag: 'etag1',
    RunTimeTicks: 72_000_000_000,
    UseMostCompatibleTranscodingProfile: false,
    SupportsDirectPlay: false,
    SupportsDirectStream: false,
    SupportsTranscoding: true,
    DefaultAudioStreamIndex: 1,
    DefaultSubtitleStreamIndex: 3,
    MediaStreams: STREAMS,
    ...extra,
  };
}

describe('normalizePlaybackInfo', () => {
  it('builds a static URL for direct play', () => {
    const { api } = setup();
    const response: PlaybackInfoResponse = {
      PlaySessionId: 'ps1',
      MediaSources: [source({ SupportsDirectPlay: true, SupportsDirectStream: true })],
    };
    const plan = normalizePlaybackInfo(api, 'm1', response, {
      audioStreamIndex: 2,
      startSeconds: 30,
    });
    expect(plan).toMatchObject({
      method: 'directPlay',
      protocol: 'http',
      container: 'mkv',
      playSessionId: 'ps1',
      transcodeReasons: [],
      isVideoDirect: true,
      isAudioDirect: true,
      subtitleBurnedIn: false,
      startSeconds: 30,
    });
    const url = new URL(plan.url);
    expect(url.pathname).toBe('/Videos/m1/stream.mkv');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      static: 'true',
      mediaSourceId: 'src1',
      deviceId: 'device-1',
      Tag: 'etag1',
      PlaySessionId: 'ps1',
      api_key: 'tok',
    });
    expect(plan.audioStream).toMatchObject({ index: 2, codec: 'eac3' });
    expect(plan.subtitleStream).toMatchObject({ index: 3, language: 'ger' });
    expect(plan.externalSubtitles).toEqual([
      {
        index: 3,
        url: 'http://srv:8096/Videos/m1/src1/Subtitles/3/0/Stream.vtt?api_key=tok',
        format: 'vtt',
        language: 'ger',
        title: undefined,
        displayTitle: 'Deutsch - SUBRIP',
        isDefault: true,
        isForced: false,
        isHearingImpaired: false,
      },
    ]);
  });

  it('maps an MP4 container to the .mp4 extension', () => {
    const { api } = setup();
    const plan = normalizePlaybackInfo(api, 'm1', {
      MediaSources: [source({ SupportsDirectPlay: true, Container: 'mov,mp4,m4a,3gp,3g2,mj2' })],
    });
    expect(new URL(plan.url).pathname).toBe('/Videos/m1/stream.mp4');
  });

  /** HLS URL as Jellyfin 10.11 builds it (StreamInfo.ToUrl) for the WEBOS6-like profile. */
  const HEVC_COPY_OPTIONS =
    'hevc-level=153&hevc-videobitdepth=10&hevc-profile=main10' +
    '&hevc-rangetype=SDR,HDR10,HDR10Plus,HLG,DOVI,DOVIWithHDR10,DOVIWithHLG,DOVIWithSDR,DOVIWithHDR10Plus';
  const hlsUrl = (params: string) =>
    `/videos/m1/master.m3u8?DeviceId=device-1&MediaSourceId=src1&${params}` +
    '&VideoBitrate=399232000&AudioBitrate=768000&SegmentContainer=mp4&PlaySessionId=ps2&ApiKey=tok';

  it('classifies a remux from the URL, even with video transcode reasons (DV from MKV)', () => {
    const { api } = setup();
    const url = hlsUrl(
      `VideoCodec=h264,hevc&AudioCodec=eac3&AudioStreamIndex=2&${HEVC_COPY_OPTIONS}` +
        '&eac3-audiochannels=6&TranscodeReasons=VideoRangeTypeNotSupported',
    );
    const plan = normalizePlaybackInfo(
      api,
      'm1',
      {
        PlaySessionId: 'ps2',
        MediaSources: [
          source({
            SupportsDirectStream: true,
            TranscodingUrl: url,
            TranscodingSubProtocol: 'hls',
            TranscodingContainer: 'mp4',
          }),
        ],
      },
      { audioStreamIndex: 2 },
    );
    expect(plan).toMatchObject({
      method: 'directStream',
      protocol: 'hls',
      container: 'mp4',
      transcodeReasons: ['VideoRangeTypeNotSupported'],
      isVideoDirect: true,
      isAudioDirect: true,
    });
    // Token already present: not appended twice.
    expect(plan.url).toBe(`http://srv:8096${url}`);
  });

  it('detects video and audio re-encodes from the URL', () => {
    const { api } = setup();
    const plan = (url: string) =>
      normalizePlaybackInfo(api, 'm1', {
        MediaSources: [
          source({
            TranscodingUrl: url,
            TranscodingSubProtocol: 'hls',
            TranscodingContainer: 'mp4',
          }),
        ],
      });

    // TrueHD is not in the audio list: re-encoded; video copied.
    const audioOnly = plan(
      hlsUrl(
        `VideoCodec=h264,hevc&AudioCodec=ac3,eac3,aac&AudioStreamIndex=1&${HEVC_COPY_OPTIONS}` +
          '&TranscodingMaxAudioChannels=8&TranscodeReasons=AudioCodecNotSupported',
      ),
    );
    expect(audioOnly).toMatchObject({
      method: 'transcode',
      isVideoDirect: true,
      isAudioDirect: false,
    });
    expect(audioOnly.audioStream?.codec).toBe('truehd');

    // HEVC source, H.264 only: video re-encoded.
    expect(plan(hlsUrl('VideoCodec=h264&AudioCodec=eac3&AudioStreamIndex=2')).isVideoDirect).toBe(
      false,
    );
    // Level / bit depth / size / range limits below the source: re-encoded.
    for (const limit of [
      'hevc-level=150',
      'hevc-videobitdepth=8',
      'MaxHeight=1080',
      'hevc-rangetype=SDR',
    ]) {
      const url = hlsUrl(`VideoCodec=h264,hevc&AudioCodec=eac3&AudioStreamIndex=2&${limit}`);
      expect(plan(url).isVideoDirect, limit).toBe(false);
    }
    const base = '/videos/m1/master.m3u8?VideoCodec=h264,hevc';
    expect(plan(`${base}&VideoBitrate=20000000`).isVideoDirect).toBe(false);
    expect(plan(`${base}&allowVideoStreamCopy=false`).isVideoDirect).toBe(false);
    // 6-channel EAC3 above the channel limit: re-encoded.
    expect(
      plan(`${base}&AudioCodec=ac3,eac3&AudioStreamIndex=2&TranscodingMaxAudioChannels=2`)
        .isAudioDirect,
    ).toBe(false);
    expect(
      plan(`${base}&AudioCodec=ac3,eac3&AudioStreamIndex=2&TranscodingMaxAudioChannels=8`)
        .isAudioDirect,
    ).toBe(true);
    // Jellyfin overwrites the stream's Channels with the target count when the
    // source exceeds TranscodingMaxAudioChannels (observed on demo.jellyfin.org).
    const overwritten = normalizePlaybackInfo(api, 'm1', {
      MediaSources: [
        source({
          MediaStreams: STREAMS.map((s) => (s.Index === 2 ? { ...s, Channels: 2 } : s)),
          TranscodingUrl:
            `${base}&AudioCodec=ac3,eac3,aac&AudioStreamIndex=2&TranscodingMaxAudioChannels=2` +
            '&eac3-audiochannels=2&TranscodeReasons=AudioChannelsNotSupported',
          TranscodingSubProtocol: 'hls',
        }),
      ],
    });
    expect(overwritten.isAudioDirect).toBe(false);
  });

  it('reports "unknown" where the URL does not decide it', () => {
    const { api } = setup();
    // DOVIWithHDR10 is not listed, but HDR10 is: copy allowed (server fallback rule).
    const fallback = normalizePlaybackInfo(api, 'm1', {
      MediaSources: [
        source({
          TranscodingUrl:
            '/videos/m1/master.m3u8?VideoCodec=hevc&AudioCodec=eac3&AudioStreamIndex=2&hevc-rangetype=SDR,HDR10',
          TranscodingSubProtocol: 'hls',
        }),
      ],
    });
    expect(fallback.isVideoDirect).toBe(true);

    // Profile 7 with HDR10+ but the client lists neither: depends on the
    // server's ffmpeg (dynamic metadata removal) – not decidable.
    const p7 = normalizePlaybackInfo(api, 'm1', {
      MediaSources: [
        source({
          MediaStreams: STREAMS.map((s) =>
            s.Index === 0 ? { ...s, VideoRangeType: 'DOVIWithELHDR10Plus' as const } : s,
          ),
          TranscodingUrl:
            '/videos/m1/master.m3u8?VideoCodec=hevc&AudioCodec=eac3&AudioStreamIndex=2&hevc-rangetype=SDR,HDR10,DOVIWithEL',
          TranscodingSubProtocol: 'hls',
        }),
      ],
    });
    expect(p7.isVideoDirect).toBeUndefined();
    expect(p7.method).toBe('transcode');

    // No codec lists at all.
    const bare = normalizePlaybackInfo(api, 'm1', {
      MediaSources: [source({ TranscodingUrl: '/videos/m1/stream.mp4?PlaySessionId=x' })],
    });
    expect(bare.isVideoDirect).toBeUndefined();
    expect(bare.isAudioDirect).toBeUndefined();
  });

  it('marks burned-in subtitles and the tracks that would be burned in', () => {
    const { api } = setup();
    const burnIn = normalizePlaybackInfo(
      api,
      'm1',
      {
        MediaSources: [
          source({
            TranscodingUrl: hlsUrl(
              `VideoCodec=h264,hevc&AudioCodec=eac3&AudioStreamIndex=2&SubtitleStreamIndex=4&SubtitleMethod=Encode&${HEVC_COPY_OPTIONS}`,
            ),
            TranscodingSubProtocol: 'hls',
          }),
        ],
      },
      { subtitleStreamIndex: 4 },
    );
    expect(burnIn).toMatchObject({
      method: 'transcode',
      subtitleBurnedIn: true,
      isVideoDirect: false,
      isAudioDirect: true,
      burnInSubtitleIndexes: [4],
    });
    expect(burnIn.subtitleStream?.index).toBe(4);

    const direct = normalizePlaybackInfo(
      api,
      'm1',
      { MediaSources: [source({ SupportsDirectPlay: true, DefaultSubtitleStreamIndex: -1 })] },
      { subtitleStreamIndex: -1 },
    );
    expect(direct.subtitleStream).toBeUndefined();
    expect(direct.subtitleBurnedIn).toBe(false);
    expect(direct.burnInSubtitleIndexes).toEqual([4]);
  });

  it('appends the token only to URLs on the server (origin and path prefix)', () => {
    const api = createApiClient({
      address: 'http://srv:8096/jf',
      accessToken: 'tok',
      device: TEST_DEVICE,
      client: TEST_CLIENT,
      fetch: createMockFetch().fetch,
    });
    const urlFor = (TranscodingUrl: string) =>
      normalizePlaybackInfo(api, 'm1', {
        MediaSources: [source({ TranscodingUrl, TranscodingSubProtocol: 'hls' })],
      }).url;
    expect(urlFor('/videos/m1/master.m3u8?a=1')).toBe(
      'http://srv:8096/jf/videos/m1/master.m3u8?a=1&api_key=tok',
    );
    expect(urlFor('http://srv:8096/jf/videos/m1/master.m3u8')).toBe(
      'http://srv:8096/jf/videos/m1/master.m3u8?api_key=tok',
    );
    for (const foreign of [
      'http://srv:8096.evil.example/jf/videos/m1/master.m3u8',
      'http://srv:8096/jfx/videos/m1/master.m3u8',
      'https://srv:8096/jf/videos/m1/master.m3u8',
      'http://srv:80960/jf/videos/m1/master.m3u8',
    ]) {
      expect(urlFor(foreign)).toBe(foreign);
    }
  });

  it('honours "no subtitles" and the requested media source', () => {
    const { api } = setup();
    const plan = normalizePlaybackInfo(
      api,
      'm1',
      {
        MediaSources: [
          source({ Id: 'a', SupportsDirectPlay: true }),
          source({ Id: 'b', SupportsDirectPlay: true }),
        ],
      },
      { mediaSourceId: 'b', subtitleStreamIndex: -1 },
    );
    expect(plan.mediaSource.id).toBe('b');
    expect(plan.subtitleStream).toBeUndefined();
    expect(plan.audioStream?.index).toBe(1);
  });

  it('throws PlaybackError for error codes and unplayable sources', () => {
    const { api } = setup();
    expect(() => normalizePlaybackInfo(api, 'm1', { ErrorCode: 'NotAllowed' })).toThrow(
      PlaybackError,
    );
    expect(() => normalizePlaybackInfo(api, 'm1', { MediaSources: [] })).toThrow(PlaybackError);
    const error = (() => {
      try {
        normalizePlaybackInfo(api, 'm1', { MediaSources: [source({})] });
      } catch (e) {
        return e;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(PlaybackError);
    expect((error as PlaybackError).code).toBe('NoCompatibleStream');
  });
});

describe('getPlaybackInfo', () => {
  it('posts the device profile, start ticks and stream indexes', async () => {
    const { mock, session } = setup();
    mock.on('POST', '/Items/m1/PlaybackInfo', {
      PlaySessionId: 'ps',
      MediaSources: [source({ SupportsDirectPlay: true })],
    });
    const deviceProfile = buildDeviceProfile({
      containers: ['mp4'],
      video: [{ codec: 'h264', profiles: [], maxWidth: 1920, maxHeight: 1080, maxBitDepth: 8 }],
      audio: ['aac'],
      audioPassthrough: [],
      hdr: [],
    });
    const plan = await getPlaybackInfo(session, 'm1', {
      deviceProfile,
      startSeconds: 90.5,
      audioStreamIndex: 2,
      subtitleStreamIndex: -1,
      maxStreamingBitrate: 20_000_000,
    });
    expect(plan.method).toBe('directPlay');
    const request = mock.last('/Items/m1/PlaybackInfo');
    expect(request?.url.searchParams.get('userId')).toBe('u1');
    expect(request?.body).toMatchObject({
      UserId: 'u1',
      DeviceProfile: deviceProfile,
      StartTimeTicks: 905_000_000,
      AudioStreamIndex: 2,
      SubtitleStreamIndex: -1,
      MaxStreamingBitrate: 20_000_000,
      EnableDirectPlay: true,
      EnableTranscoding: true,
    });
  });

  it('sends SubtitleStreamIndex -1 when no subtitle is chosen (no server-side burn-in)', async () => {
    const { mock, session } = setup();
    mock.on('POST', '/Items/m1/PlaybackInfo', {
      MediaSources: [source({ SupportsDirectPlay: true, DefaultSubtitleStreamIndex: -1 })],
    });
    const plan = await getPlaybackInfo(session, 'm1', {
      deviceProfile: buildDeviceProfile({
        containers: ['mkv'],
        video: [{ codec: 'hevc', profiles: [], maxWidth: 3840, maxHeight: 2160, maxBitDepth: 10 }],
        audio: ['eac3'],
        audioPassthrough: [],
        hdr: [],
      }),
    });
    expect(mock.last('/Items/m1/PlaybackInfo')?.body).toMatchObject({ SubtitleStreamIndex: -1 });
    expect(plan.subtitleStream).toBeUndefined();
    expect(plan.burnInSubtitleIndexes).toEqual([4]);
  });
});

describe('reporting', () => {
  it('reports start, progress and stop with ticks', async () => {
    const { mock, session, api } = setup();
    mock
      .on('POST', '/Sessions/Playing', new Response(null, { status: 204 }))
      .on('POST', '/Sessions/Playing/Progress', new Response(null, { status: 204 }))
      .on('POST', '/Sessions/Playing/Stopped', new Response(null, { status: 204 }))
      .on('DELETE', '/Videos/ActiveEncodings', new Response(null, { status: 204 }));
    const plan = normalizePlaybackInfo(
      api,
      'm1',
      { PlaySessionId: 'ps', MediaSources: [source({ SupportsDirectPlay: true })] },
      { startSeconds: 12 },
    );
    const state = playbackStateFromPlan(plan);
    await reportPlaybackStart(session, state);
    expect(mock.last('/Sessions/Playing')?.body).toEqual({
      ItemId: 'm1',
      MediaSourceId: 'src1',
      PlaySessionId: 'ps',
      LiveStreamId: null,
      PlayMethod: 'DirectPlay',
      PositionTicks: 120_000_000,
      IsPaused: false,
      IsMuted: false,
      VolumeLevel: null,
      AudioStreamIndex: 1,
      SubtitleStreamIndex: 3,
      CanSeek: true,
    });
    await reportPlaybackProgress(session, { ...state, positionSeconds: 60.25, isPaused: true });
    expect(mock.last('/Sessions/Playing/Progress')?.body).toMatchObject({
      PositionTicks: 602_500_000,
      IsPaused: true,
    });
    await reportPlaybackStopped(session, { ...state, positionSeconds: 100 });
    expect(mock.last('/Sessions/Playing/Stopped')?.body).toEqual({
      ItemId: 'm1',
      MediaSourceId: 'src1',
      PlaySessionId: 'ps',
      LiveStreamId: null,
      PositionTicks: 1_000_000_000,
      Failed: false,
    });
    await stopTranscoding(session, 'ps');
    expect(
      Object.fromEntries(mock.last('/Videos/ActiveEncodings')?.url.searchParams ?? []),
    ).toEqual({
      deviceId: 'device-1',
      playSessionId: 'ps',
    });
  });

  it('converts ticks and seconds', () => {
    expect(ticksToSeconds(10_000_000)).toBe(1);
    expect(secondsToTicks(1.5)).toBe(15_000_000);
    expect(secondsToTicks(-3)).toBe(0);
    expect(secondsToTicks(Number.NaN)).toBe(0);
  });
});
