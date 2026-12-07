/**
 * LG webOS adapter: remote key codes (Back 461 …), Magic Remote cursor via
 * `cursorStateChange`, device info via Luna services, capability table per
 * webOS version.
 */
import {
  chromiumMajorVersion,
  fnv1a64,
  generateDeviceId,
  loadOrCreateDeviceId,
  readStoredDeviceId,
} from './device';
import { mapKeyEvent, WEBOS_KEY_CODES } from './keys';
import {
  bridgeFactoryFromWindow,
  createLunaClient,
  type LunaClient,
  type LunaResponse,
} from './luna';
import { createMediaProbe, type MediaProbe } from './probe';
import { createVisibilitySignal, defaultWindow } from './shared';
import { createLocalStorage, DEFAULT_STORAGE_PREFIX, type WebStorage } from './storage';
import type { MediaCapabilities, Platform, Subscribable } from './types';
import { createValue, Disposer, readOnly } from './value';
import {
  capabilityEntryFor,
  resolveWebosCapabilities,
  webosVersionFromChromium,
  webosVersionFromPlatformMajor,
  type WebosCapabilityOverrides,
} from './webos-capabilities';

/** Default webOS version if nothing can be detected (the project baseline). */
export const FALLBACK_WEBOS_VERSION = 6;

/**
 * How long start-critical paths (`getDeviceInfo`, `getMediaCapabilities`)
 * wait for Luna before continuing with local data.
 */
export const DEFAULT_STARTUP_TIMEOUT_MS = 600;

/**
 * Luna services used by this adapter. Keep `requiredACG` in apps/webos/appinfo.json
 * in sync (getSystemInfo → `systemconfig.query`, deviceid/getIDs → `deviceinfo.query`).
 */
export const LUNA_SYSTEM_PROPERTY = 'luna://com.webos.service.tv.systemproperty';
export const LUNA_SECURITY_MANAGER = 'luna://com.webos.service.sm';

export interface WebosPlatformOptions {
  /** Window to use; defaults to the global `window`. */
  readonly window?: Window;
  /** Overrides `navigator.userAgent` (tests). */
  readonly userAgent?: string;
  /** Prefix for localStorage keys. Default `cleanfin:`. */
  readonly storagePrefix?: string;
  /** Injectable Luna client; default talks to `PalmServiceBridge` of `window`. */
  readonly luna?: LunaClient;
  /** Timeout per Luna call (ms). Default 3000. Bounds `getSystemInfo()`. */
  readonly lunaTimeoutMs?: number;
  /**
   * Max wait for Luna in `getDeviceInfo`/`getMediaCapabilities` (ms); after
   * that, local data (`webOSSystem.deviceInfo`, user agent) is used.
   * Default {@link DEFAULT_STARTUP_TIMEOUT_MS} (600).
   */
  readonly startupTimeoutMs?: number;
  /**
   * Switches for unverifiable capability claims (DTS opt-in, AC3/EAC3
   * passthrough, DV profile 8, audio-track switching). Capabilities are cached
   * per adapter, so re-create the adapter after the user changes them.
   */
  readonly capabilityOverrides?: WebosCapabilityOverrides;
  /** Injectable media probe (tests). */
  readonly probe?: MediaProbe;
  /**
   * Derive the device id from the LG hardware id (LGUDID) on first run, so it
   * survives reinstalls (Developer Mode apps disappear when the dev session
   * expires). The raw LGUDID is never sent: only a salted hash. Default `true`.
   */
  readonly useHardwareId?: boolean;
}

/** What the adapter knows about the TV (also useful for a stats/debug overlay). */
export interface WebosSystemInfo {
  /** Marketing version (6 = webOS 6.0, 22 = webOS 22 …). */
  readonly webosVersion: number;
  /** How `webosVersion` was determined. */
  readonly webosVersionSource: 'deviceInfo' | 'userAgent' | 'sdkVersion' | 'fallback';
  readonly chromium: number | null;
  /** e.g. `OLED55A19LA`. */
  readonly modelName: string | null;
  readonly firmwareVersion: string | null;
  readonly sdkVersion: string | null;
  /** UHD panel per Luna `getSystemInfo`; `null` if unknown. */
  readonly uhd: boolean | null;
}

export interface WebosPlatform extends Platform {
  readonly id: 'webos';
  readonly storage: WebStorage;
  readonly luna: LunaClient;
  /** Model/version info; Luna-backed, cached, never rejects. */
  getSystemInfo(): Promise<WebosSystemInfo>;
  /** Removes all event listeners. */
  dispose(): void;
}

