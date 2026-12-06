import type { ClientInfo, DeviceInfo } from '../device';
import { linkSignals } from '../util/abort';
import { buildAuthorizationHeader } from './authorization';
import {
  AbortedError,
  HttpError,
  NetworkError,
  redactUrl,
  TimeoutError,
  UnauthorizedError,
} from './errors';
import { joinUrl, type QueryParams } from './query';

/** The `fetch` signature core needs (injectable for tests). */
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export type HttpMethod = 'GET' | 'POST' | 'DELETE';

/** Default per-request timeout. */
export const DEFAULT_TIMEOUT_MS = 20_000;

export interface ApiClientOptions {
  /** Normalised server base URL without trailing slash (see `normalizeServerAddress`). */
  readonly address: string;
  /** Access token of the signed-in user, if any. */
  readonly accessToken?: string | undefined;
  readonly device: DeviceInfo;
  readonly client: ClientInfo;
  /** Custom `fetch` (tests, instrumentation). Defaults to the global `fetch`. */
  readonly fetch?: FetchFn | undefined;
  /** Per-request timeout in ms. Default {@link DEFAULT_TIMEOUT_MS}. */
  readonly timeoutMs?: number | undefined;
  /**
   * Called when a request sent with an access token is answered with 401
   * (token revoked or expired), at most once per client instance (clients
   * from `withAccessToken` are new instances and inherit the callback). Lets
   * the app mark the profile as signed out. The request still rejects with
   * {@link UnauthorizedError}; exceptions thrown by the callback are ignored.
   */
  readonly onUnauthorized?: ((error: UnauthorizedError) => void) | undefined;
  /**
   * Called when a request sent with an access token fails without any HTTP
   * status (connection error, CORS block – {@link NetworkError}, but not a
   * {@link TimeoutError} or a cancellation). A reverse proxy that answers 401
   * without CORS headers looks exactly like this in a browser, so the app can
   * probe whether the server is reachable and the token still valid (see
   * `checkAccessToken`). Called for every such failure; exceptions are ignored.
   */
  readonly onNetworkError?: ((error: NetworkError) => void) | undefined;
}

export interface RequestOptions {
  readonly query?: QueryParams | undefined;
  /** JSON-serialised request body. */
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
  /** Overrides the client's timeout for this request; `0` disables it. */
  readonly timeoutMs?: number | undefined;
}

/**
 * Thin, typed `fetch` wrapper for one Jellyfin server.
 *
 * Immutable: use {@link ApiClient.withAccessToken} after signing in.
 * Errors: {@link NetworkError} / {@link TimeoutError}, {@link HttpError} /
 * {@link UnauthorizedError}, {@link AbortedError} when `signal` aborts.
 */
export interface ApiClient {
  readonly address: string;
  readonly accessToken: string | undefined;
  readonly device: DeviceInfo;
  readonly client: ClientInfo;
  /** Returns a copy of this client using `accessToken`. */
  withAccessToken(accessToken: string | undefined): ApiClient;
  /** The `Authorization` header value this client sends. */
  authorizationHeader(): string;
  /**
   * Absolute URL for `path` on this server. With `withToken`, appends
   * `ApiKey=<token>` for consumers that cannot send headers (`<video src>`,
   * trickplay sprites). Jellyfin 10.11 always accepts `ApiKey`; the legacy
   * `api_key` only while `EnableLegacyAuthorization` is on (the default in
   * 10.11, but it can be switched off), so `ApiKey` is the safe choice.
   */
  url(path: string, query?: QueryParams, options?: { withToken?: boolean }): string;
  /** Performs a request and returns the parsed JSON body (`undefined` for empty bodies). */
  request<T>(method: HttpMethod, path: string, options?: RequestOptions): Promise<T>;
  get<T>(path: string, options?: RequestOptions): Promise<T>;
  post<T>(path: string, options?: RequestOptions): Promise<T>;
  delete<T>(path: string, options?: RequestOptions): Promise<T>;
}

