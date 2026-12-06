import type { UserItemDataDto } from '../api/dto';
import type { UserSession } from '../session';
import { toUserData } from './mapping';
import type { UserData } from './types';

const EMPTY: UserData = { isFavorite: false, played: false, playCount: 0, positionSeconds: 0 };

/** Marks or unmarks an item as favourite; returns the updated user data. */
export async function setFavorite(
  session: UserSession,
  itemId: string,
  isFavorite: boolean,
  options: { signal?: AbortSignal } = {},
): Promise<UserData> {
  const path = `/UserFavoriteItems/${encodeURIComponent(itemId)}`;
  const request = { query: { userId: session.userId }, signal: options.signal };
  const dto = isFavorite
    ? await session.api.post<UserItemDataDto | undefined>(path, request)
    : await session.api.delete<UserItemDataDto | undefined>(path, request);
  return toUserData(dto) ?? { ...EMPTY, isFavorite };
}

/** Marks an item (or a whole series/season) as watched or unwatched. */
export async function setPlayed(
  session: UserSession,
  itemId: string,
  played: boolean,
  options: { signal?: AbortSignal } = {},
): Promise<UserData> {
  const path = `/UserPlayedItems/${encodeURIComponent(itemId)}`;
  const request = { query: { userId: session.userId }, signal: options.signal };
  const dto = played
    ? await session.api.post<UserItemDataDto | undefined>(path, request)
    : await session.api.delete<UserItemDataDto | undefined>(path, request);
  return toUserData(dto) ?? { ...EMPTY, played };
}

/**
 * The user's current data for an item (`GET /UserItems/{id}/UserData`, Jellyfin
 * 10.9+): a cheap way to learn the server state, e.g. after a failed toggle.
 */
export async function getUserData(
  session: UserSession,
  itemId: string,
  options: { signal?: AbortSignal } = {},
): Promise<UserData> {
  const dto = await session.api.get<UserItemDataDto | undefined>(
    `/UserItems/${encodeURIComponent(itemId)}/UserData`,
    { query: { userId: session.userId }, signal: options.signal },
  );
  return toUserData(dto) ?? EMPTY;
}
