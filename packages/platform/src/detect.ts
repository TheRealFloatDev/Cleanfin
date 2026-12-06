import type { PlatformId } from './types';

/**
 * Detects the runtime platform from the user agent.
 * webOS TVs report `Web0S` (with a zero), Tizen reports `Tizen`.
 */
export function detectPlatform(userAgent: string = navigator.userAgent): PlatformId {
  if (/Web0S|webOS/i.test(userAgent)) return 'webos';
  if (/Tizen/i.test(userAgent)) return 'tizen';
  return 'browser';
}
