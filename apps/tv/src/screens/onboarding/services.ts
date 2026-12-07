import {
  connectToServer,
  createApiClient,
  fetchServerInfo,
  InsecureServerError,
  isAbortError,
  NotJellyfinServerError,
  ServerTooOldError,
  type ApiClient,
  type ClientInfo,
  type DeviceInfo,
  type ServerInfo,
} from '@cleanfin/core';
import { CLIENT_INFO } from '../../bootstrap';
import { usePlatformServices } from '../../platform/context';

/** Core calls of the onboarding screens with the device/client of this app filled in. */
export interface AuthServices {
  readonly device: DeviceInfo;
  readonly client: ClientInfo;
  /** Unauthenticated client for one server (sign-in, Quick Connect, public users). */
  apiFor(server: Pick<ServerInfo, 'address'>): ApiClient;
  connect(
    input: string,
    options?: { allowInsecure?: boolean; signal?: AbortSignal },
  ): Promise<ServerInfo>;
  /** Whether the server answers right now (`/System/Info/Public`, 4 s). */
  isReachable(server: Pick<ServerInfo, 'address'>, signal?: AbortSignal): Promise<boolean>;
}

export function useAuthServices(): AuthServices {
  const { device } = usePlatformServices();
  const client = CLIENT_INFO;
  return {
    device,
    client,
    apiFor: (server) => createApiClient({ address: server.address, device, client }),
    connect: (input, options = {}) =>
      connectToServer(input, {
        device,
        client,
        signal: options.signal,
        allowInsecure: options.allowInsecure,
      }),
    isReachable: (server, signal) =>
      fetchServerInfo(server.address, { device, client, signal, timeoutMs: 4000 }).then(
        () => true,
        () => false,
      ),
  };
}

/** What went wrong while connecting, as the server screen shows it. */
export type ConnectProblem =
  | { readonly kind: 'aborted' }
  | { readonly kind: 'insecure'; readonly server: ServerInfo }
  | { readonly kind: 'tooOld'; readonly version: string; readonly minimum: string }
  | { readonly kind: 'notJellyfin' }
  | { readonly kind: 'unreachable' };

/** Maps an error of `connectToServer` to a {@link ConnectProblem}. */
export function classifyConnectError(error: unknown): ConnectProblem {
  if (isAbortError(error)) return { kind: 'aborted' };
  if (error instanceof InsecureServerError) return { kind: 'insecure', server: error.server };
  if (error instanceof ServerTooOldError) {
    return { kind: 'tooOld', version: error.version, minimum: shortVersion(error.minimumVersion) };
  }
  if (error instanceof NotJellyfinServerError) return { kind: 'notJellyfin' };
  return { kind: 'unreachable' };
}

/** `10.11.0` → `10.11` (the way people talk about Jellyfin versions). */
export function shortVersion(version: string): string {
  return version.replace(/^(\d+\.\d+)\.0$/, '$1');
}

/** Host (and port/path) of a server address for display: `https://a.b/jf` → `a.b/jf`. */
export function displayAddress(address: string): string {
  return address.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
}
