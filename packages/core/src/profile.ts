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
  /**
   * Local look of the profile in Cleanfin (never sent to the server). Absent:
   * the server's user name and image (else a gradient derived from the name).
   */
  readonly appearance?: ProfileAppearance;
}

/**
 * Colours a profile can be given, as stable ids (stored). The app maps each id
 * to its gradient; the ids live here so stored values can be validated.
 */
export const PROFILE_COLORS = [
  'rose',
  'clay',
  'amber',
  'olive',
  'moss',
  'teal',
  'ocean',
  'indigo',
  'violet',
  'plum',
] as const;

export type ProfileColor = (typeof PROFILE_COLORS)[number];

/** Longest custom display name, in characters (code points). */
export const MAX_PROFILE_NAME_LENGTH = 24;

/** Local customisation of a profile; every field is optional. */
export interface ProfileAppearance {
  /** Custom name shown instead of the server's user name (trimmed, 1–24 characters). */
  readonly displayName?: string;
  /** Avatar colour from {@link PROFILE_COLORS}. */
  readonly color?: ProfileColor;
  /**
   * `image`: always the server's user image (if it has one); `color`: never
   * the image, the colour (or the default gradient). Absent: the image if
   * there is one unless a colour was chosen.
   */
  readonly avatar?: 'image' | 'color';
}

/** Whether `value` is one of {@link PROFILE_COLORS}. */
export function isProfileColor(value: unknown): value is ProfileColor {
  return typeof value === 'string' && (PROFILE_COLORS as readonly string[]).includes(value);
}

/**
 * A custom display name as stored: trimmed and cut to
 * {@link MAX_PROFILE_NAME_LENGTH} characters; `undefined` when nothing is left.
 */
export function normalizeProfileName(name: string): string | undefined {
  const trimmed = Array.from(name.trim()).slice(0, MAX_PROFILE_NAME_LENGTH).join('').trim();
  return trimmed === '' ? undefined : trimmed;
}

/** The name shown for a profile: its custom name, else the server's user name. */
export function profileDisplayName(profile: Pick<Profile, 'user' | 'appearance'>): string {
  const custom = profile.appearance?.displayName;
  const name = custom === undefined ? undefined : normalizeProfileName(custom);
  return name ?? profile.user.name;
}

/** Builds the local profile id from server and user id. */
export function profileId(serverId: string, userId: string): string {
  return `${serverId}:${userId}`;
}
