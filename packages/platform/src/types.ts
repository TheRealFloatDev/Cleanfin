/** Platforms the web UI can run on. */
export type PlatformId = 'browser' | 'webos' | 'tizen';

/**
 * Abstract input actions. Platform adapters translate remote-control / keyboard
 * keys into these; the rest of the app never looks at raw key codes.
 */
export type InputAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'select'
  | 'back'
  | 'play'
  | 'pause'
  | 'playPause'
  | 'stop'
  | 'fastForward'
  | 'rewind';

/**
 * A framework-agnostic observable value.
 *
 * `subscribe` returns an unsubscribe function and does NOT call the listener
 * immediately; read the current value with `get()`. Compatible with Solid's
 * `from()` (`from(signal)` yields an accessor).
 */
export interface Subscribable<T> {
  get(): T;
  subscribe(listener: (value: T) => void): () => void;
}

/**
 * Persistent string key/value storage (localStorage semantics).
 * Structurally satisfies `KeyValueStorage` from `@cleanfin/core`.
 */
export interface PlatformStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/**
 * Device identity for the Jellyfin auth header.
 * Structurally satisfies `DeviceInfo` from `@cleanfin/core`.
 */
export interface PlatformDeviceInfo {
  /** Human-readable name, e.g. `LG OLED55A1` or `Chrome on Linux`. */
  readonly deviceName: string;
  /** Stable per-installation id; persisted by the adapter if generated. */
  readonly deviceId: string;
}

export type ContainerFormat = 'mp4' | 'mkv' | 'webm' | 'ts' | 'hls';
export type VideoCodec = 'h264' | 'hevc' | 'vp9' | 'av1';
export type AudioCodec =
  'aac' | 'mp3' | 'opus' | 'vorbis' | 'flac' | 'alac' | 'pcm' | 'ac3' | 'eac3' | 'dts' | 'truehd';
export type HdrFormat = 'hdr10' | 'hlg' | 'dolbyVision';

/** Decoding limits for one video codec. */
export interface VideoCodecSupport {
  readonly codec: VideoCodec;
  /** Codec profiles as Jellyfin names them, e.g. `['main', 'main 10']` for HEVC. */
  readonly profiles: readonly string[];
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly maxBitDepth: 8 | 10 | 12;
  /**
   * Highest codec level, in Jellyfin's numbering: H.264 `level * 10` (5.1 → 51),
   * HEVC `level * 30` (5.1 → 153), AV1 `seq_level_idx` (5.1 → 13). Absent = unknown
   * (the builder then estimates one from the resolution).
   */
  readonly maxLevel?: number;
  /** Dynamic-range formats this codec can carry on this device. Absent = SDR only. */
  readonly hdr?: readonly HdrFormat[];
}

/** Dolby Vision details; only present when `hdr` contains `'dolbyVision'`. */
export interface DolbyVisionSupport {
  /**
   * Supported DV profiles, e.g. `[5, 8]` (HEVC) or `[10]` (AV1). Profile 7
   * (dual layer) is never listed.
   */
  readonly profiles: readonly number[];
  /** Containers in which DV is decoded as DV (others fall back to the base layer). */
  readonly containers: readonly ContainerFormat[];
}

/**
 * What the device can play natively. Input for the Jellyfin device-profile
 * builder in core (which defines a structurally identical input type).
 */
export interface MediaCapabilities {
  /** Containers that can be direct-played. */
  readonly containers: readonly ContainerFormat[];
  readonly video: readonly VideoCodecSupport[];
  /** Audio codecs the device decodes itself. */
  readonly audio: readonly AudioCodec[];
  /** Audio codecs passed through as bitstream (e.g. AC3/EAC3 incl. Atmos via eARC). */
  readonly audioPassthrough: readonly AudioCodec[];
  /** Dynamic-range formats the display/pipeline handles. */
  readonly hdr: readonly HdrFormat[];
  /** Upper bound in bits/s for direct streaming, if known. */
  readonly maxStreamingBitrate?: number;
  /** Dolby Vision profile/container limits. Absent when DV is unsupported. */
  readonly dolbyVision?: DolbyVisionSupport;
  /** Per-codec channel limits for decoded audio, e.g. `{ flac: 2 }`. */
  readonly audioMaxChannels?: Readonly<Partial<Record<AudioCodec, number>>>;
  /**
   * Whether the player can switch between the audio tracks of a direct-played
   * file (HTML5 `video.audioTracks`). Absent = unknown, treated as `false`.
   */
  readonly canSwitchAudioTracks?: boolean;
}

/** Foreground state of the app (TV: app switched away / relaunched; browser: tab hidden). */
export type AppVisibility = 'visible' | 'hidden';

/**
 * Everything platform-specific the app needs. One adapter per platform
 * (`browser`, `webos`, later `tizen`).
 */
export interface Platform {
  readonly id: PlatformId;

  /**
   * Maps a `keydown`/`keyup` event to an abstract action, or `null` if the key
   * is not handled (the event should then be left alone).
   */
  mapKey(event: KeyboardEvent): InputAction | null;

  /** Persistent storage, survives app restarts. */
  readonly storage: PlatformStorage;

  /** Device identity for Jellyfin auth headers. Resolves quickly; may be cached. */
  getDeviceInfo(): Promise<PlatformDeviceInfo>;

  /** Native playback capabilities for building the Jellyfin device profile. */
  getMediaCapabilities(): Promise<MediaCapabilities>;

  /**
   * Whether a pointer (Magic Remote, mouse) is currently visible/active.
   * Flips to `false` on D-pad input, `true` on pointer movement.
   */
  readonly pointerVisible: Subscribable<boolean>;

  /** Leaves the app (closes it on TVs, best effort in the browser). */
  exit(): void;

  /**
   * Enables/disables the system screensaver. Disable only during playback.
   * No-op where unsupported.
   */
  setScreensaverEnabled(enabled: boolean): void;

  /**
   * Whether the app is in the foreground. Flips to `'hidden'` when the user
   * switches apps / opens the TV home screen or the tab is hidden, back to
   * `'visible'` on return (webOS: also on `webOSRelaunch`). The player pauses
   * and reports progress on `'hidden'`.
   */
  readonly visibility: Subscribable<AppVisibility>;
}
