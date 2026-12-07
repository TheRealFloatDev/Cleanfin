import { createBrowserPlatform, type BrowserPlatform } from './browser';
import { detectPlatform } from './detect';
import { defaultWindow } from './shared';
import { createTizenPlatform } from './tizen';
import type { PlatformId } from './types';
import { createWebosPlatform, type WebosPlatform } from './webos';
import type { WebosCapabilityOverrides } from './webos-capabilities';

export interface CreatePlatformOptions {
  /** Window to use; defaults to the global `window`. */
  readonly window?: Window;
  /** Overrides `navigator.userAgent`. */
  readonly userAgent?: string;
  /** Skip detection (e.g. to debug the webOS adapter in a desktop browser). */
  readonly force?: PlatformId;
  /** Prefix for localStorage keys. Default `cleanfin:`. */
  readonly storagePrefix?: string;
  /**
   * webOS only: switches for unverifiable capability claims (DTS opt-in,
   * AC3/EAC3 passthrough, DV profile 8, audio-track switching), e.g. from the
   * advanced settings.
   */
  readonly capabilityOverrides?: WebosCapabilityOverrides;
}

/** Detects the platform and creates the matching adapter. Call once at startup. */
export function createPlatform(
  options: CreatePlatformOptions = {},
): BrowserPlatform | WebosPlatform {
  const win = options.window ?? defaultWindow();
  const userAgent = options.userAgent ?? win?.navigator.userAgent ?? '';
  const id = options.force ?? detectPlatform(userAgent, win);
  const common = {
    ...(win ? { window: win } : {}),
    userAgent,
    ...(options.storagePrefix === undefined ? {} : { storagePrefix: options.storagePrefix }),
  };
  switch (id) {
    case 'webos':
      return createWebosPlatform({
        ...common,
        ...(options.capabilityOverrides
          ? { capabilityOverrides: options.capabilityOverrides }
          : {}),
      });
    case 'tizen':
      return createTizenPlatform(common);
    case 'browser':
      return createBrowserPlatform(common);
  }
}