/** Creates an {@link ApiClient}. */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const address = options.address.replace(/\/+$/, '');
  const doFetch: FetchFn = options.fetch ?? ((input, init) => fetch(input, init));
  const defaultTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let unauthorizedReported = false;

  const reportUnauthorized = (error: UnauthorizedError): void => {
    if (unauthorizedReported || options.accessToken === undefined || !options.onUnauthorized) {
      return;
    }
    unauthorizedReported = true;
    try {
      options.onUnauthorized(error);
    } catch (callbackError) {
      console.warn('[cleanfin/core] onUnauthorized callback failed', callbackError);
    }
  };

  const reportNetworkError = (error: Error): void => {
    if (
      !(error instanceof NetworkError) ||
      error instanceof TimeoutError ||
      options.accessToken === undefined ||
      !options.onNetworkError
    ) {
      return;
    }
    try {
      options.onNetworkError(error);
    } catch (callbackError) {
      console.warn('[cleanfin/core] onNetworkError callback failed', callbackError);
    }
  };

  const api: ApiClient = {
    address,
    accessToken: options.accessToken,
    device: options.device,
    client: options.client,

    withAccessToken(accessToken) {
      return createApiClient({ ...options, accessToken });
    },

    authorizationHeader() {
      return buildAuthorizationHeader(options.client, options.device, options.accessToken);
    },

    url(path, query, urlOptions) {
      const withToken = urlOptions?.withToken === true && options.accessToken !== undefined;
      return joinUrl(address, path, withToken ? { ...query, ApiKey: options.accessToken } : query);
    },

    async request<T>(method: HttpMethod, path: string, requestOptions: RequestOptions = {}) {
      const url = joinUrl(address, path, requestOptions.query);
      const headers: Record<string, string> = {
        Accept: 'application/json',
        Authorization: api.authorizationHeader(),
      };
      let body: string | undefined;
      if (requestOptions.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(requestOptions.body);
      }

      const external = requestOptions.signal;
      if (external?.aborted) throw new AbortedError();
      const { controller, dispose } = linkSignals([external]);
      const timeoutMs = requestOptions.timeoutMs ?? defaultTimeout;
      let timedOut = false;
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, timeoutMs)
          : undefined;

      try {
        let response: Response;
        try {
          response = await doFetch(url, { method, headers, body, signal: controller.signal });
        } catch (error) {
          const translated = translateFetchError(error, { timedOut, external, timeoutMs, url });
          reportNetworkError(translated);
          throw translated;
        }

        let text: string;
        try {
          text = await response.text();
        } catch (error) {
          throw translateFetchError(error, { timedOut, external, timeoutMs, url });
        }

        if (response.status === 401) {
          const error = new UnauthorizedError(url, text);
          reportUnauthorized(error);
          throw error;
        }
        if (!response.ok) throw new HttpError(response.status, url, text);
        if (text === '') return undefined as T;
        try {
          return JSON.parse(text) as T;
        } catch {
          // Some endpoints answer with plain text; hand it back unchanged.
          return text as unknown as T;
        }
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        dispose();
      }
    },

    get(path, requestOptions) {
      return api.request('GET', path, requestOptions);
    },
    post(path, requestOptions) {
      return api.request('POST', path, requestOptions);
    },
    delete(path, requestOptions) {
      return api.request('DELETE', path, requestOptions);
    },
  };
  return api;
}

function translateFetchError(
  error: unknown,
  context: { timedOut: boolean; external: AbortSignal | undefined; timeoutMs: number; url: string },
): Error {
  if (context.external?.aborted) return new AbortedError();
  if (context.timedOut) return new TimeoutError(context.timeoutMs, context.url);
  const message = redactUrl(error instanceof Error ? error.message : String(error));
  return new NetworkError(`Network request failed: ${message}`, { url: context.url, cause: error });
}
