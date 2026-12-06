import type { PlatformId } from './types';

/**
 * Detects the runtime platform.
 *
 * webOS TVs report `Web0S` (with a zero) in the user agent, Tizen reports
 * `Tizen`. If a window is given, the runtime-injected globals
 * (`webOSSystem`/`PalmSystem`, `tizen`) are checked first, which also covers
 * user agents changed by the user.
 */
export function detectPlatform(
  userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  win?: unknown,
): PlatformId {
  const globals = (win ?? {}) as Record<string, unknown>;
  if (globals.webOSSystem !== undefined || globals.PalmSystem !== undefined) return 'webos';
  if (globals.tizen !== undefined) return 'tizen';
  if (/Web0S|webOS/i.test(userAgent)) return 'webos';
  if (/Tizen/i.test(userAgent)) return 'tizen';
  return 'browser';
}
