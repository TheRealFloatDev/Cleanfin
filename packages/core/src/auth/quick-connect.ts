import type { AuthenticationResult, QuickConnectResult } from '../api/dto';
import type { ApiClient } from '../http/client';
import { CleanfinError, HttpError, isAbortError, NetworkError } from '../http/errors';
import { sleep, throwIfAborted } from '../util/abort';
import { toAuthResult, type AuthResult } from './users';

/** Quick Connect is switched off on the server. */
export class QuickConnectDisabledError extends CleanfinError {
  constructor() {
    super('Quick Connect is disabled on this server');
    this.name = 'QuickConnectDisabledError';
  }
}

/** The Quick Connect code expired (or the server forgot it) before it was approved. */
export class QuickConnectExpiredError extends CleanfinError {
  constructor() {
    super('The Quick Connect code expired');
    this.name = 'QuickConnectExpiredError';
  }
}

export interface QuickConnectPollOptions {
  readonly signal?: AbortSignal | undefined;
  /** First delay between polls in ms. Default 2000. */
  readonly initialIntervalMs?: number | undefined;
  /** Upper bound for the delay in ms. Default 8000. */
  readonly maxIntervalMs?: number | undefined;
  /** Factor applied to the delay after each unanswered poll. Default 1.25. */
  readonly backoffFactor?: number | undefined;
  /** Give up after this many ms. Default 10 minutes (the server's code lifetime). */
  readonly timeoutMs?: number | undefined;
  /** Injectable clock and sleep for tests. */
  readonly now?: (() => number) | undefined;
  readonly sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
}

/** A running Quick Connect request. Show {@link code} to the user. */
export interface QuickConnectSession {
  /** Six-digit code the user enters in another signed-in Jellyfin client. */
  readonly code: string;
  /** Secret identifying this request; never show it. */
  readonly secret: string;
  /**
   * Polls until the code is approved, then signs in.
   * @throws QuickConnectExpiredError, AbortedError, HttpError (4xx), NetworkError (unreachable until the code expired)
   */
  waitForAuthorization(options?: QuickConnectPollOptions): Promise<AuthResult>;
}

/** Whether Quick Connect is enabled on the server (`/QuickConnect/Enabled`). */
export async function isQuickConnectEnabled(
  api: ApiClient,
  options: { signal?: AbortSignal } = {},
): Promise<boolean> {
  const enabled = await api.get<boolean | string | undefined>('/QuickConnect/Enabled', options);
  return enabled === true || enabled === 'true';
}

/**
 * Starts a Quick Connect request (`/QuickConnect/Initiate`).
 *
 * @throws QuickConnectDisabledError if the server has Quick Connect switched off
 */
export async function startQuickConnect(
  api: ApiClient,
  options: { signal?: AbortSignal } = {},
): Promise<QuickConnectSession> {
  let result: QuickConnectResult | undefined;
  try {
    result = await api.post<QuickConnectResult | undefined>('/QuickConnect/Initiate', options);
  } catch (error) {
    if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
      throw new QuickConnectDisabledError();
    }
    throw error;
  }
  if (!result?.Code || !result.Secret) throw new QuickConnectDisabledError();
  const { Code: code, Secret: secret } = result;
  return {
    code,
    secret,
    waitForAuthorization: (pollOptions) => waitForQuickConnect(api, secret, pollOptions),
  };
}

/**
 * Checks the state of a Quick Connect request once (`/QuickConnect/Connect`).
 *
 * @returns `true` once the user approved the code
 * @throws QuickConnectExpiredError if the server no longer knows the secret
 */
export async function checkQuickConnect(
  api: ApiClient,
  secret: string,
  options: { signal?: AbortSignal } = {},
): Promise<boolean> {
  try {
    const result = await api.get<QuickConnectResult | undefined>('/QuickConnect/Connect', {
      query: { secret },
      signal: options.signal,
    });
    return result?.Authenticated === true;
  } catch (error) {
    if (error instanceof HttpError && (error.status === 404 || error.status === 401)) {
      throw new QuickConnectExpiredError();
    }
    throw error;
  }
}

/** Exchanges an approved secret for an access token (`/Users/AuthenticateWithQuickConnect`). */
export async function authenticateWithQuickConnect(
  api: ApiClient,
  secret: string,
  options: { signal?: AbortSignal } = {},
): Promise<AuthResult> {
  const result = await api.post<AuthenticationResult | undefined>(
    '/Users/AuthenticateWithQuickConnect',
    { body: { Secret: secret }, signal: options.signal },
  );
  return toAuthResult(result);
}

/** Network errors, timeouts, 5xx and 429: worth polling again. */
function isTransient(error: unknown): error is NetworkError | HttpError {
  if (error instanceof NetworkError) return true; // includes TimeoutError
  return error instanceof HttpError && (error.status >= 500 || error.status === 429);
}

/**
 * Polls `checkQuickConnect` with growing delays until approval, then signs in.
 *
 * Transient failures (network errors, timeouts, 5xx, 429) back off harder
 * (doubling, capped at `maxIntervalMs`) and polling continues; only 4xx
 * answers (404/401 → {@link QuickConnectExpiredError}), the end of the code
 * lifetime (`timeoutMs`) and `signal` stop it. If the lifetime ends while the
 * server is unreachable, the last transient error is thrown instead of
 * {@link QuickConnectExpiredError}. Error messages never contain the secret.
 */
export async function waitForQuickConnect(
  api: ApiClient,
  secret: string,
  options: QuickConnectPollOptions = {},
): Promise<AuthResult> {
  const signal = options.signal;
  const now = options.now ?? (() => Date.now());
  const wait = options.sleep ?? sleep;
  const maxInterval = options.maxIntervalMs ?? 8000;
  const factor = options.backoffFactor ?? 1.25;
  const deadline = now() + (options.timeoutMs ?? 10 * 60 * 1000);
  let interval = options.initialIntervalMs ?? 2000;
  let lastTransientError: NetworkError | HttpError | undefined;

  for (;;) {
    throwIfAborted(signal);
    let approved = false;
    try {
      approved = await checkQuickConnect(api, secret, { signal });
      lastTransientError = undefined;
    } catch (error) {
      if (isAbortError(error) || !isTransient(error)) throw error;
      lastTransientError = error;
      interval = Math.min(interval * 2, maxInterval);
    }
    if (approved) return authenticateWithQuickConnect(api, secret, { signal });
    if (now() + interval > deadline) {
      if (lastTransientError !== undefined) throw lastTransientError;
      throw new QuickConnectExpiredError();
    }
    await wait(interval, signal);
    interval = Math.min(interval * factor, maxInterval);
  }
}
