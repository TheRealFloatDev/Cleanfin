import type { PublicSystemInfo } from '../api/dto';
import type { ClientInfo, DeviceInfo } from '../device';
import { createApiClient, type FetchFn } from '../http/client';
import {
  AbortedError,
  CleanfinError,
  HttpError,
  NetworkError,
  NotJellyfinServerError,
  ServerTooOldError,
} from '../http/errors';
import type { ServerInfo } from '../server';
import { linkSignals } from '../util/abort';
import { getServerAddressCandidates } from './address';
import { isSupportedServerVersion, MIN_SERVER_VERSION } from './version';

export interface ConnectOptions {
  readonly device: DeviceInfo;
  readonly client: ClientInfo;
  readonly fetch?: FetchFn | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Timeout per probed address in ms. Default 6000. */
  readonly timeoutMs?: number | undefined;
}

/** One failed probe while connecting. */
export interface ConnectAttempt {
  readonly address: string;
  readonly error: Error;
}

/** No candidate address yielded a usable Jellyfin server. */
export class ServerConnectionError extends NetworkError {
  readonly attempts: readonly ConnectAttempt[];

  constructor(input: string, attempts: readonly ConnectAttempt[]) {
    super(`Could not reach a Jellyfin server at "${input}"`);
    this.name = 'ServerConnectionError';
    this.attempts = attempts;
  }
}

/**
 * Queries `/System/Info/Public` of one exact address and validates it.
 *
 * @throws NotJellyfinServerError, ServerTooOldError, NetworkError, HttpError, AbortedError
 */
export async function fetchServerInfo(
  address: string,
  options: ConnectOptions,
): Promise<ServerInfo> {
  const api = createApiClient({
    address,
    device: options.device,
    client: options.client,
    fetch: options.fetch,
    timeoutMs: options.timeoutMs ?? 6000,
  });
  let info: PublicSystemInfo | string | undefined;
  try {
    info = await api.get<PublicSystemInfo | string | undefined>('/System/Info/Public', {
      signal: options.signal,
    });
  } catch (error) {
    // A web server that is not Jellyfin typically answers 404 here.
    if (error instanceof HttpError && error.status === 404) {
      throw new NotJellyfinServerError(api.address);
    }
    throw error;
  }
  if (!info || typeof info !== 'object' || !info.Id || !info.Version) {
    throw new NotJellyfinServerError(api.address);
  }
  if (!isSupportedServerVersion(info.Version)) {
    throw new ServerTooOldError(info.Version, MIN_SERVER_VERSION, api.address);
  }
  return {
    id: info.Id,
    name: info.ServerName ?? api.address,
    address: api.address,
    version: info.Version,
  };
}

/**
 * Resolves user input to a reachable, supported Jellyfin server.
 *
 * All candidate addresses (see `getServerAddressCandidates`) are probed in
 * parallel; the most preferred candidate that answers wins, so a fast
 * fallback never beats a slower but preferred address.
 *
 * @throws ServerTooOldError if the server was found but is older than 10.11
 * @throws NotJellyfinServerError if something answered, but not Jellyfin
 * @throws ServerConnectionError if nothing answered (see `attempts`)
 * @throws AbortedError when `signal` aborts
 */
export async function connectToServer(input: string, options: ConnectOptions): Promise<ServerInfo> {
  const candidates = getServerAddressCandidates(input);
  if (candidates.length === 0) throw new ServerConnectionError(input, []);
  if (options.signal?.aborted) throw new AbortedError();

  const { controller, dispose } = linkSignals([options.signal]);
  const probes = candidates.map((address) =>
    fetchServerInfo(address, { ...options, signal: controller.signal }).then(
      (server) => ({ ok: true as const, server }),
      (error: unknown) => ({ ok: false as const, error: toError(error), address }),
    ),
  );

  try {
    const attempts: ConnectAttempt[] = [];
    // Await in preference order: the first success in this order wins.
    for (const probe of probes) {
      const result = await probe;
      if (result.ok) return result.server;
      if (options.signal?.aborted) throw new AbortedError();
      attempts.push({ address: result.address, error: result.error });
    }
    const tooOld = attempts.find((a) => a.error instanceof ServerTooOldError);
    if (tooOld) throw tooOld.error;
    const notJellyfin = attempts.find((a) => a.error instanceof NotJellyfinServerError);
    if (notJellyfin) throw notJellyfin.error;
    throw new ServerConnectionError(input, attempts);
  } finally {
    // Cancel the slower probes still in flight.
    controller.abort();
    dispose();
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new CleanfinError(String(error));
}
