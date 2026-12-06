import type { AuthenticationResult, UserDto } from '../api/dto';
import type { ApiClient } from '../http/client';
import { CleanfinError } from '../http/errors';
import { profileId, type Profile, type ProfileUser } from '../profile';
import type { ServerInfo } from '../server';

/** Successful sign-in. */
export interface AuthResult {
  readonly accessToken: string;
  readonly serverId: string;
  readonly user: ProfileUser;
}

/** A user listed on the sign-in screen (`/Users/Public`). */
export interface PublicUser extends ProfileUser {
  readonly serverId: string;
  /** Whether the user needs a password (otherwise sign in with an empty one). */
  readonly hasPassword: boolean;
}

/** The server accepted the request but returned no usable session. */
export class AuthenticationError extends CleanfinError {
  constructor(message = 'Authentication failed') {
    super(message);
    this.name = 'AuthenticationError';
  }
}

/** Maps a `UserDto` to {@link ProfileUser}. */
export function toProfileUser(dto: UserDto): ProfileUser {
  return {
    id: dto.Id ?? '',
    name: dto.Name ?? '',
    ...(dto.PrimaryImageTag ? { primaryImageTag: dto.PrimaryImageTag } : {}),
  };
}

/** @internal Validates and maps an `AuthenticationResult`. */
export function toAuthResult(
  dto: AuthenticationResult | undefined,
  fallbackServerId?: string,
): AuthResult {
  const user = dto?.User;
  if (!dto?.AccessToken || !user?.Id) throw new AuthenticationError();
  const serverId = dto.ServerId ?? user.ServerId ?? fallbackServerId;
  if (!serverId) throw new AuthenticationError('Authentication result has no server id');
  return { accessToken: dto.AccessToken, serverId, user: toProfileUser(user) };
}

/**
 * Users the server shows publicly (for a "Who's watching?" style picker).
 * Empty if the admin hid all users.
 */
export async function getPublicUsers(
  api: ApiClient,
  options: { signal?: AbortSignal } = {},
): Promise<PublicUser[]> {
  const users = (await api.get<UserDto[] | undefined>('/Users/Public', options)) ?? [];
  return users
    .filter((u) => u.Id)
    .map((u) => ({
      ...toProfileUser(u),
      serverId: u.ServerId ?? '',
      hasPassword: u.HasPassword ?? true,
    }));
}

/**
 * Signs in with user name and password (`/Users/AuthenticateByName`).
 *
 * @throws UnauthorizedError for wrong credentials
 */
export async function authenticateByName(
  api: ApiClient,
  username: string,
  password: string,
  options: { signal?: AbortSignal } = {},
): Promise<AuthResult> {
  const result = await api.post<AuthenticationResult | undefined>('/Users/AuthenticateByName', {
    body: { Username: username, Pw: password },
    signal: options.signal,
  });
  return toAuthResult(result);
}

/** The user the client's token belongs to (`/Users/Me`); validates a stored token. */
export async function getCurrentUser(
  api: ApiClient,
  options: { signal?: AbortSignal } = {},
): Promise<ProfileUser> {
  const user = await api.get<UserDto | undefined>('/Users/Me', options);
  if (!user?.Id) throw new AuthenticationError('No current user');
  return toProfileUser(user);
}

/**
 * Ends the server session of the client's token (`/Sessions/Logout`); the
 * token is revoked. Remove the profile locally as well.
 */
export async function logout(
  api: ApiClient,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  await api.post<undefined>('/Sessions/Logout', options);
}

/** Builds the profile to store after a successful sign-in. */
export function createProfile(server: ServerInfo, auth: AuthResult, now = Date.now()): Profile {
  return {
    id: profileId(server.id, auth.user.id),
    server,
    user: auth.user,
    accessToken: auth.accessToken,
    lastUsedAt: now,
  };
}
