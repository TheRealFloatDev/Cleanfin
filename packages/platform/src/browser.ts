/**
 * Browser / desktop adapter: keyboard + mouse, localStorage, Wake Lock.
 * Also the base for platforms without a dedicated adapter yet (Tizen).
 */
import { deviceNameFromUserAgent, generateDeviceId, loadOrCreateDeviceId } from './device';
import { mapKeyEvent, type KeyCodeMap } from './keys';
import { createMediaProbe, probeAny, type MediaProbe } from './probe';
import { createMousePointerSignal, createVisibilitySignal, defaultWindow } from './shared';
import {
  createWebStorage,
  DEFAULT_STORAGE_PREFIX,
  probeLocalStorage,
  type WebStorage,
} from './storage';
import type {
  AudioCodec,
  ContainerFormat,
  HdrFormat,
  MediaCapabilities,
  Platform,
  PlatformDeviceInfo,
  PlatformId,
  VideoCodecSupport,
} from './types';
import { Disposer } from './value';

export interface BrowserPlatformOptions {
  /** Window to use; defaults to the global `window` (absent in Node). */
  readonly window?: Window;
  /** Overrides `navigator.userAgent` (tests). */
  readonly userAgent?: string;
  /** Prefix for localStorage keys. Default `cleanfin:`. */
  readonly storagePrefix?: string;
  /** Extra platform key codes checked before the keyboard table (Tizen remote). */
  readonly keyCodes?: KeyCodeMap;
  /** Reported platform id. Default `browser`. */
  readonly id?: PlatformId;
  /** Overrides the UA-derived device name. */
  readonly deviceName?: string;
  /** Pointer debounce, see `createMousePointerSignal`. */
  readonly pointerKeyGuardMs?: number;
  /** Injectable media probe (tests). */
  readonly probe?: MediaProbe;
  readonly now?: () => number;
}

/** Browser adapter plus lifecycle/diagnostics extras that are not part of `Platform`. */
export interface BrowserPlatform extends Platform {
  readonly storage: WebStorage;
  /** Removes all event listeners and releases a held wake lock. */
  dispose(): void;
}

interface WakeLockSentinelLike {
  release(): Promise<void>;
}
interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

