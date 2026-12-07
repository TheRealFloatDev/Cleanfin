import type {
  MediaCapabilities,
  MediaStream,
  PlaybackAttempt,
  PlayerSnapshot,
} from '@cleanfin/core';
import { channelLabel } from '@cleanfin/core';
import type { I18n, MessageKey } from '../i18n';
import { bitrateLabel, languageName } from './format';
import type { PlaybackEngine } from './html-video-backend';
import { ORIGINAL_BITRATE } from './quality';

export interface StatsRow {
  readonly label: string;
  readonly value: string;
  /** Highlight (e.g. a re-encode or dropped frames). */
  readonly warn?: boolean;
}

export interface StatsSection {
  readonly title: string;
  readonly rows: readonly StatsRow[];
}

export interface StatsDevice {
  readonly platformId: string;
  readonly webosVersion?: number | undefined;
  readonly chromium?: number | null | undefined;
  readonly model?: string | null | undefined;
  readonly firmware?: string | null | undefined;
  readonly userAgent?: string | undefined;
}

export interface StatsInput {
  readonly snapshot: Pick<
    PlayerSnapshot,
    | 'plan'
    | 'stage'
    | 'attempts'
    | 'positionSeconds'
    | 'bufferedSeconds'
    | 'subtitle'
    | 'audioStreamIndex'
    | 'subtitleTracks'
    | 'rate'
  > &
    Partial<Pick<PlayerSnapshot, 'maxBitrateOverride' | 'rebuffer' | 'bufferLevelUnknown'>>;
  readonly capabilities?: Pick<MediaCapabilities, 'audioPassthrough'> | undefined;
  readonly engine?: PlaybackEngine | undefined;
  /** Live values of the `<video>` element. */
  readonly video?:
    | {
        readonly width: number;
        readonly height: number;
        readonly droppedFrames?: number | undefined;
        readonly totalFrames?: number | undefined;
      }
    | undefined;
  readonly device: StatsDevice;
  readonly appVersion: string;
  readonly serverVersion?: string | undefined;
  /** Bitrate limit from the settings (bit/s), `null` = automatic. */
  readonly maxBitrate: number | null;
  /** "Buffer after a stall" setting (seconds), `0`/absent = off. */
  readonly rebufferSeconds?: number | undefined;
}

type StatsI18n = Pick<I18n, 't' | 'has' | 'formatNumber' | 'formatClock'>;

/** `12 s ahead`, plus the target of the buffer hold after a stall when it is on. */
function bufferValue(input: StatsInput, i18n: StatsI18n): string {
  const { snapshot } = input;
  // The TV reports no buffer level for this stream: holds are off (see the setting).
  if (snapshot.bufferLevelUnknown === true) return i18n.t('player.stats.bufferUnknown');
  const ahead = i18n.t('player.stats.bufferAhead', {
    value: i18n.formatNumber(Math.max(0, snapshot.bufferedSeconds - snapshot.positionSeconds), {
      maximumFractionDigits: 1,
    }),
  });
  // A hold may wait for less than the setting (a buffer cap the TV showed).
  const target = snapshot.rebuffer?.targetSeconds ?? input.rebufferSeconds ?? 0;
  if (!(target > 0)) return ahead;
  const targetText = i18n.t('player.stats.bufferTarget', {
    value: i18n.formatNumber(target, { maximumFractionDigits: 1 }),
  });
  return `${ahead} · ${targetText}`;
}

/** Query parameters of a stream URL, keys in lower case. */
function urlParams(url: string): Map<string, string> {
  const params = new Map<string, string>();
  const query = url.split('?')[1] ?? '';
  for (const part of query.split('&')) {
    if (!part) continue;
    const [key = '', value = ''] = part.split('=');
    try {
      params.set(key.toLowerCase(), decodeURIComponent(value));
    } catch {
      params.set(key.toLowerCase(), value);
    }
  }
  return params;
}

