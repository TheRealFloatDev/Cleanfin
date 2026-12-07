import { createApiClient, type ApiClient, type FetchFn } from '../http/client';
import {
  HttpError,
  isAbortError,
  NetworkError,
  TimeoutError,
  UnauthorizedError,
} from '../http/errors';

/**
 * Result of {@link checkAccessToken}:
 *
 * - `valid`: the server answered an authenticated request.
 * - `unauthorized`: the server rejected the token with 401.
 * - `suspect`: the server is reachable (its public endpoint answers), but the
 *   authenticated request failed without any HTTP status – what a reverse
 *   proxy's 401 without CORS headers looks like in a browser. Not proof on its
 *   own: callers should require it repeatedly before treating the token as
 *   rejected.
 * - `unreachable`: the public endpoint did not answer either (offline, server down).
 * - `unknown`: anything else (timeouts, 5xx …) – no conclusion.
 */
export type AccessCheck = 'valid' | 'unauthorized' | 'suspect' | 'unreachable' | 'unknown';

export interface AccessCheckOptions {
  readonly signal?: AbortSignal | undefined;
  /** Per-probe timeout (default 5 s). */
  readonly timeoutMs?: number | undefined;
  /** Custom `fetch` (tests). */
  readonly fetch?: FetchFn | undefined;
}

/** Public, unauthenticated and cheap: answered with CORS headers by Jellyfin itself. */
const PUBLIC_PROBE = '/System/Info/Public';
/** Cheap authenticated endpoint. */
const AUTH_PROBE = '/Users/Me';

/**
 * Probes whether `api`'s access token is still accepted: first the public
 * `/System/Info/Public` (is the server reachable at all?), then the
 * authenticated `/Users/Me`. Uses fresh clients without the app's callbacks,
 * so a probe never triggers another probe. Never throws (except when
 * `signal` aborts).
 */
export async function checkAccessToken(
  api: Pick<ApiClient, 'address' | 'accessToken' | 'device' | 'client'>,
  options: AccessCheckOptions = {},
): Promise<AccessCheck> {
  const base = {
    address: api.address,
    device: api.device,
    client: api.client,
    fetch: options.fetch,
    timeoutMs: options.timeoutMs ?? 5000,
  };
  try {
    await createApiClient(base).get(PUBLIC_PROBE, { signal: options.signal });
  } catch (error) {
    if (isAbortError(error)) throw error;
    return 'unreachable';
  }
  try {
    await createApiClient({ ...base, accessToken: api.accessToken }).get(AUTH_PROBE, {
      signal: options.signal,
    });
    return 'valid';
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (error instanceof UnauthorizedError) return 'unauthorized';
    if (error instanceof HttpError) return 'unknown';
    if (error instanceof TimeoutError) return 'unknown';
    if (error instanceof NetworkError) return 'suspect';
    return 'unknown';
  }
}
