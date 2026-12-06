/**
 * Identity of the physical device, used for the Jellyfin
 * `Authorization: MediaBrowser ... Device="", DeviceId=""` header.
 *
 * Provided by the platform layer; core only consumes it.
 */
export interface DeviceInfo {
  /** Human-readable device name shown in the Jellyfin dashboard, e.g. `LG OLED55A1`. */
  readonly deviceName: string;
  /**
   * Stable, unique id for this device/installation. Must survive app restarts;
   * Jellyfin binds access tokens to it.
   */
  readonly deviceId: string;
}

/** Identity of this client application (`Client=""`, `Version=""` in the auth header). */
export interface ClientInfo {
  readonly name: string;
  readonly version: string;
}