export function createBrowserPlatform(options: BrowserPlatformOptions = {}): BrowserPlatform {
  const win = options.window ?? defaultWindow();
  const doc = win?.document;
  const userAgent = options.userAgent ?? win?.navigator.userAgent ?? '';
  const disposer = new Disposer();
  const storage = createWebStorage(
    probeLocalStorage(win),
    options.storagePrefix ?? DEFAULT_STORAGE_PREFIX,
  );

  let deviceInfo: Promise<PlatformDeviceInfo> | undefined;
  let capabilities: Promise<MediaCapabilities> | undefined;

  // --- Screensaver via Screen Wake Lock API (Chromium 84+; absent on Chromium 79).
  const wakeLock = (win?.navigator as { wakeLock?: WakeLockLike } | undefined)?.wakeLock;
  let wantWakeLock = false;
  let sentinel: WakeLockSentinelLike | null = null;
  const acquire = (): void => {
    if (!wakeLock || sentinel) return;
    wakeLock.request('screen').then(
      (lock) => {
        if (wantWakeLock) sentinel = lock;
        else void lock.release().catch(() => undefined);
      },
      () => undefined, // Denied (e.g. tab hidden): retried on next visibility change.
    );
  };
  const release = (): void => {
    const lock = sentinel;
    sentinel = null;
    if (lock) void lock.release().catch(() => undefined);
  };

  const visibility = createVisibilitySignal(doc, disposer);
  disposer.add(
    visibility.subscribe((state) => {
      // The browser releases wake locks when the page is hidden; re-acquire.
      if (state === 'hidden') sentinel = null;
      else if (wantWakeLock) acquire();
    }),
  );
  disposer.add(release);

  return {
    id: options.id ?? 'browser',
    storage,
    mapKey: (event) => mapKeyEvent(event, options.keyCodes),
    pointerVisible: createMousePointerSignal(win, disposer, {
      ...(options.pointerKeyGuardMs === undefined ? {} : { keyGuardMs: options.pointerKeyGuardMs }),
      ...(options.now ? { now: options.now } : {}),
    }),
    visibility,

    getDeviceInfo() {
      deviceInfo ??= loadOrCreateDeviceId(storage, () => generateDeviceId(win?.crypto)).then(
        (deviceId) => ({
          deviceId,
          deviceName: options.deviceName ?? deviceNameFromUserAgent(userAgent),
        }),
      );
      return deviceInfo;
    },

    getMediaCapabilities() {
      capabilities ??= Promise.resolve(
        probeBrowserCapabilities(options.probe ?? createMediaProbe(win), win),
      );
      return capabilities;
    },

    exit() {
      // Only works for windows opened by script; otherwise a no-op by design.
      try {
        win?.close();
      } catch {
        // Ignore.
      }
    },

    setScreensaverEnabled(enabled) {
      wantWakeLock = !enabled;
      if (wantWakeLock) acquire();
      else release();
    },

    dispose() {
      wantWakeLock = false;
      disposer.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Browser capabilities: everything from runtime probes, nothing assumed.

const VIDEO_PROBES: readonly { support: VideoCodecSupport; mimes: readonly string[] }[] = [
  {
    support: {
      codec: 'h264',
      profiles: ['high', 'main', 'constrained baseline', 'baseline'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 8,
      maxLevel: 51,
    },
    mimes: ['video/mp4; codecs="avc1.640033"'],
  },
  {
    support: {
      codec: 'hevc',
      profiles: ['main', 'main 10'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
      maxLevel: 153,
    },
    mimes: ['video/mp4; codecs="hvc1.2.4.L153.B0"', 'video/mp4; codecs="hev1.2.4.L153.B0"'],
  },
  {
    support: {
      codec: 'vp9',
      profiles: ['profile 0'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 8,
    },
    mimes: ['video/webm; codecs="vp09.00.51.08"', 'video/webm; codecs="vp9"'],
  },
  {
    support: {
      codec: 'av1',
      profiles: ['main'],
      maxWidth: 3840,
      maxHeight: 2160,
      maxBitDepth: 10,
      maxLevel: 13,
    },
    mimes: ['video/mp4; codecs="av01.0.13M.10"', 'video/mp4; codecs="av01.0.08M.08"'],
  },
];

const AUDIO_PROBES: readonly { codec: AudioCodec; mimes: readonly string[] }[] = [
  { codec: 'aac', mimes: ['audio/mp4; codecs="mp4a.40.2"'] },
  { codec: 'mp3', mimes: ['audio/mpeg', 'audio/mp4; codecs="mp4a.69"'] },
  { codec: 'opus', mimes: ['audio/webm; codecs="opus"', 'audio/mp4; codecs="opus"'] },
  { codec: 'vorbis', mimes: ['audio/webm; codecs="vorbis"', 'audio/ogg; codecs="vorbis"'] },
  { codec: 'flac', mimes: ['audio/flac', 'audio/mp4; codecs="flac"'] },
  { codec: 'alac', mimes: ['audio/mp4; codecs="alac"'] },
  { codec: 'pcm', mimes: ['audio/wav; codecs="1"'] },
  { codec: 'ac3', mimes: ['audio/mp4; codecs="ac-3"'] },
  { codec: 'eac3', mimes: ['audio/mp4; codecs="ec-3"'] },
];

/** Builds browser capabilities purely from `canPlayType`/MSE probes. */
export function probeBrowserCapabilities(
  probe: MediaProbe,
  win?: Pick<Window, 'matchMedia'>,
): MediaCapabilities {
  const video = VIDEO_PROBES.filter((entry) => probeAny(probe, entry.mimes)).map(
    (entry) => entry.support,
  );
  const vp9Profile2 = probeAny(probe, ['video/webm; codecs="vp09.02.51.10"']);
  const audio = AUDIO_PROBES.filter((entry) => probeAny(probe, entry.mimes)).map((e) => e.codec);

  const containers: ContainerFormat[] = [];
  if (probeAny(probe, ['video/mp4; codecs="avc1.640033"'])) containers.push('mp4');
  if (probeAny(probe, ['video/webm; codecs="vp9"', 'video/webm; codecs="vp8"'])) {
    containers.push('webm');
  }
  // Native HLS (Safari) or MSE, which the player uses via hls.js.
  if (
    probe.canPlayType('application/vnd.apple.mpegurl') ||
    probe.isTypeSupported('video/mp4; codecs="avc1.640033"')
  ) {
    containers.push('hls');
  }

  const hdr: HdrFormat[] = matchesMedia(win, '(dynamic-range: high)') ? ['hdr10', 'hlg'] : [];

  return {
    containers,
    video: video.map((codec) => {
      let support = codec;
      if (codec.codec === 'vp9' && vp9Profile2) {
        support = { ...support, profiles: ['profile 0', 'profile 2'], maxBitDepth: 10 };
      }
      if (hdr.length && codec.codec !== 'h264' && support.maxBitDepth >= 10) {
        support = { ...support, hdr };
      }
      return support;
    }),
    audio,
    audioPassthrough: [],
    hdr,
  };
}

/** `matchMedia` that never throws; unknown features (older engines) simply don't match. */
function matchesMedia(win: Pick<Window, 'matchMedia'> | undefined, query: string): boolean {
  try {
    return typeof win?.matchMedia === 'function' && win.matchMedia(query).matches;
  } catch {
    return false;
  }
}
