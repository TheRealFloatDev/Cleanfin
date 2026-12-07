import type {
  BaseItemDto,
  BaseItemPerson,
  ChapterInfo,
  MediaSourceInfo,
  MediaStreamDto,
  UserItemDataDto,
} from '../api/dto';
import { optionalTicksToSeconds, ticksToSeconds } from '../util/ticks';
import type {
  Chapter,
  ItemImages,
  Library,
  MediaItem,
  MediaSource,
  MediaStream,
  MediaStreamType,
  Person,
  TrickplayResolution,
  UserData,
} from './types';

// Mappers from Jellyfin DTOs to core's domain types. Inputs are treated as
// untrusted: every field may be missing or null.

const opt = <T>(value: T | null | undefined): T | undefined => value ?? undefined;
const str = (value: string | null | undefined): string | undefined =>
  value === null || value === undefined || value === '' ? undefined : value;

export function toUserData(dto: UserItemDataDto | null | undefined): UserData | undefined {
  if (!dto) return undefined;
  return {
    isFavorite: dto.IsFavorite ?? false,
    played: dto.Played ?? false,
    playCount: dto.PlayCount ?? 0,
    positionSeconds: ticksToSeconds(dto.PlaybackPositionTicks ?? 0),
    playedPercentage: opt(dto.PlayedPercentage),
    unplayedItemCount: opt(dto.UnplayedItemCount),
    lastPlayedDate: str(dto.LastPlayedDate),
  };
}

export function toItemImages(dto: BaseItemDto): ItemImages {
  return {
    tags: { ...(dto.ImageTags ?? {}) },
    backdropTags: dto.BackdropImageTags ?? [],
    blurHashes: { ...(dto.ImageBlurHashes ?? {}) },
    primaryAspectRatio: opt(dto.PrimaryImageAspectRatio),
    parentBackdropItemId: str(dto.ParentBackdropItemId),
    parentBackdropTags: dto.ParentBackdropImageTags ?? [],
    parentThumbItemId: str(dto.ParentThumbItemId),
    parentThumbTag: str(dto.ParentThumbImageTag),
    parentLogoItemId: str(dto.ParentLogoItemId),
    parentLogoTag: str(dto.ParentLogoImageTag),
    parentPrimaryItemId: str(dto.ParentPrimaryImageItemId),
    parentPrimaryTag: str(dto.ParentPrimaryImageTag),
    seriesPrimaryTag: str(dto.SeriesPrimaryImageTag),
    seriesThumbTag: str(dto.SeriesThumbImageTag),
  };
}

function toStreamType(type: MediaStreamDto['Type']): MediaStreamType {
  switch (type) {
    case 'Video':
      return 'video';
    case 'Audio':
      return 'audio';
    case 'Subtitle':
      return 'subtitle';
    default:
      return 'other';
  }
}

export function toMediaStream(dto: MediaStreamDto): MediaStream {
  return {
    index: dto.Index ?? -1,
    type: toStreamType(dto.Type),
    codec: str(dto.Codec),
    language: str(dto.Language),
    title: str(dto.Title),
    displayTitle: str(dto.DisplayTitle),
    isDefault: dto.IsDefault ?? false,
    isForced: dto.IsForced ?? false,
    isExternal: dto.IsExternal ?? false,
    profile: str(dto.Profile),
    bitRate: opt(dto.BitRate),
    width: opt(dto.Width),
    height: opt(dto.Height),
    bitDepth: opt(dto.BitDepth),
    level: opt(dto.Level),
    frameRate: opt(dto.RealFrameRate ?? dto.AverageFrameRate),
    isInterlaced: opt(dto.IsInterlaced),
    aspectRatio: str(dto.AspectRatio),
    videoRange: opt(dto.VideoRange),
    videoRangeType: opt(dto.VideoRangeType),
    dolbyVisionProfile: opt(dto.DvProfile),
    channels: opt(dto.Channels),
    channelLayout: str(dto.ChannelLayout),
    sampleRate: opt(dto.SampleRate),
    spatialFormat: opt(dto.AudioSpatialFormat),
    isTextSubtitle: opt(dto.IsTextSubtitleStream),
    isHearingImpaired: opt(dto.IsHearingImpaired),
    deliveryMethod: opt(dto.DeliveryMethod),
  };
}

export function toMediaSource(dto: MediaSourceInfo): MediaSource {
  return {
    id: dto.Id ?? '',
    name: str(dto.Name),
    container: str(dto.Container),
    sizeBytes: opt(dto.Size),
    bitrate: opt(dto.Bitrate),
    durationSeconds: optionalTicksToSeconds(dto.RunTimeTicks),
    isRemote: dto.IsRemote ?? false,
    eTag: str(dto.ETag),
    supportsDirectPlay: dto.SupportsDirectPlay ?? false,
    supportsDirectStream: dto.SupportsDirectStream ?? false,
    supportsTranscoding: dto.SupportsTranscoding ?? false,
    defaultAudioStreamIndex: opt(dto.DefaultAudioStreamIndex),
    defaultSubtitleStreamIndex: opt(dto.DefaultSubtitleStreamIndex),
    streams: (dto.MediaStreams ?? []).map(toMediaStream),
  };
}

