/**
 * Compile-time contract: the platform layer must satisfy core's service
 * interfaces structurally, without core depending on platform.
 * This file has no runtime code; it fails `pnpm typecheck` if the two drift.
 */
import type { DeviceInfo, KeyValueStorage } from '@cleanfin/core';
import type { Platform, PlatformDeviceInfo, PlatformStorage } from '@cleanfin/platform';

type Assert<T extends true> = T;
type Extends<A, B> = [A] extends [B] ? true : false;

export type PlatformContract = [
  Assert<Extends<PlatformStorage, KeyValueStorage>>,
  Assert<Extends<Platform['storage'], KeyValueStorage>>,
  Assert<Extends<PlatformDeviceInfo, DeviceInfo>>,
  Assert<Extends<Awaited<ReturnType<Platform['getDeviceInfo']>>, DeviceInfo>>,
];