/** HEVC level 153 → 5.1, H.264 level 51 → 5.1 (Jellyfin numbering). */
export function codecLevel(
  codec: string | undefined,
  level: number | undefined,
): string | undefined {
  if (level === undefined || !(level > 0)) return undefined;
  const c = codec?.toLowerCase();
  const value = c === 'hevc' || c === 'h265' ? level / 30 : c === 'h264' ? level / 10 : level;
  return Number.isInteger(value) ? `${String(value)}.0` : String(Math.round(value * 10) / 10);
}

/** `HDR10`, `Dolby Vision P8 · HDR10`, `Dolby Vision P5`, `HLG`, `SDR`. */
export function rangeLabel(stream: MediaStream | undefined): string | undefined {
  if (!stream) return undefined;
  const type = stream.videoRangeType;
  const dv =
    stream.dolbyVisionProfile !== undefined ? ` P${String(stream.dolbyVisionProfile)}` : '';
  switch (type) {
    case undefined:
      return stream.videoRange;
    case 'DOVI':
      return `Dolby Vision${dv}`;
    case 'DOVIWithHDR10':
      return `Dolby Vision${dv} · HDR10`;
    case 'DOVIWithHLG':
      return `Dolby Vision${dv} · HLG`;
    case 'DOVIWithSDR':
      return `Dolby Vision${dv} · SDR`;
    case 'DOVIWithHDR10Plus':
      return `Dolby Vision${dv} · HDR10+`;
    case 'DOVIWithEL':
      return `Dolby Vision${dv} (EL) · HDR10`;
    case 'DOVIWithELHDR10Plus':
      return `Dolby Vision${dv} (EL) · HDR10+`;
    case 'DOVIInvalid':
      return `Dolby Vision${dv} (invalid) · HDR10`;
    default:
      return type;
  }
}

function videoCodecLabel(stream: MediaStream): string {
  const parts = [stream.codec?.toUpperCase() ?? '?'];
  if (stream.profile) parts.push(stream.profile);
  const level = codecLevel(stream.codec, stream.level);
  if (level) parts.push(`L${level}`);
  if (stream.bitDepth) parts.push(`${String(stream.bitDepth)}-bit`);
  return parts.join(' · ');
}

function audioCodecLabel(stream: MediaStream): string {
  const parts = [stream.codec?.toUpperCase() ?? '?'];
  if (stream.profile) parts.push(stream.profile);
  if (stream.spatialFormat === 'DolbyAtmos') parts.push('Atmos');
  if (stream.spatialFormat === 'DTSX') parts.push('DTS:X');
  return parts.join(' · ');
}

/** Readable transcode reason (Jellyfin `TranscodeReason`); unknown values stay raw. */
export function transcodeReasonLabel(reason: string, i18n: Pick<I18n, 't' | 'has'>): string {
  const key = `player.stats.reasonNames.${reason}`;
  return i18n.has(key)
    ? i18n.t(key as MessageKey as 'player.stats.reasonNames.DirectPlayError')
    : reason;
}

const CONTAINER_NAMES: Readonly<Record<string, string>> = {
  mkv: 'MKV',
  matroska: 'MKV',
  webm: 'WebM',
  mp4: 'MP4',
  m4v: 'MP4',
  mov: 'MOV',
  fmp4: 'fMP4',
  ts: 'MPEG-TS',
  mpegts: 'MPEG-TS',
  m2ts: 'M2TS',
  avi: 'AVI',
  hls: 'HLS',
};

/** `mkv` → `MKV`, `ts` → `MPEG-TS`; a list (`mov,mp4,m4a`) shows its first entry. */
export function containerLabel(container: string | undefined): string | undefined {
  const first = container?.split(',')[0]?.trim().toLowerCase();
  if (!first) return undefined;
  return CONTAINER_NAMES[first] ?? first.toUpperCase();
}

