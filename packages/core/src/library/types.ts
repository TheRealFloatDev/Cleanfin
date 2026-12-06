import type {
  BaseItemKind,
  CollectionType,
  ImageType as DtoImageType,
  ItemSortBy,
  PersonKind,
  SubtitleDeliveryMethod,
  VideoRangeType as DtoVideoRangeType,
} from '../api/dto';

/** Jellyfin item type (`Movie`, `Series`, `Season`, `Episode`, `BoxSet`, …). */
export type ItemKind = BaseItemKind;
/** Library type of a view (`movies`, `tvshows`, `boxsets`, …). */
export type LibraryType = CollectionType;
/** Jellyfin image type (`Primary`, `Backdrop`, `Logo`, `Thumb`, …). */
export type ImageType = DtoImageType;
/** Sort keys for item lists. */
export type ItemSortField = ItemSortBy;
export type PersonType = PersonKind;
export type VideoRangeType = DtoVideoRangeType;
export type SubtitleDelivery = SubtitleDeliveryMethod;

/** Per-user state of an item. */
export interface UserData {
  readonly isFavorite: boolean;
  readonly played: boolean;
  readonly playCount: number;
  /** Resume position in seconds (0 if none). */
  readonly positionSeconds: number;
  /** 0–100, if the item is partially watched. */
  readonly playedPercentage?: number;
  /** For series/seasons: number of unwatched episodes. */
  readonly unplayedItemCount?: number;
  /** ISO date of the last playback. */
  readonly lastPlayedDate?: string;
}

/**
 * Image metadata of an item, including the parent/series images Jellyfin
 * inlines so fallbacks need no extra request. Used by the image URL builders.
 */
export interface ItemImages {
  /** Tags of the item's own images by type (excluding backdrops). */
  readonly tags: Partial<Record<ImageType, string>>;
  readonly backdropTags: readonly string[];
  /** BlurHash strings: `blurHashes[type][tag]` (includes parent images). */
  readonly blurHashes: Partial<Record<ImageType, Readonly<Record<string, string>>>>;
  readonly primaryAspectRatio?: number;
  readonly parentBackdropItemId?: string;
  readonly parentBackdropTags: readonly string[];
  readonly parentThumbItemId?: string;
  readonly parentThumbTag?: string;
  readonly parentLogoItemId?: string;
  readonly parentLogoTag?: string;
  readonly parentPrimaryItemId?: string;
  readonly parentPrimaryTag?: string;
  readonly seriesPrimaryTag?: string;
  readonly seriesThumbTag?: string;
}

export interface Person {
  readonly serverId: string;
  readonly id: string;
  readonly name: string;
  readonly type: PersonType;
  /** Character name for actors. */
  readonly role?: string;
  readonly primaryImageTag?: string;
  readonly blurHash?: string;
}

export interface Chapter {
  readonly index: number;
  readonly name?: string;
  readonly startSeconds: number;
  readonly imageTag?: string;
}

/**
 * One trickplay resolution of a media source (Jellyfin 10.9+): thumbnails of
 * `width`×`height` px, packed `tileWidth`×`tileHeight` per JPEG sprite.
 */
export interface TrickplayResolution {
  readonly width: number;
  readonly height: number;
  /** Thumbnails per sprite row. */
  readonly tileWidth: number;
  /** Thumbnail rows per sprite. */
  readonly tileHeight: number;
  /** Total number of thumbnails. */
  readonly thumbnailCount: number;
  /** Time between two thumbnails, in seconds. */
  readonly intervalSeconds: number;
  /** Peak bandwidth in bit/s, if known. */
  readonly bandwidth?: number;
}

export type MediaStreamType = 'video' | 'audio' | 'subtitle' | 'other';

