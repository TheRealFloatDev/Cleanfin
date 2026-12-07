/** @cleanfin/platform – platform interface and adapters (browser, webOS, Tizen). */
export type {
  AppVisibility,
  AudioCodec,
  ContainerFormat,
  DolbyVisionSupport,
  HdrFormat,
  InputAction,
  MediaCapabilities,
  Platform,
  PlatformDeviceInfo,
  PlatformId,
  PlatformStorage,
  Subscribable,
  VideoCodec,
  VideoCodecSupport,
} from './types';
export { detectPlatform } from './detect';
export { createPlatform, type CreatePlatformOptions } from './create';
export {
  createBrowserPlatform,
  probeBrowserCapabilities,
  supportsAudioTrackSwitching,
  type BrowserPlatform,
  type CapabilityWindow,
  type BrowserPlatformOptions,
} from './browser';
export {
  createWebosPlatform,
  DEFAULT_STARTUP_TIMEOUT_MS,
  type WebosPlatform,
  type WebosPlatformOptions,
  type WebosSystemInfo,
} from './webos';
export {
  createTizenPlatform,
  TIZEN_MEDIA_KEYS,
  type TizenPlatform,
  type TizenPlatformOptions,
} from './tizen';
export { createLocalStorage, createWebStorage, type WebStorage } from './storage';
export { createValue, type WritableValue } from './value';
export {
  bridgeFactoryFromWindow,
  createLunaClient,
  LunaError,
  type LunaBridge,
  type LunaClient,
  type LunaErrorKind,
  type LunaResponse,
} from './luna';
export { editableKind, mapKeyEvent, TIZEN_KEY_CODES, WEBOS_KEY_CODES } from './keys';
export {
  capabilityEntryFor,
  DEFAULT_WEBOS_CAPABILITY_OVERRIDES,
  detectWebosVersion,
  resolveWebosCapabilities,
  WEBOS_CAPABILITY_TABLE,
  webosVersionFromChromium,
  webosVersionFromPlatformMajor,
  type Claim,
  type Evidence,
  type WebosCapabilityEntry,
  type WebosCapabilityOverrides,
  type WebosVersionDetection,
  type WebosVersionHints,
} from './webos-capabilities';
export { createMediaProbe, type MediaProbe } from './probe';
export { normalizeDolbyVision } from './capabilities';
export { applyCodecOverrides, withCodecOverrides, type CodecOverrides } from './codec-overrides';
