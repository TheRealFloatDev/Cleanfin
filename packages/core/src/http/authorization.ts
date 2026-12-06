import type { ClientInfo, DeviceInfo } from '../device';

/**
 * Builds the Jellyfin `Authorization` header value:
 * `MediaBrowser Client="…", Device="…", DeviceId="…", Version="…", Token="…"`.
 *
 * Every value is percent-encoded (`encodeURIComponent`), which the server
 * decodes; this keeps quotes, commas and non-ASCII device names from breaking
 * the header (non-Latin-1 characters are not allowed in header values at all).
 */
export function buildAuthorizationHeader(
  client: ClientInfo,
  device: DeviceInfo,
  accessToken?: string,
): string {
  const parts: [string, string][] = [
    ['Client', client.name],
    ['Device', device.deviceName],
    ['DeviceId', device.deviceId],
    ['Version', client.version],
  ];
  if (accessToken) parts.push(['Token', accessToken]);
  return `MediaBrowser ${parts.map(([key, value]) => `${key}="${encodeURIComponent(value)}"`).join(', ')}`;
}
