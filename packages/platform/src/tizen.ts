/**
 * Samsung Tizen: NOT IMPLEMENTED yet (planned for M4).
 *
 * Falls back to the browser adapter with the Tizen remote key codes
 * (Back 10009, MediaPlayPause 10252). Missing compared to a real adapter:
 * `tizen.tvinputdevice.registerKey()` for media keys, `tizen.application`
 * exit, `webapis.productinfo` device info, a Tizen capability table and
 * screensaver control via `webapis.appcommon`.
 */
import {
  createBrowserPlatform,
  type BrowserPlatform,
  type BrowserPlatformOptions,
} from './browser';
import { TIZEN_KEY_CODES } from './keys';

export const TIZEN_NOT_IMPLEMENTED =
  'Tizen adapter not implemented; using browser adapter with Tizen key codes.';

export function createTizenPlatform(
  options: Omit<BrowserPlatformOptions, 'id' | 'keyCodes'> = {},
): BrowserPlatform {
  return createBrowserPlatform({
    deviceName: 'Samsung Tizen TV',
    ...options,
    id: 'tizen',
    keyCodes: TIZEN_KEY_CODES,
  });
}
