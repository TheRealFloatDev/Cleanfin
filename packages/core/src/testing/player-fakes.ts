// Test helpers for the player controller (not exported from the package).
import type { BaseItemDto, MediaStreamDto } from '../api/dto';
import { toMediaItem } from '../library/mapping';
import type { MediaItem, MediaStream } from '../library/types';
import type { MediaCapabilities } from '../playback/capabilities';
import type { PlaybackInfoOptions, PlaybackPlan } from '../playback/playback-info';
import type { PlaybackState } from '../playback/reporting';
import type { MediaSegment } from '../playback/segments';
import { TICKS_PER_SECOND } from '../util/ticks';
import type { PlayerApi } from '../player/api';
import type { PlayerClock, VideoBackend, VideoBackendEvent, VideoSource } from '../player/backend';

/** Deterministic timers: `advance(ms)` runs due callbacks in order. */
export class FakeClock implements PlayerClock {
  time = 0;
  private timers: { id: number; at: number; callback: () => void }[] = [];
  private nextId = 1;

  now(): number {
    return this.time;
  }

  setTimeout(callback: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.push({ id, at: this.time + ms, callback });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((t) => t.id !== handle);
  }

  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      const due = this.timers
        .filter((t) => t.at <= end)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      this.timers = this.timers.filter((t) => t !== due);
      this.time = due.at;
      due.callback();
    }
    this.time = end;
  }

  get pending(): number {
    return this.timers.length;
  }
}

/** Scriptable {@link VideoBackend}: records commands, `emit()` fires events. */
export class FakeBackend implements VideoBackend {
  readonly commands: string[] = [];
  readonly loads: VideoSource[] = [];
  currentTime = 0;
  duration = Number.NaN;
  audioTrackSupport = true;
  destroyed = false;
  /** Optional `bufferedEnd()`: set a function to let the controller poll the buffer. */
  bufferedEnd?: () => number;
  private listeners: ((event: VideoBackendEvent) => void)[] = [];

  load(source: VideoSource): void {
    this.loads.push(source);
    this.commands.push(`load ${source.kind} @${source.startSeconds}`);
    this.currentTime = source.startSeconds;
  }
  unload(): void {
    this.commands.push('unload');
  }
  play(): void {
    this.commands.push('play');
  }
  pause(): void {
    this.commands.push('pause');
  }
  seek(seconds: number): void {
    this.commands.push(`seek ${seconds}`);
  }
  setRate(rate: number): void {
    this.commands.push(`rate ${rate}`);
  }
  setAudioTrack(position: number): boolean {
    this.commands.push(`audioTrack ${position}`);
    return this.audioTrackSupport;
  }
  subscribe(listener: (event: VideoBackendEvent) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }
  destroy(): void {
    this.destroyed = true;
    this.commands.push('destroy');
  }

  emit(event: VideoBackendEvent): void {
    if (event.type === 'timeupdate') this.currentTime = event.positionSeconds;
    for (const listener of this.listeners) listener(event);
  }
  get listenerCount(): number {
    return this.listeners.length;
  }
  /** The commands since the last call. */
  take(): string[] {
    return this.commands.splice(0, this.commands.length);
  }
}

export const T = TICKS_PER_SECOND;

const STREAMS: Partial<MediaStreamDto>[] = [
  { Index: 0, Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160, IsDefault: true },
  { Index: 1, Type: 'Audio', Codec: 'eac3', Language: 'eng', Channels: 6, IsDefault: true },
  { Index: 2, Type: 'Audio', Codec: 'ac3', Language: 'ger', Channels: 6 },
  { Index: 3, Type: 'Subtitle', Codec: 'subrip', Language: 'eng', IsTextSubtitleStream: true },
  { Index: 4, Type: 'Subtitle', Codec: 'subrip', Language: 'ger', IsTextSubtitleStream: true },
  { Index: 5, Type: 'Subtitle', Codec: 'pgssub', Language: 'eng', IsTextSubtitleStream: false },
];

/** An episode (1400 s) with 2 audio tracks, 2 text and 1 PGS subtitle. */
export function episodeItem(
  id: string,
  options: { index?: number; positionSeconds?: number; kind?: 'Episode' | 'Movie' } = {},
): MediaItem {
  const dto: BaseItemDto = {
    Id: id,
    Name: id,
    Type: options.kind ?? 'Episode',
    MediaType: 'Video',
    SeriesId: 'series',
    ParentIndexNumber: 1,
    IndexNumber: options.index ?? 1,
    RunTimeTicks: 1400 * T,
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
        RunTimeTicks: 1400 * T,
        SupportsDirectPlay: true,
        SupportsDirectStream: true,
        SupportsTranscoding: true,
        DefaultAudioStreamIndex: 1,
        UseMostCompatibleTranscodingProfile: false,
        MediaStreams: STREAMS as MediaStreamDto[],
      },
    ],
    Trickplay: {
      [id]: {
        '320': {
          Width: 320,
          Height: 180,
          TileWidth: 10,
          TileHeight: 10,
          ThumbnailCount: 140,
          Interval: 10000,
        },
      },
    },
  };
  return toMediaItem(dto, 'srv');
}