/** Globals the webOS web runtime injects (`webOSSystem` since webOS 3/4, `PalmSystem` before). */
interface WebosSystemGlobal {
  readonly deviceInfo?: unknown;
  readonly cursor?: { readonly visibility?: unknown };
}

function webosSystem(win: Window | undefined): WebosSystemGlobal | undefined {
  const w = win as { webOSSystem?: WebosSystemGlobal; PalmSystem?: WebosSystemGlobal } | undefined;
  return w?.webOSSystem ?? w?.PalmSystem;
}

/** Parses `webOSSystem.deviceInfo` (a JSON string on real TVs, tolerate objects). */
export function parseDeviceInfo(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function bool(value: unknown): boolean | null {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return null;
}

function majorOf(value: unknown): number | null {
  const n =
    typeof value === 'number' ? value : typeof value === 'string' ? parseInt(value, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/** `LG OLED55A19LA`; avoids `LG LG…` and falls back to a generic name. */
export function webosDeviceName(modelName: string | null): string {
  if (!modelName) return 'LG webOS TV';
  return /^LG\b/i.test(modelName) ? modelName : `LG ${modelName}`;
}

/** Salt so the hashed LGUDID is specific to Cleanfin. */
const HARDWARE_ID_SALT = 'cleanfin:lgudid:';

export function createWebosPlatform(options: WebosPlatformOptions = {}): WebosPlatform {
  const win = options.window ?? defaultWindow();
  const doc = win?.document;
  const userAgent = options.userAgent ?? win?.navigator.userAgent ?? '';
  const disposer = new Disposer();
  const storage = createLocalStorage(win, options.storagePrefix ?? DEFAULT_STORAGE_PREFIX);
  const luna =
    options.luna ??
    createLunaClient({
      createBridge: bridgeFactoryFromWindow(win),
      ...(options.lunaTimeoutMs === undefined ? {} : { timeoutMs: options.lunaTimeoutMs }),
    });

  // --- Pointer: the Magic Remote cursor reports its own visibility. The
  // system hides it on D-pad input and fires the event, so no key handling here.
  const initialCursor = bool(webosSystem(win)?.cursor?.visibility) ?? false;
  const pointer = createValue(initialCursor);
  if (doc) {
    disposer.listen(doc, 'cursorStateChange', (event) => {
      const visible = bool(
        (event as CustomEvent<{ visibility?: unknown } | null>).detail?.visibility,
      );
      if (visible !== null) pointer.set(visible);
    });
  }
  const pointerVisible: Subscribable<boolean> = readOnly(pointer);

  // --- Lifecycle: hidden when the user switches away; `webOSRelaunch` fires
  // when the app is launched again while running (comes back to foreground).
  const visibility = createVisibilitySignal(doc, disposer, ['webOSRelaunch']);

  // --- Startup data. Local sources (webOSSystem.deviceInfo, user agent) are
  // read synchronously; the Luna calls start right away. Start-critical paths
  // (device info, capabilities) wait for Luna at most `startupTimeoutMs` and
  // otherwise continue with local data; a later Luna answer only refines
  // subsequent calls.
  const local = parseDeviceInfo(webosSystem(win)?.deviceInfo);
  const chromium = chromiumMajorVersion(userAgent);

  /** Luna `getSystemInfo` answer once settled (`{}` on failure), else `undefined`. */
  let lunaSystem: Partial<LunaResponse> | undefined;
  const lunaSystemPromise: Promise<Partial<LunaResponse>> = luna
    .call(LUNA_SYSTEM_PROPERTY, 'getSystemInfo', {
      keys: ['modelName', 'firmwareVersion', 'sdkVersion', 'UHD'],
    })
    .catch((): Partial<LunaResponse> => ({}))
    .then((response) => (lunaSystem = response));

  // Only needed on first run (no stored id): a stored id always wins.
  const hardwareIdPromise: Promise<string | null> | null =
    options.useHardwareId !== false && luna.available && readStoredDeviceId(storage) === null
      ? fetchHardwareId()
      : null;

  // Resolves after `startupTimeoutMs` (immediately without a Luna bridge, and on dispose).
  const startupDeadline = luna.available
    ? new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS);
        disposer.add(() => {
          clearTimeout(timer);
          resolve();
        });
      })
    : Promise.resolve();

  function buildSystemInfo(response: Partial<LunaResponse>): WebosSystemInfo {
    const sdkVersion = str(response.sdkVersion);
    const platformMajor = majorOf(local.platformVersionMajor);
    const sdkMajor = majorOf(sdkVersion);

    let webosVersion = FALLBACK_WEBOS_VERSION;
    let webosVersionSource: WebosSystemInfo['webosVersionSource'] = 'fallback';
    if (platformMajor !== null) {
      webosVersion = webosVersionFromPlatformMajor(platformMajor);
      webosVersionSource = 'deviceInfo';
    } else if (chromium !== null) {
      webosVersion = webosVersionFromChromium(chromium);
      webosVersionSource = 'userAgent';
    } else if (sdkMajor !== null) {
      webosVersion = webosVersionFromPlatformMajor(sdkMajor);
      webosVersionSource = 'sdkVersion';
    }

    return {
      webosVersion,
      webosVersionSource,
      chromium,
      modelName: str(response.modelName) ?? str(local.modelName),
      firmwareVersion: str(response.firmwareVersion) ?? str(local.platformVersion),
      sdkVersion,
      uhd: bool(response.UHD),
    };
  }

  let systemInfo: Promise<WebosSystemInfo> | undefined;
  let deviceId: Promise<string> | undefined;
  let capabilities: Promise<MediaCapabilities> | undefined;

  /** Full system info: waits for Luna (up to its own timeout). */
  function getSystemInfo(): Promise<WebosSystemInfo> {
    systemInfo ??= lunaSystemPromise.then(buildSystemInfo);
    return systemInfo;
  }

  /** System info for start-critical paths: Luna only if it answers before the deadline. */
  function startupSystemInfo(): Promise<WebosSystemInfo> {
    return Promise.race([lunaSystemPromise, startupDeadline]).then(() =>
      buildSystemInfo(lunaSystem ?? {}),
    );
  }

  async function fetchHardwareId(): Promise<string | null> {
    try {
      const response = await luna.call(LUNA_SECURITY_MANAGER, 'deviceid/getIDs', {
        idType: ['LGUDID'],
      });
      const list = Array.isArray(response.idList) ? (response.idList as unknown[]) : [];
      for (const item of list) {
        const entry = item as { idType?: unknown; idValue?: unknown } | null;
        const value = str(entry?.idValue);
        if (entry?.idType === 'LGUDID' && value) {
          return `lg-${fnv1a64(HARDWARE_ID_SALT + value)}`;
        }
      }
    } catch {
      // No LGUDID (old firmware, permission, emulator): use a random id.
    }
    return null;
  }

  /**
   * First run: the hardware-derived id if Luna delivers it in time, else a
   * random one. Whatever is chosen is stored and never replaced (a late LGUDID
   * is ignored, and `loadOrCreateDeviceId` prefers an id stored meanwhile), so
   * the id reported to the server stays stable. Without persistent storage a
   * random id would change on every start, so then the full Luna timeout is
   * worth waiting for.
   */
  function getDeviceId(): Promise<string> {
    deviceId ??= loadOrCreateDeviceId(storage, async () => {
      if (hardwareIdPromise) {
        const hardwareId = storage.persistent
          ? await Promise.race([hardwareIdPromise, startupDeadline.then(() => null)])
          : await hardwareIdPromise;
        if (hardwareId) return hardwareId;
      }
      return generateDeviceId(win?.crypto);
    });
    return deviceId;
  }

  return {
    id: 'webos',
    storage,
    luna,
    pointerVisible,
    visibility,
    getSystemInfo,

    mapKey: (event) => mapKeyEvent(event, WEBOS_KEY_CODES),

    getDeviceInfo() {
      return Promise.all([startupSystemInfo(), getDeviceId()]).then(([info, id]) => ({
        deviceId: id,
        deviceName: webosDeviceName(info.modelName),
      }));
    },

    getMediaCapabilities() {
      // Cached once based on the Luna answer; a local-only result is not
      // cached, so a later call can still pick up the Luna refinement.
      return (
        capabilities ??
        startupSystemInfo().then((info) => {
          const caps = resolveWebosCapabilities(capabilityEntryFor(info.webosVersion), {
            probe: options.probe ?? createMediaProbe(win),
            uhd: info.uhd,
            ...(options.capabilityOverrides ? { overrides: options.capabilityOverrides } : {}),
          });
          if (lunaSystem !== undefined) capabilities ??= Promise.resolve(caps);
          return caps;
        })
      );
    },

    exit() {
      // LG "Back button" guide: with an own exit popup, close via window.close()
      // (webOS.platformBack() would show the system popup / launcher instead).
      try {
        win?.close();
      } catch {
        // Ignore.
      }
    },

    // Intentionally a no-op. LG "Screensaver" guide: the screensaver does not
    // appear while video plays full screen, and it should appear when paused.
    // There is no public API to suppress it, and webOS has no Wake Lock API.
    setScreensaverEnabled() {
      // No-op, see above.
    },

    dispose() {
      disposer.dispose();
    },
  };
}