export function toChapter(dto: ChapterInfo, index: number): Chapter {
  return {
    index,
    name: str(dto.Name),
    startSeconds: ticksToSeconds(dto.StartPositionTicks ?? 0),
    imageTag: str(dto.ImageTag),
  };
}

export function toPerson(dto: BaseItemPerson, serverId: string): Person {
  const tag = str(dto.PrimaryImageTag);
  return {
    serverId,
    id: dto.Id ?? '',
    name: dto.Name ?? '',
    type: dto.Type,
    role: str(dto.Role),
    primaryImageTag: tag,
    blurHash: tag ? dto.ImageBlurHashes?.Primary?.[tag] : undefined,
  };
}

const positiveInt = (value: number | null | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;

/** Maps the `Trickplay` manifest (`{ [mediaSourceId]: { [width]: TrickplayInfoDto } }`). */
export function toTrickplay(
  dto: BaseItemDto['Trickplay'],
): Record<string, readonly TrickplayResolution[]> {
  const result: Record<string, TrickplayResolution[]> = {};
  for (const [sourceId, byWidth] of Object.entries(dto ?? {})) {
    const resolutions: TrickplayResolution[] = [];
    for (const [key, info] of Object.entries(byWidth)) {
      const width = positiveInt(info.Width) ?? positiveInt(Number(key));
      const height = positiveInt(info.Height);
      const tileWidth = positiveInt(info.TileWidth);
      const tileHeight = positiveInt(info.TileHeight);
      const thumbnailCount = positiveInt(info.ThumbnailCount);
      const interval = positiveInt(info.Interval);
      if (!width || !height || !tileWidth || !tileHeight || !thumbnailCount || !interval) continue;
      resolutions.push({
        width,
        height,
        tileWidth,
        tileHeight,
        thumbnailCount,
        intervalSeconds: interval / 1000,
        bandwidth: positiveInt(info.Bandwidth),
      });
    }
    if (resolutions.length > 0) result[sourceId] = resolutions.sort((a, b) => a.width - b.width);
  }
  return result;
}

/** Maps a `BaseItemDto` to a {@link MediaItem} of `serverId`. */
export function toMediaItem(dto: BaseItemDto, serverId: string): MediaItem {
  const providerIds: Record<string, string> = {};
  for (const [key, value] of Object.entries(dto.ProviderIds ?? {})) {
    if (value) providerIds[key] = value;
  }
  return {
    serverId,
    id: dto.Id ?? '',
    kind: dto.Type ?? 'Folder',
    name: dto.Name ?? '',
    originalTitle: str(dto.OriginalTitle),
    sortName: str(dto.SortName),
    overview: str(dto.Overview),
    taglines: dto.Taglines ?? [],
    genres: dto.Genres ?? [],
    studios: (dto.Studios ?? []).map((s) => s.Name ?? '').filter(Boolean),
    productionYear: opt(dto.ProductionYear),
    premiereDate: str(dto.PremiereDate),
    endDate: str(dto.EndDate),
    status: str(dto.Status),
    officialRating: str(dto.OfficialRating),
    communityRating: opt(dto.CommunityRating),
    criticRating: opt(dto.CriticRating),
    durationSeconds: optionalTicksToSeconds(dto.RunTimeTicks),
    isFolder: dto.IsFolder ?? false,
    mediaType: str(dto.MediaType),
    parentId: str(dto.ParentId),
    collectionType: opt(dto.CollectionType),
    seriesId: str(dto.SeriesId),
    seriesName: str(dto.SeriesName),
    seasonId: str(dto.SeasonId),
    seasonName: str(dto.SeasonName),
    indexNumber: opt(dto.IndexNumber),
    indexNumberEnd: opt(dto.IndexNumberEnd),
    parentIndexNumber: opt(dto.ParentIndexNumber),
    childCount: opt(dto.ChildCount),
    recursiveItemCount: opt(dto.RecursiveItemCount),
    localTrailerCount: opt(dto.LocalTrailerCount),
    dateCreated: str(dto.DateCreated),
    providerIds,
    userData: toUserData(dto.UserData),
    images: toItemImages(dto),
    people: (dto.People ?? []).map((p) => toPerson(p, serverId)),
    chapters: (dto.Chapters ?? []).map(toChapter),
    mediaSources: (dto.MediaSources ?? []).map(toMediaSource),
    trickplay: toTrickplay(dto.Trickplay),
  };
}

/** Maps a user view (`/UserViews`) to a {@link Library}. */
export function toLibrary(dto: BaseItemDto, serverId: string): Library {
  return {
    serverId,
    id: dto.Id ?? '',
    name: dto.Name ?? '',
    type: opt(dto.CollectionType),
    images: toItemImages(dto),
  };
}