export type PlanKind = 'directPlay' | 'remuxHls' | 'transcodeHls' | 'progressive';

/**
 * Builds the plan a server would return: by stage options (direct play →
 * remux HLS → transcode HLS); a selected PGS subtitle forces a transcode;
 * `kind` forces one shape.
 */
export function makePlan(
  item: MediaItem,
  options: PlaybackInfoOptions,
  playSessionId: string,
  kind?: PlanKind,
): PlaybackPlan {
  const source = item.mediaSources[0];
  if (!source) throw new Error('no source');
  const withDelivery = source.streams.map((s): MediaStream =>
    s.type === 'subtitle'
      ? { ...s, deliveryMethod: s.isTextSubtitle === false ? 'Encode' : 'External' }
      : s,
  );
  const burnIn = withDelivery.filter((s) => s.deliveryMethod === 'Encode').map((s) => s.index);
  const subtitleIndex = options.subtitleStreamIndex ?? -1;
  const burning = burnIn.includes(subtitleIndex);
  let shape: PlanKind =
    kind ??
    (options.enableDirectPlay === false
      ? options.enableDirectStream === false
        ? 'transcodeHls'
        : 'remuxHls'
      : 'directPlay');
  if (burning) shape = kind === 'progressive' ? 'progressive' : 'transcodeHls';
  const audioIndex = options.audioStreamIndex ?? source.defaultAudioStreamIndex;
  const base = `http://jf/Videos/${item.id}`;
  const url =
    shape === 'directPlay'
      ? `${base}/stream.mkv?static=true&mediaSourceId=${item.id}&ApiKey=tok`
      : shape === 'progressive'
        ? `${base}/stream.mp4?PlaySessionId=${playSessionId}&AudioStreamIndex=${audioIndex ?? ''}&ApiKey=tok`
        : `${base}/master.m3u8?PlaySessionId=${playSessionId}&AudioStreamIndex=${audioIndex ?? ''}&ApiKey=tok`;
  return {
    itemId: item.id,
    method:
      shape === 'directPlay' ? 'directPlay' : shape === 'remuxHls' ? 'directStream' : 'transcode',
    url,
    protocol: shape === 'remuxHls' || shape === 'transcodeHls' ? 'hls' : 'http',
    container: shape === 'directPlay' ? 'mkv' : 'mp4',
    mediaSource: { ...source, streams: withDelivery },
    playSessionId,
    transcodeReasons: shape === 'directPlay' ? [] : ['ContainerNotSupported'],
    isVideoDirect: shape === 'directPlay' || shape === 'remuxHls',
    isAudioDirect: shape === 'directPlay' || shape === 'remuxHls',
    audioStream: withDelivery.find((s) => s.type === 'audio' && s.index === audioIndex),
    subtitleStream: burning
      ? withDelivery.find((s) => s.type === 'subtitle' && s.index === subtitleIndex)
      : undefined,
    subtitleBurnedIn: burning,
    burnInSubtitleIndexes: burnIn,
    externalSubtitles: withDelivery
      .filter((s) => s.deliveryMethod === 'External')
      .map((s) => ({
        index: s.index,
        // Like Jellyfin: progressive transcodes get cues shifted to the stream start.
        url: `${base}/${item.id}/Subtitles/${s.index}/${shape === 'progressive' ? Math.round((options.startSeconds ?? 0) * TICKS_PER_SECOND) : 0}/Stream.vtt?ApiKey=tok`,
        format: 'vtt',
        language: s.language,
        isDefault: s.isDefault,
        isForced: s.isForced,
        isHearingImpaired: false,
      })),
    startSeconds: options.startSeconds ?? 0,
  };
}

function describeState(state: PlaybackState & { failed?: boolean }): string {
  const parts = [
    state.itemId,
    state.playSessionId ?? '-',
    `pos=${Math.round(state.positionSeconds * 10) / 10}`,
    `paused=${String(state.isPaused ?? false)}`,
    `a=${String(state.audioStreamIndex)}`,
    `s=${String(state.subtitleStreamIndex)}`,
  ];
  if (state.failed) parts.push('failed');
  return parts.join(' ');
}

