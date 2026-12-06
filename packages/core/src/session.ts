import type { ClientInfo, DeviceInfo } from './device';
import { createApiClient, type ApiClient, type FetchFn } from './http/client';
import type { NetworkError, UnauthorizedError } from './http/errors';
import type { Profile } from './profile';

/**
 * A signed-in user on one server: what every library / playback call needs.
 * Entities returned for this session carry `serverId`.
 */
export interface UserSession {
  readonly api: ApiClient;
  readonly serverId: string;
  readonly userId: string;
}

/** Creates the {@link UserSession} for a stored profile. */
export function createUserSession(
  profile: Profile,
  deps: {
    device: DeviceInfo;
    client: ClientInfo;
    fetch?: FetchFn;
    timeoutMs?: number;
    /** Passed to the {@link ApiClient}: called on the first 401 (token revoked/expired). */
    onUnauthorized?: (error: UnauthorizedError) => void;
    /** Passed to the {@link ApiClient}: an authenticated request failed without HTTP status. */
    onNetworkError?: (error: NetworkError) => void;
  },
): UserSession {
  return {
    api: createApiClient({
      address: profile.server.address,
      accessToken: profile.accessToken,
      device: deps.device,
      client: deps.client,
      fetch: deps.fetch,
      timeoutMs: deps.timeoutMs,
      onUnauthorized: deps.onUnauthorized,
      onNetworkError: deps.onNetworkError,
    }),
    serverId: profile.server.id,
    userId: profile.user.id,
  };
}
