/**
 * Short aliases for the generated Jellyfin DTO types (internal to core).
 *
 * Responses are treated as untrusted: mappers read them defensively, because
 * the generated "required" markers do not hold for every server/endpoint.
 */
import type { components } from './generated/jellyfin-openapi';

type Schemas = components['schemas'];

export type BaseItemDto = Schemas['BaseItemDto'];
export type BaseItemDtoQueryResult = Schemas['BaseItemDtoQueryResult'];
export type BaseItemKind = Schemas['BaseItemKind'];
export type BaseItemPerson = Schemas['BaseItemPerson'];
export type ChapterInfo = Schemas['ChapterInfo'];
export type CollectionType = Schemas['CollectionType'];
export type ImageType = Schemas['ImageType'];
export type ItemFields = Schemas['ItemFields'];
export type ItemSortBy = Schemas['ItemSortBy'];
export type MediaSourceInfo = Schemas['MediaSourceInfo'];
export type MediaStreamDto = Schemas['MediaStream'];
export type PersonKind = Schemas['PersonKind'];
export type UserItemDataDto = Schemas['UserItemDataDto'];
export type UserDto = Schemas['UserDto'];
export type AuthenticationResult = Schemas['AuthenticationResult'];
export type PublicSystemInfo = Schemas['PublicSystemInfo'];
export type QuickConnectResult = Schemas['QuickConnectResult'];
export type DeviceProfile = Schemas['DeviceProfile'];
export type DirectPlayProfile = Schemas['DirectPlayProfile'];
export type TranscodingProfile = Schemas['TranscodingProfile'];
export type CodecProfile = Schemas['CodecProfile'];
export type ProfileCondition = Schemas['ProfileCondition'];
export type SubtitleProfile = Schemas['SubtitleProfile'];
export type PlaybackInfoDto = Schemas['PlaybackInfoDto'];
export type PlaybackInfoResponse = Schemas['PlaybackInfoResponse'];
export type PlaybackStartInfo = Schemas['PlaybackStartInfo'];
export type PlaybackProgressInfo = Schemas['PlaybackProgressInfo'];
export type PlaybackStopInfo = Schemas['PlaybackStopInfo'];
export type TranscodeReason = Schemas['TranscodeReason'];
export type VideoRangeType = Schemas['VideoRangeType'];
export type SubtitleDeliveryMethod = Schemas['SubtitleDeliveryMethod'];
export type PlayMethod = Schemas['PlayMethod'];
export type SortOrder = Schemas['SortOrder'];
export type NameGuidPair = Schemas['NameGuidPair'];

/** Deeply optional view of a DTO, used when reading untrusted responses. */
export type Loose<T> = { [K in keyof T]?: T[K] | null };