/** `5.1`, `Stereo`, `7.1` (layout), else the channel count. */
export function audioChannelsLabel(
  channels: number | undefined,
  layout: string | undefined,
  i18n: Pick<I18n, 't'>,
): string | undefined {
  const label = channelLabel(channels, layout);
  // core's fallback for unusual counts is an English `N ch`: localise it.
  if (label && !/^\d+ ch$/.test(label)) return label;
  return channels ? i18n.t('player.stats.channelCount', { count: channels }) : undefined;
}

function attemptLabel(attempt: PlaybackAttempt, i18n: StatsI18n): string {
  const stage = i18n.t(`player.stats.stages.${attempt.stage}`);
  const method = methodLabel(attempt.method, i18n);
  const error = attempt.error
    ? ` ✕ ${attempt.error.code}${
        attempt.error.httpStatus !== undefined ? ` · HTTP ${String(attempt.error.httpStatus)}` : ''
      }${attempt.error.detail ? ` (${attempt.error.detail})` : ''}`
    : '';
  return `${stage}: ${method}${error}`;
}

function methodLabel(method: 'directPlay' | 'directStream' | 'transcode', i18n: StatsI18n): string {
  return i18n.t(`player.stats.${method}`);
}

function handling(direct: boolean | undefined, i18n: StatsI18n): StatsRow['value'] {
  if (direct === true) return i18n.t('player.stats.passedThrough');
  if (direct === false) return i18n.t('player.stats.reencoded');
  return i18n.t('player.stats.unknown');
}

/**
 * Data of the stats overlay, the diagnostics tool for device tests: how the
 * stream is played (and why), what the video/audio really is, and how the
 * device copes (buffer, dropped frames).
 */
