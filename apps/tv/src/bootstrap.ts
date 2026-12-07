import { createProfileStore, type ClientInfo, type ProfileStore } from '@cleanfin/core';
import {
  createLocalStorage,
  createPlatform,
  withCodecOverrides,
  type CodecOverrides,
  type Platform,
  type PlatformDeviceInfo,
} from '@cleanfin/platform';
import type { QueryClient } from '@tanstack/solid-query';
import { createAppQueryClient } from './session';
import {
  capabilityOverridesFrom,
  createSettingsStore,
  peekSettings,
  type CapabilitySettings,
  type SettingsStore,
} from './settings';

/** `Client=""`/`Version=""` of the Jellyfin auth header. */
export const CLIENT_INFO: ClientInfo = { name: 'Cleanfin', version: __APP_VERSION__ };

/** Everything the app needs, created once before the first render. */
export interface AppServices {
  readonly platform: Platform;
  readonly device: PlatformDeviceInfo;
  /** Capability overrides the platform was created with (advanced settings; change = restart). */
  readonly capabilityOverrides: CapabilitySettings;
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
 * 1. Reads the settings once (before the platform exists) for the
 *    capability overrides (webOS DTS/passthrough, per-codec force on/off) –
 *    the platform caches capabilities, so changing them needs a restart.
 * 2. Creates the platform, then the settings and profile stores on
 *    `platform.storage`.
 * 3. Cold start: no profile is active – the user picks one ("Who's watching?").
 * 4. Resolves the device info (≤ 600 ms on webOS) for the auth header.
 */
export async function bootstrap(options: BootstrapOptions = {}): Promise<AppServices> {
  const win = options.window ?? window;
  const capabilityOverrides = capabilityOverridesFrom(peekSettings(createLocalStorage(win)));
  const platform = withCodecOverrides(
    options.platform ??
      createPlatform({
        window: win,
        capabilityOverrides: {
          dts: capabilityOverrides.dts,
          passthrough: capabilityOverrides.passthrough,
        },
      }),
    codecOverridesFrom(capabilityOverrides),
  );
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

/** Per-codec settings → the platform's codec overrides. */
export function codecOverridesFrom(settings: CapabilitySettings): CodecOverrides {
  const { hevc, av1, ...audio } = settings.codecs;
  const video: Partial<Record<'hevc' | 'av1', boolean>> = {};
  if (hevc !== undefined) video.hevc = hevc;
  if (av1 !== undefined) video.av1 = av1;
  return { video, audio };
}
