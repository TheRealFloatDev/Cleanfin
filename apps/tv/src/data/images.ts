import {
  buildImageUrl,
  getBlurHash,
  getItemBlurHash,
  getItemImageUrl,
  getPersonImageUrl,
  type ImageHost,
  type MediaItem,
  type Person,
  resolveItemImage,
} from '@cleanfin/core';
import { focus, stage, tile } from '@cleanfin/ui';

/**
 * Image sizes requested from the Jellyfin image API. Tiles are requested at
 * their *focused* size (tile × focus scale), so the 6 % zoom never upscales,
 * and never larger. Backdrops are full stage width at a moderate quality.
 */
export const IMAGE_SIZE = {
  poster: {
    width: Math.round(tile.posterWidth * focus.scale),
    height: Math.round(tile.posterHeight * focus.scale),
  },
  landscape: {
    width: Math.round(tile.landscapeWidth * focus.scale),
    height: Math.round(tile.landscapeHeight * focus.scale),
  },
  backdrop: { width: stage.width },
  /** Hero / detail title logo box (`.cf-hero-info__logo` max size). */
  logo: { width: 620, height: 180 },
  /** Round cast portrait. */
  person: { width: 200, height: 200 },
} as const;

export const IMAGE_QUALITY = {
  tile: 85,
  /** Big, mostly dimmed by gradients: moderate quality keeps them small. */
  backdrop: 70,
  logo: 90,
  person: 80,
} as const;

export interface TileImage {
  readonly src: string | undefined;
  readonly blurhash: string | undefined;
  /** The picture is a `Thumb` (artwork that usually carries the title already – no logo on top). */
  readonly isThumb?: boolean;
}

/** 2:3 poster (`Primary`, falling back to season/series posters). */
export function posterImage(host: ImageHost, item: MediaItem): TileImage {
  const options = {
    fillWidth: IMAGE_SIZE.poster.width,
    fillHeight: IMAGE_SIZE.poster.height,
    quality: IMAGE_QUALITY.tile,
  };
  // An episode's own Primary is a 16:9 still: a poster tile shows its show's poster.
  const seriesTag = item.kind === 'Episode' ? item.images.seriesPrimaryTag : undefined;
  if (seriesTag && item.seriesId) {
    const image = { itemId: item.seriesId, type: 'Primary', tag: seriesTag } as const;
    return { src: buildImageUrl(host, image, options), blurhash: getBlurHash(item, image) };
  }
  return {
    src: getItemImageUrl(host, item, 'Primary', options),
    blurhash: getItemBlurHash(item, 'Primary'),
  };
}

/**
 * 16:9 tile: the item's Thumb, else its backdrop. Episodes show their own
 * still (the show's art only as a fallback) unless `preferSeriesArt`.
 * `isThumb` tells whether the picture already carries the title (Thumb art
 * usually does), so a logo overlay would be doubled.
 */
export function landscapeImage(
  host: ImageHost,
  item: MediaItem,
  options: { preferSeriesArt?: boolean } = {},
): TileImage {
  const image = resolveItemImage(item, 'Thumb', {
    preferSeriesArt: options.preferSeriesArt ?? false,
  });
  if (!image) return { src: undefined, blurhash: undefined };
  return {
    src: buildImageUrl(host, image, {
      fillWidth: IMAGE_SIZE.landscape.width,
      fillHeight: IMAGE_SIZE.landscape.height,
      quality: IMAGE_QUALITY.tile,
    }),
    blurhash: getBlurHash(item, image),
    isThumb: image.type === 'Thumb',
  };
}

/** Full-screen backdrop (own, else the series'). Same URL on home and detail (cache hit). */
export function backdropUrl(host: ImageHost, item: MediaItem): string | undefined {
  return getItemImageUrl(host, item, 'Backdrop', {
    maxWidth: IMAGE_SIZE.backdrop.width,
    quality: IMAGE_QUALITY.backdrop,
  });
}

/** Title logo (own, else the series'). */
export function logoUrl(host: ImageHost, item: MediaItem): string | undefined {
  return getItemImageUrl(host, item, 'Logo', {
    maxWidth: IMAGE_SIZE.logo.width,
    maxHeight: IMAGE_SIZE.logo.height,
    quality: IMAGE_QUALITY.logo,
  });
}

/** Small logo drawn over a 16:9 tile (46 % × 24 % of the tile). */
export function tileLogoUrl(host: ImageHost, item: MediaItem): string | undefined {
  return getItemImageUrl(host, item, 'Logo', {
    maxWidth: Math.round(IMAGE_SIZE.landscape.width * 0.46),
    maxHeight: Math.round(IMAGE_SIZE.landscape.height * 0.24),
    quality: IMAGE_QUALITY.logo,
  });
}

/** Square crop of a cast photo. */
export function personImage(host: ImageHost, person: Person): TileImage {
  return {
    src: getPersonImageUrl(host, person, {
      fillWidth: IMAGE_SIZE.person.width,
      fillHeight: IMAGE_SIZE.person.height,
      quality: IMAGE_QUALITY.person,
    }),
    blurhash: person.blurHash,
  };
}
