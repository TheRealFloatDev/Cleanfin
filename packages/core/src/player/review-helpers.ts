// Harness for review.test.ts (controller.test.ts setup plus custom items,
// capabilities and API overrides). Test-only.
import type { BaseItemDto, MediaStreamDto } from '../api/dto';
import { toMediaItem } from '../library/mapping';
import type { MediaItem } from '../library/types';
import type { MediaCapabilities } from '../playback/capabilities';
import type { PlaybackInfoOptions } from '../playback/playback-info';
import type { MediaSegment } from '../playback/segments';
import { createUserSession } from '../session';
import { TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import {
  createFakeApi,
  episodeItem,
  FakeBackend,
  FakeClock,
  flush,
  T,
  WEBOS_CAPS,
  type PlanKind,
} from '../testing/player-fakes';
import type { PlayerApi } from './api';
import { createPlayerController } from './controller';
import type { PlayerSettings, PlayerSnapshot } from './types';

export const session = createUserSession(
  {
    id: 'srv:u',
    server: { id: 'srv', name: 'S', address: 'http://jf', version: '10.11.0' },
    user: { id: 'u', name: 'U' },
    accessToken: 'tok',
    lastUsedAt: 0,
  },
  { device: TEST_DEVICE, client: TEST_CLIENT },
);

export const BASE_SETTINGS: PlayerSettings = {
  tracks: { subtitleMode: 'off', audioLanguage: 'en' },
  autoplayNextEpisode: true,
  stillWatchingAfterEpisodes: 3,
};

const REPORT = /^(start|progress|stopped|stopTranscoding) /;
export const reportsOf = (calls: readonly string[]): string[] =>
  calls.filter((c) => REPORT.test(c));
export const requestsOf = (calls: readonly string[]): string[] =>
  calls.filter((c) => !REPORT.test(c));

/** A movie/episode with custom streams (1400 s unless given). */
export function customItem(
  id: string,
  streams: Partial<MediaStreamDto>[],
  options: {
    kind?: 'Episode' | 'Movie';
    index?: number;
    positionSeconds?: number;
    runtimeSeconds?: number;
    defaultAudio?: number;
  } = {},
): MediaItem {
  const runtime = options.runtimeSeconds ?? 1400;
  const dto: BaseItemDto = {
    Id: id,
    Name: id,
    Type: options.kind ?? 'Movie',
    MediaType: 'Video',
    SeriesId: 'series',
    ParentIndexNumber: 1,
    IndexNumber: options.index ?? 1,
    RunTimeTicks: runtime * T,
    UserData: {
      PlaybackPositionTicks: (options.positionSeconds ?? 0) * T,
      PlayCount: 0,
      IsFavorite: false,
      Played: false,
    },
    MediaSources: [
      {
        Id: id,
        Container: 'mkv',
        RunTimeTicks: runtime * T,
        SupportsDirectPlay: true,
        SupportsDirectStream: true,
        SupportsTranscoding: true,
        DefaultAudioStreamIndex: options.defaultAudio,
        UseMostCompatibleTranscodingProfile: false,
        MediaStreams: streams as MediaStreamDto[],
      },
    ],
  };
  return toMediaItem(dto, 'srv');
}

export function setup(
  options: {
    settings?: Partial<PlayerSettings>;
    segments?: Record<string, MediaSegment[]>;
    next?: Record<string, string>;
    planKind?: (itemId: string, o: PlaybackInfoOptions) => PlanKind | undefined;
    positionSeconds?: number;
    items?: MediaItem[];
    caps?: MediaCapabilities;
    vtt?: string;
    api?: (api: PlayerApi) => Partial<PlayerApi>;
  } = {},
) {
  const items = options.items ?? [
    episodeItem('ep1', { index: 1, positionSeconds: options.positionSeconds ?? 0 }),
    episodeItem('ep2', { index: 2 }),
    episodeItem('ep3', { index: 3 }),
    episodeItem('ep4', { index: 4 }),
  ];
  const fake = createFakeApi({
    items,
    segments: options.segments,
    next: options.next,
    planKind: options.planKind,
    vtt: options.vtt ?? 'WEBVTT\n\n00:10:00.000 --> 00:10:05.000\nHello\n',
  });
  const backend = new FakeBackend();
  const clock = new FakeClock();
  const logs: string[] = [];
  const settings: PlayerSettings = { ...BASE_SETTINGS, ...options.settings };
  const controller = createPlayerController({
    session,
    backend,
    clock,
    api: { ...fake.api, ...options.api?.(fake.api) },
    getCapabilities: () => options.caps ?? WEBOS_CAPS,
    settings: () => settings,
    log: (message) => logs.push(message),
  });
  const snapshots: PlayerSnapshot[] = [];
  controller.subscribe((s) => snapshots.push(s));

  const startPlaying = async (id = 'ep1', startOptions = {}): Promise<void> => {
    await controller.start(id, startOptions);
    await flush();
    const source = backend.loads[backend.loads.length - 1];
    backend.emit({ type: 'loaded', durationSeconds: 1400 });
    backend.emit({ type: 'playing' });
    const at = source?.startSeconds ?? 0;
    backend.emit({ type: 'timeupdate', positionSeconds: at, bufferedSeconds: at + 10 });
    backend.emit({ type: 'timeupdate', positionSeconds: at + 1, bufferedSeconds: at + 10 });
    await flush();
  };
  const playTo = (from: number, to: number): void => {
    for (let t = from; t <= to; t++) {
      backend.emit({ type: 'timeupdate', positionSeconds: t, bufferedSeconds: t + 10 });
    }
  };
  return { controller, backend, clock, fake, snapshots, startPlaying, playTo, logs, settings };
}
