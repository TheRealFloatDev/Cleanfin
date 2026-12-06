/**
 * LG webOS adapter: remote key codes (Back 461 …), Magic Remote cursor via
 * `cursorStateChange`, device info via Luna services, capability table per
 * webOS version.
 */
import { chromiumMajorVersion, fnv1a64, generateDeviceId, loadOrCreateDeviceId } from './device';
import { mapKeyEvent, WEBOS_KEY_CODES } from './keys';
import {
  bridgeFactoryFromWindow,
  createLunaClient,
  type LunaClient,
  type LunaResponse,
} from './luna';
import { createMediaProbe, type MediaProbe } from './probe';
import { createVisibilitySignal, defaultWindow } from './shared';
import {
  createWebStorage,
  DEFAULT_STORAGE_PREFIX,
  probeLocalStorage,
  type WebStorage,
} from './storage';
import type { MediaCapabilities, Platform, PlatformDeviceInfo, Subscribable } from './types';
import { createValue, Disposer, readOnly } from './value';
import {
  capabilityEntryFor,
  resolveWebosCapabilities,
  webosVersionFromChromium,
  webosVersionFromPlatformMajor,
} from './webos-capabilities';

/** Default webOS version if nothing can be detected (the project baseline). */
export const FALLBACK_WEBOS_VERSION = 6;

/** Luna services used by this adapter. */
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
  /** Timeout per Luna call (ms). Default 3000. */
  readonly lunaTimeoutMs?: number;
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
  const storage = createWebStorage(
    probeLocalStorage(win),
    options.storagePrefix ?? DEFAULT_STORAGE_PREFIX,
  );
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

  let systemInfo: Promise<WebosSystemInfo> | undefined;
  let deviceInfo: Promise<PlatformDeviceInfo> | undefined;
  let capabilities: Promise<MediaCapabilities> | undefined;

  function getSystemInfo(): Promise<WebosSystemInfo> {
    systemInfo ??= luna
      .call(LUNA_SYSTEM_PROPERTY, 'getSystemInfo', {
        keys: ['modelName', 'firmwareVersion', 'sdkVersion', 'UHD'],
      })
      .catch((): Partial<LunaResponse> => ({}))
      .then((response) => {
        const local = parseDeviceInfo(webosSystem(win)?.deviceInfo);
        const chromium = chromiumMajorVersion(userAgent);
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
      });
    return systemInfo;
  }

  async function hardwareDerivedId(): Promise<string> {
    if (options.useHardwareId !== false && luna.available) {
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
    }
    return generateDeviceId(win?.crypto);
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
      deviceInfo ??= Promise.all([
        getSystemInfo(),
        loadOrCreateDeviceId(storage, hardwareDerivedId),
      ]).then(([info, deviceId]) => ({ deviceId, deviceName: webosDeviceName(info.modelName) }));
      return deviceInfo;
    },

    getMediaCapabilities() {
      capabilities ??= getSystemInfo().then((info) =>
        resolveWebosCapabilities(capabilityEntryFor(info.webosVersion), {
          probe: options.probe ?? createMediaProbe(win),
          uhd: info.uhd,
        }),
      );
      return capabilities;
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
