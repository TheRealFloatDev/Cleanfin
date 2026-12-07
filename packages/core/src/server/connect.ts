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
import { getServerAddressCandidates, isLocalNetworkHost, normalizeServerAddress } from './address';
import { isSupportedServerVersion, MIN_SERVER_VERSION } from './version';

export interface ConnectOptions {
  readonly device: DeviceInfo;
  readonly client: ClientInfo;
  readonly fetch?: FetchFn | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Timeout per probed address in ms. Default 6000. */
  readonly timeoutMs?: number | undefined;
  /**
   * Accept a plain-http connection to a public host name that was entered
   * without `http://` (see {@link InsecureServerError}). Default `false`.
   */
  readonly allowInsecure?: boolean | undefined;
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
 * The server was found, but only over plain http on a public (non-LAN) host,
 * and the user did not type `http://`. Nothing is downgraded silently: ask the
 * user, then use {@link server} directly or call `connectToServer` again with
 * `allowInsecure: true`. {@link attempts} lists the failed https probes.
 */
export class InsecureServerError extends CleanfinError {
  readonly server: ServerInfo;
  readonly attempts: readonly ConnectAttempt[];

  constructor(server: ServerInfo, attempts: readonly ConnectAttempt[]) {
    super(`${server.address} is only reachable without encryption (http)`);
    this.name = 'InsecureServerError';
    this.server = server;
    this.attempts = attempts;
  }
}

const INFO_PATH = '/System/Info/Public';

/** Server base address from the final URL of a `/System/Info/Public` request, if it is one. */
function addressFromFinalUrl(finalUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(finalUrl);
  } catch {
    return null;
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (!path.toLowerCase().endsWith(INFO_PATH.toLowerCase())) return null;
  url.pathname = path.slice(0, path.length - INFO_PATH.length) || '/';
  url.search = '';
  url.hash = '';
  return normalizeServerAddress(url.toString());
}

/**
 * Queries `/System/Info/Public` of one exact address and validates it.
 * If the server redirected (e.g. http → https, or to a base path), the
 * returned `address` is the final one.
 *
 * @throws NotJellyfinServerError, ServerTooOldError, NetworkError, HttpError, AbortedError
 */
export async function fetchServerInfo(
  address: string,
  options: ConnectOptions,
): Promise<ServerInfo> {
  const baseFetch: FetchFn = options.fetch ?? ((input, init) => fetch(input, init));
  let finalUrl = '';
  const recordingFetch: FetchFn = async (input, init) => {
    const response = await baseFetch(input, init);
    finalUrl = response.url;
    return response;
  };
  const api = createApiClient({
    address,
    device: options.device,
    client: options.client,
    fetch: recordingFetch,
    timeoutMs: options.timeoutMs ?? 6000,
  });
  let info: PublicSystemInfo | string | undefined;
  try {
    info = await api.get<PublicSystemInfo | string | undefined>(INFO_PATH, {
      signal: options.signal,
    });
  } catch (error) {
    // A web server that is not Jellyfin typically answers 404 here.
    if (error instanceof HttpError && error.status === 404) {
      throw new NotJellyfinServerError(api.address);
    }
    throw error;
  }
  const canonical = (finalUrl ? addressFromFinalUrl(finalUrl) : null) ?? api.address;
  if (!info || typeof info !== 'object' || !info.Id || !info.Version) {
    throw new NotJellyfinServerError(canonical);
  }
  if (!isSupportedServerVersion(info.Version)) {
    throw new ServerTooOldError(info.Version, MIN_SERVER_VERSION, canonical);
  }
  return {
    id: info.Id,
    name: info.ServerName ?? canonical,
    address: canonical,
    version: info.Version,
  };
}

/** Plain http to a public host, without the user having typed `http://`. */
function isUnconsentedHttp(server: ServerInfo, input: string): boolean {
  let url: URL;
  try {
    url = new URL(server.address);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' || isLocalNetworkHost(url.hostname)) return false;
  return !/^http:\/\//i.test(input.trim());
}

/**
 * Resolves user input to a reachable, supported Jellyfin server.
 *
 * All candidate addresses (see `getServerAddressCandidates`) are probed in
 * parallel; the most preferred candidate that answers wins, so a fast
 * fallback never beats a slower but preferred address. The address after
 * redirects becomes `ServerInfo.address`.
 *
 * Plain http is accepted without asking for LAN hosts (see
 * `isLocalNetworkHost`) and when the user typed `http://`. For a public host
 * reachable only over http, an https candidate is still preferred if any
 * answers; otherwise {@link InsecureServerError} is thrown unless
 * `allowInsecure` is set.
 *
 * @throws InsecureServerError if only plain http to a public host worked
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
    let insecure: ServerInfo | undefined;
    // Await in preference order: the first acceptable success in this order wins.
    for (const probe of probes) {
      const result = await probe;
      if (options.signal?.aborted) throw new AbortedError();
      if (result.ok) {
        if (options.allowInsecure === true || !isUnconsentedHttp(result.server, input)) {
          return result.server;
        }
        insecure ??= result.server;
        continue;
      }
      attempts.push({ address: result.address, error: result.error });
    }
    if (insecure) throw new InsecureServerError(insecure, attempts);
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
