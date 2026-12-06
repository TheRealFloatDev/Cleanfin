/**
 * @cleanfin/core – UI-free, DOM-free client logic (Jellyfin API, auth,
 * profiles, device profile, playback decisions).
 *
 * Must not depend on `@cleanfin/platform`, `@cleanfin/ui` or any DOM API.
 */
export type { ServerInfo } from './server';
export type { Profile, ProfileUser } from './profile';
export { profileId } from './profile';
export type { KeyValueStorage } from './storage';
export type { DeviceInfo, ClientInfo } from './device';
