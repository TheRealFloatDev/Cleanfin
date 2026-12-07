/**
 * Samsung Tizen adapter: the browser adapter (keyboard/pointer, storage,
 * capability probes) plus the Tizen specifics that need the TV runtime:
 *
 * - media keys: `tizen.tvinputdevice.registerKey()` – without it the TV never
 *   delivers Play/Pause/Stop/FF/RW to the app (Back and arrows need no
 *   registration);
 * - exit: `tizen.application.getCurrentApplication().exit()`;
 * - screensaver: `webapis.appcommon.setScreenSaver()` (Samsung product API,
 *   loaded by the Tizen build from `$WEBAPIS/webapis/webapis.js`).
 *
 * Every runtime call is feature-detected and wrapped, so the adapter also runs
 * in a desktop browser (e.g. `createPlatform({ force: 'tizen' })`).
 *
 * NOT verified on a device (no Tizen TV available). Capabilities come from
 * `canPlayType`/MSE probes like in the browser; there is no Tizen capability
 * table (HEVC/HDR/DV/passthrough may be under-reported).
 */
import {
  createBrowserPlatform,
  type BrowserPlatform,
  type BrowserPlatformOptions,
} from './browser';
import { TIZEN_KEY_CODES } from './keys';
import { defaultWindow } from './shared';

/** Remote keys registered at start (Tizen TVInputDevice key names). */
export const TIZEN_MEDIA_KEYS = [
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaFastForward',
  'MediaRewind',
] as const;

/** The parts of the Tizen Web Device API the adapter uses. */
interface TizenGlobal {
  readonly tvinputdevice?: {
    getSupportedKeys?(): readonly { readonly name: string }[];
    registerKey?(name: string): void;
    unregisterKey?(name: string): void;
  };
  readonly application?: {
    getCurrentApplication?(): { exit?(): void };
  };
}

/** The parts of the Samsung product API (`webapis`) the adapter uses. */
interface WebapisGlobal {
  readonly appcommon?: {
    readonly AppCommonScreenSaverState?: {
      readonly SCREEN_SAVER_OFF?: unknown;
      readonly SCREEN_SAVER_ON?: unknown;
    };
    setScreenSaver?(state: unknown, onsuccess?: () => void, onerror?: () => void): void;
  };
}

export interface TizenPlatform extends BrowserPlatform {
  /** Keys that were registered successfully (diagnostics). */
  readonly registeredKeys: readonly string[];
}

export type TizenPlatformOptions = Omit<BrowserPlatformOptions, 'id' | 'keyCodes'>;

function runtime(win: Window | undefined): { tizen?: TizenGlobal; webapis?: WebapisGlobal } {
  return (win ?? {}) as { tizen?: TizenGlobal; webapis?: WebapisGlobal };
}

/** Registers the media keys the TV supports; returns the ones that succeeded. */
function registerMediaKeys(tizen: TizenGlobal | undefined): string[] {
  const input = tizen?.tvinputdevice;
  if (typeof input?.registerKey !== 'function') return [];
  let supported: Set<string> | null = null;
  try {
    const keys = input.getSupportedKeys?.();
    if (Array.isArray(keys)) supported = new Set(keys.map((k: { name: string }) => k.name));
  } catch {
    // Unknown: try every key.
  }
  const registered: string[] = [];
  for (const name of TIZEN_MEDIA_KEYS) {
    if (supported && !supported.has(name)) continue;
    try {
      input.registerKey(name);
      registered.push(name);
    } catch {
      // Not supported on this model: the key simply never arrives.
    }
  }
  return registered;
}

export function createTizenPlatform(options: TizenPlatformOptions = {}): TizenPlatform {
  const win = options.window ?? defaultWindow();
  const base = createBrowserPlatform({
    deviceName: 'Samsung Tizen TV',
    ...options,
    id: 'tizen',
    keyCodes: TIZEN_KEY_CODES,
  });
  const { tizen, webapis } = runtime(win);
  const registeredKeys = registerMediaKeys(tizen);

  return {
    ...base,
    registeredKeys,

    exit() {
      try {
        const app = tizen?.application?.getCurrentApplication?.();
        if (typeof app?.exit === 'function') {
          app.exit();
          return;
        }
      } catch {
        // Fall back to the browser behaviour.
      }
      base.exit();
    },

    setScreensaverEnabled(enabled) {
      const appcommon = webapis?.appcommon;
      const states = appcommon?.AppCommonScreenSaverState;
      const state = enabled ? states?.SCREEN_SAVER_ON : states?.SCREEN_SAVER_OFF;
      if (typeof appcommon?.setScreenSaver === 'function' && state !== undefined) {
        try {
          appcommon.setScreenSaver(
            state,
            () => undefined,
            () => undefined,
          );
          return;
        } catch {
          // Fall back to the Wake Lock path of the browser adapter.
        }
      }
      base.setScreensaverEnabled(enabled);
    },

    dispose() {
      for (const name of registeredKeys) {
        try {
          tizen?.tvinputdevice?.unregisterKey?.(name);
        } catch {
          // Ignore: the app is going away.
        }
      }
      base.dispose();
    },
  };
}