export function buildStats(input: StatsInput, i18n: StatsI18n): StatsSection[] {
  const { snapshot } = input;
  const plan = snapshot.plan;
  const sections: StatsSection[] = [];
  const unknown = i18n.t('player.stats.unknown');

  // ---- playback
  const playback: StatsRow[] = [];
  if (plan) {
    playback.push({
      label: i18n.t('player.stats.method'),
      value: methodLabel(plan.method, i18n),
      warn: plan.method === 'transcode',
    });
    if (plan.transcodeReasons.length > 0) {
      playback.push({
        label: i18n.t('player.stats.reasons'),
        value: plan.transcodeReasons.map((r) => transcodeReasonLabel(r, i18n)).join('\n'),
      });
    }
    playback.push({
      label: i18n.t('player.stats.stage'),
      value: i18n.t(`player.stats.stages.${snapshot.stage}`),
      warn: snapshot.stage !== 'direct',
    });
    const engine = input.engine
      ? i18n.t(
          input.engine === 'file'
            ? 'player.stats.engines.file'
            : input.engine === 'hls.js'
              ? 'player.stats.engines.hlsJs'
              : 'player.stats.engines.nativeHls',
        )
      : plan.protocol.toUpperCase();
    playback.push({ label: i18n.t('player.stats.engine'), value: engine });
    const sourceContainer = containerLabel(plan.mediaSource.container);
    const target = containerLabel(plan.container);
    // Direct play sends the file as it is (the server's `mov` is asked for as
    // `.mp4`), and a list (`mov,mp4,m4a`) names one file format: neither is a remux.
    const sourceNames = (plan.mediaSource.container ?? '').split(',').map((c) => containerLabel(c));
    const container =
      plan.method !== 'directPlay' && target && sourceContainer && !sourceNames.includes(target)
        ? `${sourceContainer} → ${target}`
        : (target ?? sourceContainer ?? unknown);
    playback.push({ label: i18n.t('player.stats.container'), value: container });
    const bitrate = bitrateLabel(plan.mediaSource.bitrate, i18n);
    if (bitrate) playback.push({ label: i18n.t('player.stats.bitrate'), value: bitrate });
  }
  // The quality chosen in the player replaces the setting.
  const override =
    snapshot.maxBitrateOverride === ORIGINAL_BITRATE
      ? i18n.t('player.quality.original')
      : bitrateLabel(snapshot.maxBitrateOverride, i18n);
  playback.push({
    label: i18n.t('player.stats.maxBitrate'),
    value: override
      ? i18n.t('player.stats.maxBitrateOverride', { value: override })
      : (bitrateLabel(input.maxBitrate ?? undefined, i18n) ?? i18n.t('player.stats.automatic')),
  });
  if (snapshot.attempts.length > 1 || snapshot.attempts.some((a) => a.error)) {
    playback.push({
      label: i18n.t('player.stats.attempts'),
      value: snapshot.attempts.map((a) => attemptLabel(a, i18n)).join('\n'),
      warn: true,
    });
  }
  sections.push({ title: i18n.t('player.stats.playback'), rows: playback });

  if (!plan) return withDevice(sections, input, i18n);
  const params = plan.method === 'directPlay' ? new Map<string, string>() : urlParams(plan.url);
  const streams = plan.mediaSource.streams;

  // ---- video
  const video = streams.find((s) => s.type === 'video');
  if (video) {
    const rows: StatsRow[] = [
      { label: i18n.t('player.stats.codec'), value: videoCodecLabel(video) },
    ];
    if (video.width && video.height) {
      rows.push({
        label: i18n.t('player.stats.resolution'),
        value: `${String(video.width)}×${String(video.height)}`,
      });
    }
    if (input.video && input.video.width > 0) {
      rows.push({
        label: i18n.t('player.stats.displayed'),
        value: `${String(input.video.width)}×${String(input.video.height)}`,
      });
    }
    const range = rangeLabel(video);
    if (range) rows.push({ label: i18n.t('player.stats.range'), value: range });
    if (video.frameRate) {
      rows.push({
        label: i18n.t('player.stats.frameRate'),
        value: `${i18n.formatNumber(video.frameRate, { maximumFractionDigits: 3 })} fps`,
      });
    }
    const bitrate = bitrateLabel(video.bitRate, i18n);
    if (bitrate) rows.push({ label: i18n.t('player.stats.bitrate'), value: bitrate });
    const direct = plan.method === 'directPlay' ? true : plan.isVideoDirect;
    const target = params.get('videocodec');
    rows.push({
      label: i18n.t('player.stats.handling'),
      value:
        direct === false && target
          ? `${handling(direct, i18n)} → ${target.split(',')[0]?.toUpperCase() ?? ''}`
          : handling(direct, i18n),
      warn: direct === false,
    });
    sections.push({ title: i18n.t('player.stats.video'), rows });
  }

  // ---- audio
  const audio =
    plan.audioStream ??
    streams.find((s) => s.type === 'audio' && s.index === snapshot.audioStreamIndex);
  if (audio) {
    const rows: StatsRow[] = [
      { label: i18n.t('player.stats.codec'), value: audioCodecLabel(audio) },
    ];
    const channels = audioChannelsLabel(audio.channels, audio.channelLayout, i18n);
    if (channels) rows.push({ label: i18n.t('player.stats.channels'), value: channels });
    const language = audio.language ? languageName(audio.language, i18n) : undefined;
    // "Unknown" (`und`) adds nothing: only a known language gets a row.
    if (language && language !== i18n.t('player.unknownLanguage')) {
      rows.push({ label: i18n.t('player.stats.audio'), value: language });
    }
    const bitrate = bitrateLabel(audio.bitRate, i18n);
    if (bitrate) rows.push({ label: i18n.t('player.stats.bitrate'), value: bitrate });
    const direct = plan.method === 'directPlay' ? true : plan.isAudioDirect;
    let value: string;
    if (direct === false) {
      const target = params.get('audiocodec')?.split(',')[0];
      const channels = params.get('transcodingmaxaudiochannels') ?? params.get('maxaudiochannels');
      value = `${i18n.t('player.stats.reencoded')}${target ? ` → ${target.toUpperCase()}` : ''}${
        channels ? ` (${channels} ch)` : ''
      }`;
    } else if (direct === true) {
      const codec = audio.codec?.toLowerCase();
      const passthrough = input.capabilities?.audioPassthrough.some((c) => c === codec) ?? false;
      value = i18n.t(passthrough ? 'player.stats.passthrough' : 'player.stats.decodedOnDevice');
    } else {
      value = unknown;
    }
    rows.push({ label: i18n.t('player.stats.handling'), value, warn: direct === false });
    sections.push({ title: i18n.t('player.stats.audio'), rows });
  }

  // ---- subtitles
  const subtitle = snapshot.subtitle;
  const mode =
    subtitle.status === 'ready'
      ? 'text'
      : subtitle.status === 'burnedIn'
        ? 'burnedIn'
        : subtitle.status === 'off'
          ? 'off'
          : subtitle.status;
  const track = snapshot.subtitleTracks.find((s) => s.index === subtitle.index);
  sections.push({
    title: i18n.t('player.stats.subtitles'),
    rows: [
      {
        label: i18n.t('player.stats.method'),
        value: `${i18n.t(`player.stats.subtitleModes.${mode}`)}${
          track
            ? ` · ${track.codec ?? ''} ${track.language ? languageName(track.language, i18n) : ''}`.trimEnd()
            : ''
        }`,
        warn: mode === 'burnedIn' || mode === 'error',
      },
    ],
  });

  // ---- buffer and frames
  const health: StatsRow[] = [
    {
      label: i18n.t('player.stats.position'),
      value: `${i18n.formatClock(snapshot.positionSeconds)}${
        snapshot.rate !== 1 ? ` · ${i18n.formatNumber(snapshot.rate)}×` : ''
      }`,
    },
    {
      label: i18n.t('player.stats.buffer'),
      value: bufferValue(input, i18n),
      warn: snapshot.rebuffer !== undefined || snapshot.bufferLevelUnknown === true,
    },
  ];
  const dropped = input.video?.droppedFrames;
  const total = input.video?.totalFrames;
  if (dropped !== undefined && total !== undefined) {
    health.push({
      label: i18n.t('player.stats.droppedFrames'),
      value: i18n.t('player.stats.framesOf', { dropped, total }),
      warn: total > 0 && dropped / total > 0.01,
    });
  }
  sections.push({ title: i18n.t('player.stats.buffer'), rows: health });

  return withDevice(sections, input, i18n);
}

