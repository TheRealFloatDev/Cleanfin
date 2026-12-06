/**
 * Compile-time contract: the platform layer must satisfy core's service
 * interfaces structurally, without core depending on platform.
 * This file has no runtime code; it fails `pnpm typecheck` if the two drift.
 */
import type {
  DeviceInfo,
  DolbyVisionSupport as CoreDolbyVisionSupport,
  KeyValueStorage,
  MediaCapabilities as CoreMediaCapabilities,
  Subscribable as CoreSubscribable,
  VideoCodecSupport as CoreVideoCodecSupport,
} from '@cleanfin/core';
import type {
  DolbyVisionSupport as PlatformDolbyVisionSupport,
  MediaCapabilities as PlatformMediaCapabilities,
  Platform,
  PlatformDeviceInfo,
  PlatformStorage,
  Subscribable as PlatformSubscribable,
  VideoCodecSupport as PlatformVideoCodecSupport,
} from '@cleanfin/platform';

type Assert<T extends true> = T;
type Extends<A, B> = [A] extends [B] ? true : false;
/** Exact type equality (mutual assignability would ignore extra optional fields). */
/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- the standard exact-equality trick */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/* eslint-enable @typescript-eslint/no-unnecessary-type-parameters */
/** Keys the platform reports that core does not know (would be dropped silently). */
type Unknown<P, C> = Exclude<keyof P, keyof C>;

export type PlatformContract = [
  // Services
  Assert<Extends<PlatformStorage, KeyValueStorage>>,
  Assert<Extends<Platform['storage'], KeyValueStorage>>,
  Assert<Extends<PlatformDeviceInfo, DeviceInfo>>,
  Assert<Extends<Awaited<ReturnType<Platform['getDeviceInfo']>>, DeviceInfo>>,
  Assert<Extends<PlatformSubscribable<string>, CoreSubscribable<string>>>,

  // Media capabilities: `await platform.getMediaCapabilities()` goes straight
  // into `buildDeviceProfile()`.
  Assert<Extends<PlatformMediaCapabilities, CoreMediaCapabilities>>,
  Assert<Extends<Awaited<ReturnType<Platform['getMediaCapabilities']>>, CoreMediaCapabilities>>,
  // Every field the platform reports is understood by core …
  Assert<Equals<Unknown<PlatformMediaCapabilities, CoreMediaCapabilities>, never>>,
  Assert<Equals<Unknown<PlatformVideoCodecSupport, CoreVideoCodecSupport>, never>>,
  Assert<Equals<Unknown<PlatformDolbyVisionSupport, CoreDolbyVisionSupport>, never>>,
  // … and the value types of shared fields are identical, not just compatible.
  Assert<Equals<PlatformVideoCodecSupport, CoreVideoCodecSupport>>,
  Assert<Equals<PlatformDolbyVisionSupport, CoreDolbyVisionSupport>>,
  Assert<Equals<PlatformMediaCapabilities, Omit<CoreMediaCapabilities, CoreOnlyCapabilityFields>>>,
];

/**
 * Fields core accepts but the platform does not report yet. Listed explicitly
 * so a new core field shows up here (and gets a decision) instead of being
 * silently absent: `canSwitchAudioTracks` – no adapter probes
 * `video.audioTracks` yet, so core treats it as `false`.
 */
export type CoreOnlyCapabilityFields = 'canSwitchAudioTracks';

export type CoreOnlyContract = Assert<
  Equals<
    Exclude<keyof CoreMediaCapabilities, keyof PlatformMediaCapabilities>,
    CoreOnlyCapabilityFields
  >
>;
