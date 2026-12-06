import type { ApiClient } from '../http/client';
import type { MediaItem, TrickplayResolution } from '../library/types';

/**
 * Everything needed to show trickplay thumbnails for one media source at one
 * resolution. Plain data: tile URLs are `urlPrefix + tileIndex + urlSuffix`
 * (see {@link trickplayTileUrl}).
 */
export interface TrickplayInfo extends TrickplayResolution {
  readonly itemId: string;
  readonly mediaSourceId: string;
  /** Thumbnails per sprite (`tileWidth * tileHeight`). */
  readonly thumbnailsPerTile: number;
  /** Number of sprite images. */
  readonly tileCount: number;
  /** `…/Videos/{itemId}/Trickplay/{width}/` */
  readonly urlPrefix: string;
  /** `.jpg?mediaSourceId=…&ApiKey=…` */
  readonly urlSuffix: string;
}

/** Where one thumbnail lies in its sprite image. */
export interface TrickplayFrame {
  /** URL of the sprite (tile) JPEG. */
  readonly url: string;
  readonly tileIndex: number;
  readonly thumbnailIndex: number;
  /** Offset of the thumbnail inside the sprite, in px. */
  readonly x: number;
  readonly y: number;
  /** Size of the thumbnail, in px. */
  readonly w: number;
  readonly h: number;
  /** Full sprite size in px (for CSS `background-size`; the last sprite may be shorter). */
  readonly spriteWidth: number;
  readonly spriteHeight: number;
}

/**
 * Picks the resolution for a target display width: the smallest one at least
 * `targetWidth` wide, else the widest available.
 */
export function selectTrickplayResolution(
  resolutions: readonly TrickplayResolution[],
  targetWidth: number,
): TrickplayResolution | undefined {
  const sorted = [...resolutions].sort((a, b) => a.width - b.width);
  return sorted.find((r) => r.width >= targetWidth) ?? sorted[sorted.length - 1];
}

/**
 * Trickplay data of an item's media source at the resolution closest to
 * `targetWidth` (default 320 px), or `undefined` if the server has none.
 * Needs the item details (`getItem`), which carry `trickplay`.
 * Sprites: `GET /Videos/{itemId}/Trickplay/{width}/{index}.jpg?mediaSourceId=…`
 * (requires auth, so the token is appended as `ApiKey`).
 */
export function getTrickplayInfo(
  api: Pick<ApiClient, 'url'>,
  item: Pick<MediaItem, 'id' | 'trickplay'>,
  mediaSourceId: string | undefined,
  targetWidth = 320,
): TrickplayInfo | undefined {
  const sourceId = mediaSourceId ?? item.id;
  const resolutions = item.trickplay[sourceId] ?? item.trickplay[sourceId.replace(/-/g, '')];
  if (!resolutions || resolutions.length === 0) return undefined;
  const resolution = selectTrickplayResolution(resolutions, targetWidth);
  if (!resolution) return undefined;
  const path = `/Videos/${encodeURIComponent(item.id)}/Trickplay/${resolution.width}/`;
  // Build the URL around a placeholder so the query (incl. the token) stays intact.
  const placeholder = '__INDEX__';
  const full = api.url(
    `${path}${placeholder}.jpg`,
    { mediaSourceId: sourceId },
    { withToken: true },
  );
  const at = full.indexOf(placeholder);
  const thumbnailsPerTile = resolution.tileWidth * resolution.tileHeight;
  return {
    ...resolution,
    itemId: item.id,
    mediaSourceId: sourceId,
    thumbnailsPerTile,
    tileCount: Math.ceil(resolution.thumbnailCount / thumbnailsPerTile),
    urlPrefix: full.slice(0, at),
    urlSuffix: full.slice(at + placeholder.length),
  };
}

/** URL of sprite `tileIndex`. */
export function trickplayTileUrl(info: TrickplayInfo, tileIndex: number): string {
  return `${info.urlPrefix}${tileIndex}${info.urlSuffix}`;
}

/** Thumbnail index for a position (clamped to the available thumbnails). */
export function trickplayThumbnailIndex(info: TrickplayInfo, positionSeconds: number): number {
  const position = Number.isFinite(positionSeconds) ? Math.max(0, positionSeconds) : 0;
  const index = Math.floor(position / info.intervalSeconds);
  return Math.min(index, info.thumbnailCount - 1);
}

/** The thumbnail to show for `positionSeconds`: sprite URL and crop rectangle. */
export function trickplayFrame(info: TrickplayInfo, positionSeconds: number): TrickplayFrame {
  const thumbnailIndex = trickplayThumbnailIndex(info, positionSeconds);
  const tileIndex = Math.floor(thumbnailIndex / info.thumbnailsPerTile);
  const local = thumbnailIndex % info.thumbnailsPerTile;
  const inTile = Math.min(
    info.thumbnailsPerTile,
    info.thumbnailCount - tileIndex * info.thumbnailsPerTile,
  );
  const rows = Math.ceil(inTile / info.tileWidth);
  return {
    url: trickplayTileUrl(info, tileIndex),
    tileIndex,
    thumbnailIndex,
    x: (local % info.tileWidth) * info.width,
    y: Math.floor(local / info.tileWidth) * info.height,
    w: info.width,
    h: info.height,
    spriteWidth: info.tileWidth * info.width,
    spriteHeight: rows * info.height,
  };
}

/**
 * Sprite URLs to preload around a position: the current sprite first, then
 * its neighbours alternating forward/backward up to `radius` sprites (default 1).
 */
export function trickplayPreloadUrls(
  info: TrickplayInfo,
  positionSeconds: number,
  radius = 1,
): string[] {
  const current = trickplayFrame(info, positionSeconds).tileIndex;
  const indexes = [current];
  for (let d = 1; d <= radius; d++) {
    if (current + d < info.tileCount) indexes.push(current + d);
    if (current - d >= 0) indexes.push(current - d);
  }
  return indexes.map((i) => trickplayTileUrl(info, i));
}
