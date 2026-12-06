import type { PlatformId } from './types';

/** Members of the webOS runtime objects (`webOSSystem` since webOS 3/4, `PalmSystem` before). */
const WEBOS_MEMBERS = ['deviceInfo', 'identifier', 'launchParams', 'platformBack', 'getIdentifier'];
/** Members of the Tizen Web Device API object. */
const TIZEN_MEMBERS = ['application', 'systeminfo', 'tvinputdevice', 'filesystem'];

/**
 * `true` if `value` looks like a runtime-injected API object: an object (not
 * a DOM node or collection, which `window.<id>` yields for elements with that
 * id/name) that has at least one of the expected members.
 */
function isRuntimeObject(value: unknown, members: readonly string[]): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.nodeType === 'number' || typeof obj.namedItem === 'function') return false;
  return members.some((member) => member in obj);
}

/**
 * Detects the runtime platform.
 *
 * webOS TVs report `Web0S` (with a zero) in the user agent, Tizen reports
 * `Tizen`. If a window is given, the runtime-injected globals
 * (`webOSSystem`/`PalmSystem`, `tizen`) are checked first, which also covers
 * user agents changed by the user. Their shape is checked, so an element with
 * `id="tizen"` (exposed as `window.tizen`) is not mistaken for the runtime.
 */
export function detectPlatform(
  userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  win?: unknown,
): PlatformId {
  const globals = (win ?? {}) as Record<string, unknown>;
  if (
    isRuntimeObject(globals.webOSSystem, WEBOS_MEMBERS) ||
    isRuntimeObject(globals.PalmSystem, WEBOS_MEMBERS)
  ) {
    return 'webos';
  }
  if (isRuntimeObject(globals.tizen, TIZEN_MEMBERS)) return 'tizen';
  if (/Web0S|webOS/i.test(userAgent)) return 'webos';
  if (/Tizen/i.test(userAgent)) return 'tizen';
  return 'browser';
}
