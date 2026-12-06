/** Query parameters whose values never appear in error messages or `url` fields. */
const SENSITIVE_PARAMS: readonly string[] = ['secret', 'api_key', 'apikey', 'token', 'accesstoken'];

/**
 * Replaces the values of credential query parameters (`secret`, `api_key`,
 * `ApiKey`, `Token`, `AccessToken`; case-insensitive) with `REDACTED`, so a
 * URL can be logged or shown.
 */
export function redactUrl(url: string): string {
  return url.replace(/([?&])([^=&#]+)=([^&#]*)/g, (match, sep: string, key: string) => {
    let name = key;
    try {
      name = decodeURIComponent(key);
    } catch {
      // keep the raw key
    }
    return SENSITIVE_PARAMS.includes(name.toLowerCase()) ? `${sep}${key}=REDACTED` : match;
  });
}

/** Base class of all errors thrown by `@cleanfin/core`. */
export class CleanfinError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CleanfinError';
  }
}

/** The request was cancelled through its `AbortSignal`. */
export class AbortedError extends CleanfinError {
  constructor(message = 'The operation was aborted') {
    super(message);
    this.name = 'AbortError';
  }
}

/** The server could not be reached (DNS, connection refused, CORS, TLS, offline …). */
export class NetworkError extends CleanfinError {
  readonly url: string | undefined;
  readonly cause: unknown;

  /** `url` is stored with credentials redacted (see {@link redactUrl}). */
  constructor(message: string, options: { url?: string | undefined; cause?: unknown } = {}) {
    super(message);
    this.name = 'NetworkError';
    this.url = options.url === undefined ? undefined : redactUrl(options.url);
    this.cause = options.cause;
  }
}

/** The request did not complete within its timeout. */
export class TimeoutError extends NetworkError {
  readonly timeoutMs: number;

  constructor(timeoutMs: number, url?: string) {
    super(`Request timed out after ${timeoutMs} ms`, { url });
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** The server answered with a non-2xx status. */
export class HttpError extends CleanfinError {
  readonly status: number;
  readonly url: string;
  /** Response body as text (may be empty). */
  readonly body: string;

  /** `url` is stored with credentials redacted (see {@link redactUrl}). */
  constructor(status: number, url: string, body = '', message?: string) {
    super(message ?? `HTTP ${status} for ${redactUrl(url)}`);
    this.name = 'HttpError';
    this.status = status;
    this.url = redactUrl(url);
    this.body = body;
  }
}

/** HTTP 401: missing, wrong or revoked access token / credentials. */
export class UnauthorizedError extends HttpError {
  constructor(url: string, body = '') {
    super(401, url, body, `Unauthorized (401) for ${redactUrl(url)}`);
    this.name = 'UnauthorizedError';
  }
}

/** The server runs a Jellyfin version older than {@link MIN_SERVER_VERSION}. */
export class ServerTooOldError extends CleanfinError {
  readonly version: string;
  readonly minimumVersion: string;
  readonly address: string;

  constructor(version: string, minimumVersion: string, address: string) {
    super(`Jellyfin ${version} at ${address} is too old; ${minimumVersion} or newer is required`);
    this.name = 'ServerTooOldError';
    this.version = version;
    this.minimumVersion = minimumVersion;
    this.address = address;
  }
}

/** The address answered, but not like a Jellyfin server. */
export class NotJellyfinServerError extends CleanfinError {
  readonly address: string;

  constructor(address: string) {
    super(`${address} does not look like a Jellyfin server`);
    this.name = 'NotJellyfinServerError';
    this.address = address;
  }
}

/** True for cancellations (our {@link AbortedError} or a native `AbortError`). */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