/** One stream of a media source. Fields apply depending on `type`. */
export interface MediaStream {
  /** Index as Jellyfin uses it for `AudioStreamIndex` / `SubtitleStreamIndex`. */
  readonly index: number;
  readonly type: MediaStreamType;
  readonly codec?: string;
  readonly language?: string;
  readonly title?: string;
  /** Server-built label, e.g. `English - Dolby Digital+ - 5.1 - Default`. */
  readonly displayTitle?: string;
  readonly isDefault: boolean;
  readonly isForced: boolean;
  readonly isExternal: boolean;
  readonly profile?: string;
  readonly bitRate?: number;
  // Video
  readonly width?: number;
  readonly height?: number;
  readonly bitDepth?: number;
  readonly level?: number;
  readonly frameRate?: number;
  readonly isInterlaced?: boolean;
  readonly aspectRatio?: string;
  readonly videoRange?: 'SDR' | 'HDR' | 'Unknown';
  readonly videoRangeType?: VideoRangeType;
  readonly dolbyVisionProfile?: number;
  // Audio
  readonly channels?: number;
  readonly channelLayout?: string;
  readonly sampleRate?: number;
  readonly spatialFormat?: 'None' | 'DolbyAtmos' | 'DTSX';
  // Subtitle
  readonly isTextSubtitle?: boolean;
  readonly isHearingImpaired?: boolean;
  /** How the server will deliver this subtitle (only set in playback responses). */
  readonly deliveryMethod?: SubtitleDelivery;
}

export interface MediaSource {
  readonly id: string;
  readonly name?: string;
  /** Jellyfin container string, e.g. `mkv` or `mov,mp4,m4a,3gp,3g2,mj2`. */
  readonly container?: string;
  readonly sizeBytes?: number;
  /** Total bitrate in bit/s. */
  readonly bitrate?: number;
  readonly durationSeconds?: number;
  readonly isRemote: boolean;
  readonly eTag?: string;
  readonly supportsDirectPlay: boolean;
  readonly supportsDirectStream: boolean;
  readonly supportsTranscoding: boolean;
  readonly defaultAudioStreamIndex?: number;
  readonly defaultSubtitleStreamIndex?: number;
  readonly streams: readonly MediaStream[];
}

/** A library item (movie, series, season, episode, collection, …). */
export interface MediaItem {
  readonly serverId: string;
  readonly id: string;
  readonly kind: ItemKind;
  readonly name: string;
  readonly originalTitle?: string;
  readonly sortName?: string;
  readonly overview?: string;
  readonly taglines: readonly string[];
  readonly genres: readonly string[];
  readonly studios: readonly string[];
  readonly productionYear?: number;
  /** ISO date. */
  readonly premiereDate?: string;
  /** ISO date (series end). */
  readonly endDate?: string;
  /** Series status, e.g. `Continuing` / `Ended`. */
  readonly status?: string;
  readonly officialRating?: string;
  readonly communityRating?: number;
  readonly criticRating?: number;
  readonly durationSeconds?: number;
  readonly isFolder: boolean;
  readonly mediaType?: string;
  readonly parentId?: string;
  readonly collectionType?: LibraryType;
  // Episode / season context
  readonly seriesId?: string;
  readonly seriesName?: string;
  readonly seasonId?: string;
  readonly seasonName?: string;
  /** Episode number (or season number for seasons). */
  readonly indexNumber?: number;
  readonly indexNumberEnd?: number;
  /** Season number of an episode. */
  readonly parentIndexNumber?: number;
  /** Number of direct children (e.g. seasons of a series). */
  readonly childCount?: number;
  /** Number of playable descendants (e.g. episodes). */
  readonly recursiveItemCount?: number;
  readonly localTrailerCount?: number;
  readonly dateCreated?: string;
  readonly providerIds: Readonly<Record<string, string>>;
  readonly userData?: UserData;
  readonly images: ItemImages;
  /** Only filled where requested (details). */
  readonly people: readonly Person[];
  readonly chapters: readonly Chapter[];
  readonly mediaSources: readonly MediaSource[];
  /**
   * Trickplay resolutions per media source id, sorted by width (only in
   * details, i.e. `getItem`). Empty if the server has none.
   */
  readonly trickplay: Readonly<Record<string, readonly TrickplayResolution[]>>;
}

/** A top-level library / user view. */
export interface Library {
  readonly serverId: string;
  readonly id: string;
  readonly name: string;
  readonly type?: LibraryType;
  readonly images: ItemImages;
}

/** One page of a paginated list. */
export interface Page<T> {
  readonly items: readonly T[];
  readonly startIndex: number;
  readonly totalCount: number;
}
