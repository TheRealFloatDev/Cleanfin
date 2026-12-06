import { createProfileStore, type ClientInfo, type ProfileStore } from '@cleanfin/core';
import {
  createLocalStorage,
  createPlatform,
  type Platform,
  type PlatformDeviceInfo,
} from '@cleanfin/platform';
import type { QueryClient } from '@tanstack/solid-query';
import { createAppQueryClient } from './session';
import {
  capabilityOverridesFrom,
  createSettingsStore,
  peekSettings,
  type SettingsStore,
} from './settings';

/** `Client=""`/`Version=""` of the Jellyfin auth header. */
export const CLIENT_INFO: ClientInfo = { name: 'Cleanfin', version: __APP_VERSION__ };

/** Everything the app needs, created once before the first render. */
export interface AppServices {
  readonly platform: Platform;
  readonly device: PlatformDeviceInfo;
  /** webOS capability overrides the platform was created with (from the advanced settings). */
  readonly capabilityOverrides: { readonly dts: boolean; readonly passthrough: boolean };
  readonly settings: SettingsStore;
  readonly profileStore: ProfileStore;
  readonly queryClient: QueryClient;
  readonly client: ClientInfo;
}

export interface BootstrapOptions {
  readonly window?: Window;
  /** Use an existing platform (tests); otherwise `createPlatform()`. */
  readonly platform?: Platform;
}

/**
 * Creates the services:
 * 1. Reads the settings once (before the platform exists) for the webOS
 *    capability overrides (DTS, passthrough) – the platform caches
 *    capabilities, so changing them needs a restart.
 * 2. Creates the platform, then the settings and profile stores on
 *    `platform.storage`.
 * 3. Cold start: no profile is active – the user picks one ("Who's watching?").
 * 4. Resolves the device info (≤ 600 ms on webOS) for the auth header.
 */
export async function bootstrap(options: BootstrapOptions = {}): Promise<AppServices> {
  const win = options.window ?? window;
  const capabilityOverrides = capabilityOverridesFrom(peekSettings(createLocalStorage(win)));
  const platform = options.platform ?? createPlatform({ window: win, capabilityOverrides });
  const settings = createSettingsStore(platform.storage);
  const profileStore = createProfileStore(platform.storage);
  if (profileStore.get().activeProfileId !== null) profileStore.setActiveProfile(null);
  const device = await platform.getDeviceInfo();
  return {
    platform,
    device,
    capabilityOverrides,
    settings,
    profileStore,
    queryClient: createAppQueryClient(),
    client: CLIENT_INFO,
  };
}