function withDevice(sections: StatsSection[], input: StatsInput, i18n: StatsI18n): StatsSection[] {
  const d = input.device;
  const rows: StatsRow[] = [];
  const platform =
    d.platformId === 'webos'
      ? `webOS ${d.webosVersion !== undefined ? String(d.webosVersion) : '?'}${
          d.chromium ? ` · Chromium ${String(d.chromium)}` : ''
        }`
      : d.platformId === 'browser'
        ? i18n.t('player.stats.browser')
        : d.platformId;
  rows.push({ label: i18n.t('player.stats.platform'), value: platform });
  if (d.model) rows.push({ label: i18n.t('player.stats.model'), value: d.model });
  if (d.firmware) rows.push({ label: i18n.t('player.stats.firmware'), value: d.firmware });
  if (d.platformId !== 'webos' && d.userAgent) {
    const chrome = /(?:Chrome|Chromium)\/(\d+)/.exec(d.userAgent);
    if (chrome?.[1])
      rows.push({ label: i18n.t('player.stats.browser'), value: `Chromium ${chrome[1]}` });
  }
  rows.push({ label: i18n.t('player.stats.app'), value: input.appVersion });
  if (input.serverVersion) {
    rows.push({ label: i18n.t('player.stats.server'), value: `Jellyfin ${input.serverVersion}` });
  }
  return [...sections, { title: i18n.t('player.stats.device'), rows }];
}
