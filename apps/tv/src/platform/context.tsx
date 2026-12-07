import type { Platform, PlatformDeviceInfo, Subscribable } from '@cleanfin/platform';
import type { CapabilitySettings } from '../settings';
import {
  createContext,
  createSignal,
  onCleanup,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';

/** What the shell knows about the device after bootstrap. */
export interface PlatformServices {
  readonly platform: Platform;
  /** Resolved once during bootstrap (Jellyfin auth header). */
  readonly device: PlatformDeviceInfo;
  /** webOS capability overrides the platform was created with (change needs a restart). */
  readonly capabilityOverrides: CapabilitySettings;
}

const PlatformContext = createContext<PlatformServices>();

export function PlatformProvider(props: {
  services: PlatformServices;
  children?: JSX.Element;
}): JSX.Element {
  return (
    // eslint-disable-next-line solid/reactivity -- services never change
    <PlatformContext.Provider value={props.services}>{props.children}</PlatformContext.Provider>
  );
}

/** The platform adapter (`mapKey`, `storage`, `visibility`, `exit()` …). */
export function usePlatform(): Platform {
  return usePlatformServices().platform;
}

export function usePlatformServices(): PlatformServices {
  const services = useContext(PlatformContext);
  if (!services) throw new Error('usePlatform: missing <PlatformProvider>');
  return services;
}

/** Turns a platform `Subscribable` into a Solid accessor for the lifetime of the owner. */
export function fromSubscribable<T>(source: Subscribable<T>): Accessor<T> {
  const [value, setValue] = createSignal<T>(source.get());
  onCleanup(source.subscribe((v) => setValue(() => v)));
  return value;
}
