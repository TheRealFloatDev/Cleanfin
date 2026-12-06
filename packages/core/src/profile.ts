import type { ServerInfo } from './server';

/** The Jellyfin user a profile signs in as. */
export interface ProfileUser {
  /** Jellyfin user id. */
  readonly id: string;
  /** Display name. */
  readonly name: string;
  /** `PrimaryImageTag` of the user avatar, if the user has one. */
  readonly primaryImageTag?: string;
}

/**
 * A profile is one signed-in user on one server ("Who's watching?" entry).
 * The same user on two servers yields two profiles.
 */
export interface Profile {
  /** Stable local id, see {@link profileId}. */
  readonly id: string;
  readonly server: ServerInfo;
  readonly user: ProfileUser;
  /** Jellyfin access token for this user/device pair. Treat as secret. */
  readonly accessToken: string;
  /** Epoch milliseconds of the last time this profile was selected. */
  readonly lastUsedAt: number;
}

/** Builds the local profile id from server and user id. */
export function profileId(serverId: string, userId: string): string {
  return `${serverId}:${userId}`;
}