interface Gate {
  promise: Promise<void>;
  release: () => void;
}

/** Fake {@link PlayerApi}: records calls as readable strings; responses can be held. */
export function createFakeApi(config: {
  items: readonly MediaItem[];
  segments?: Readonly<Record<string, readonly MediaSegment[]>>;
  /** itemId → next episode id. */
  next?: Readonly<Record<string, string>>;
  planKind?: (itemId: string, options: PlaybackInfoOptions) => PlanKind | undefined;
  vtt?: string;
}) {
  const calls: string[] = [];
  const reports: (PlaybackState & { failed?: boolean; kind: string })[] = [];
  const gates = new Map<string, Gate>();
  let sessions = 0;
  const playbackRequests: PlaybackInfoOptions[] = [];

  const waitGate = async (name: string, signal?: AbortSignal): Promise<void> => {
    const gate = gates.get(name);
    if (!gate) return;
    await new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort);
      void gate.promise.then(resolve);
    });
  };
  const findItem = (id: string): MediaItem => {
    const item = config.items.find((i) => i.id === id);
    if (!item) throw new Error(`unknown item ${id}`);
    return item;
  };

  const api: PlayerApi = {
    async getItem(itemId, signal) {
      calls.push(`getItem ${itemId}`);
      await waitGate('getItem', signal);
      return findItem(itemId);
    },
    async getPlaybackInfo(itemId, options) {
      playbackRequests.push(options);
      const stage =
        options.allowVideoStreamCopy === false
          ? 'transcode'
          : options.enableDirectPlay === false
            ? 'remux'
            : 'direct';
      calls.push(
        `playbackInfo ${itemId} ${stage} start=${String(options.startSeconds)} a=${String(options.audioStreamIndex)} s=${String(options.subtitleStreamIndex)}`,
      );
      await waitGate('getPlaybackInfo', options.signal);
      sessions++;
      return makePlan(
        findItem(itemId),
        options,
        `ps${sessions}`,
        config.planKind?.(itemId, options),
      );
    },
    async getMediaSegments(itemId, signal) {
      await waitGate('getMediaSegments', signal);
      return [...(config.segments?.[itemId] ?? [])];
    },
    async getEpisodeAfter(episode, options) {
      await waitGate('getEpisodeAfter', options.signal);
      const nextId = config.next?.[episode.id];
      return nextId ? findItem(nextId) : undefined;
    },
    reportStart(state) {
      calls.push(`start ${describeState(state)}`);
      reports.push({ ...state, kind: 'start' });
      return Promise.resolve();
    },
    reportProgress(state) {
      calls.push(`progress ${describeState(state)}`);
      reports.push({ ...state, kind: 'progress' });
      return Promise.resolve();
    },
    reportStopped(state) {
      calls.push(`stopped ${describeState(state)}`);
      reports.push({ ...state, kind: 'stopped' });
      return Promise.resolve();
    },
    stopTranscoding(playSessionId) {
      calls.push(`stopTranscoding ${playSessionId}`);
      return Promise.resolve();
    },
    pingSession(playSessionId) {
      calls.push(`ping ${playSessionId}`);
      return Promise.resolve();
    },
    async fetchText(url, signal) {
      calls.push(`fetchText ${url.replace(/\?.*$/, '')}`);
      await waitGate('fetchText', signal);
      return config.vtt ?? '';
    },
  };

  return {
    api,
    calls,
    reports,
    playbackRequests,
    /** Holds responses of `name` until the returned function is called. */
    hold(name: keyof PlayerApi): () => void {
      let release = (): void => undefined;
      const promise = new Promise<void>((resolve) => {
        release = () => {
          gates.delete(name);
          resolve();
        };
      });
      gates.set(name, { promise, release });
      return release;
    },
    /** Calls since the last `take()`. */
    take(): string[] {
      return calls.splice(0, calls.length);
    },
  };
}

export const WEBOS_CAPS: MediaCapabilities = {
  containers: ['mp4', 'mkv', 'ts', 'hls'],
  video: [
    { codec: 'h264', profiles: ['high'], maxWidth: 3840, maxHeight: 2160, maxBitDepth: 8 },
    {
      codec: 'hevc',
      profiles: ['main', 'main 10'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
    },
  ],
  audio: ['aac', 'ac3', 'eac3'],
  audioPassthrough: ['ac3', 'eac3'],
  hdr: ['hdr10'],
  canSwitchAudioTracks: true,
};

/** Fails the test if `value` is missing; returns it typed. */
export function defined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

/** Last element of a list. */
export function last<T>(list: readonly T[]): T | undefined {
  return list[list.length - 1];
}

/** Lets pending promise callbacks run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
