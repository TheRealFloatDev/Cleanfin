import { joinUrl } from '../http/query';
import type { Chapter, ImageType, ItemImages, ItemKind, Person } from '../library/types';

/** Anything with a server address (an `ApiClient` or `ServerInfo`). */
export interface ImageHost {
  readonly address: string;
}

/** A concrete image on the server. */
export interface ImageRef {
  readonly itemId: string;
  readonly type: ImageType;
  readonly tag: string;
  /** Backdrop / chapter index. */
  readonly index?: number;
}

/** Server-side resize / encode options. */
export interface ImageUrlOptions {
  readonly maxWidth?: number;
  readonly maxHeight?: number;
  /** Crop-fill to this size (keeps aspect ratio, crops the overflow). */
  readonly fillWidth?: number;
  readonly fillHeight?: number;
  /** JPEG/WebP quality 0–100. */
  readonly quality?: number;
  /** Server-side blur radius (cheap "glass" backgrounds). */
  readonly blur?: number;
  /** Output format; default lets the server negotiate. */
  readonly format?: 'Jpg' | 'Png' | 'Webp';
}

/** Image kinds with a fallback chain. */
export type ItemImageKind = 'Primary' | 'Backdrop' | 'Logo' | 'Thumb';

export interface ImageResolveOptions {
  /** Walk the fallback chain (parents, series, backdrops). Default `true`. */
  readonly fallback?: boolean;
  /**
   * For episodes, prefer series artwork over the episode still for `Thumb`.
   * Default `false` (episode still first).
   */
  readonly preferSeriesArt?: boolean;
  /** Which backdrop to use. Default 0. */
  readonly backdropIndex?: number;
}

/** The parts of an item the resolver looks at (`MediaItem` and `Library` satisfy it). */
export interface ImageSource {
  readonly id: string;
  readonly kind?: ItemKind;
  readonly seriesId?: string;
  readonly images: ItemImages;
}

type Candidate = () => ImageRef | undefined;

function ref(itemId: string | undefined, type: ImageType, tag: string | undefined, index?: number) {
  return itemId && tag
    ? { itemId, type, tag, ...(index !== undefined ? { index } : {}) }
    : undefined;
}

/**
 * Picks the best available image of `kind` for an item.
 *
 * Fallback chains (first hit wins):
 * - `Primary`: own → parent (e.g. season) → series poster
 * - `Thumb` (16:9): own thumb → episode still → parent/series thumb → own backdrop → parent backdrop
 *   (with `preferSeriesArt`: series thumb and backdrop before the episode still)
 * - `Backdrop`: own backdrop → parent/series backdrop
 * - `Logo`: own → parent/series logo
 */
export function resolveItemImage(
  item: ImageSource,
  kind: ItemImageKind,
  options: ImageResolveOptions = {},
): ImageRef | undefined {
  const img = item.images;
  const backdropIndex = options.backdropIndex ?? 0;
  const own =
    (type: ImageType): Candidate =>
    () =>
      ref(item.id, type, img.tags[type]);
  const ownBackdrop: Candidate = () => {
    const index = img.backdropTags[backdropIndex] ? backdropIndex : 0;
    return ref(item.id, 'Backdrop', img.backdropTags[index], index);
  };
  const parentBackdrop: Candidate = () =>
    ref(img.parentBackdropItemId, 'Backdrop', img.parentBackdropTags[0], 0);
  const parentThumb: Candidate = () => ref(img.parentThumbItemId, 'Thumb', img.parentThumbTag);
  const seriesThumb: Candidate = () => ref(item.seriesId, 'Thumb', img.seriesThumbTag);
  const episodeStill: Candidate = () =>
    item.kind === 'Episode' ? ref(item.id, 'Primary', img.tags.Primary) : undefined;

  let chain: Candidate[];
  switch (kind) {
    case 'Primary':
      chain = [
        own('Primary'),
        () => ref(img.parentPrimaryItemId, 'Primary', img.parentPrimaryTag),
        () => ref(item.seriesId, 'Primary', img.seriesPrimaryTag),
      ];
      break;
    case 'Thumb':
      chain = options.preferSeriesArt
        ? [own('Thumb'), parentThumb, seriesThumb, parentBackdrop, episodeStill, ownBackdrop]
        : [own('Thumb'), episodeStill, parentThumb, seriesThumb, ownBackdrop, parentBackdrop];
      break;
    case 'Backdrop':
      chain = [ownBackdrop, parentBackdrop];
      break;
    case 'Logo':
      chain = [own('Logo'), () => ref(img.parentLogoItemId, 'Logo', img.parentLogoTag)];
      break;
  }
  if (options.fallback === false) chain = chain.slice(0, 1);
  for (const candidate of chain) {
    const found = candidate();
    if (found) return found;
  }
  return undefined;
}

/** Builds the absolute URL of an image (`/Items/{id}/Images/{type}[/{index}]`). */
export function buildImageUrl(
  host: ImageHost,
  image: ImageRef,
  options: ImageUrlOptions = {},
): string {
  const index = image.index !== undefined && image.index > 0 ? `/${image.index}` : '';
  const path = `/Items/${encodeURIComponent(image.itemId)}/Images/${image.type}${index}`;
  return joinUrl(host.address, path, {
    tag: image.tag,
    maxWidth: options.maxWidth,
    maxHeight: options.maxHeight,
    fillWidth: options.fillWidth,
    fillHeight: options.fillHeight,
    quality: options.quality,
    blur: options.blur,
    format: options.format,
  });
}

/** Resolves (with fallbacks) and builds an item image URL; `undefined` if none exists. */
export function getItemImageUrl(
  host: ImageHost,
  item: ImageSource,
  kind: ItemImageKind,
  options: ImageUrlOptions & ImageResolveOptions = {},
): string | undefined {
  const image = resolveItemImage(item, kind, options);
  return image ? buildImageUrl(host, image, options) : undefined;
}

/** BlurHash of a resolved image (Jellyfin inlines parent hashes into the item). */
export function getBlurHash(
  item: Pick<ImageSource, 'images'>,
  image: ImageRef,
): string | undefined {
  return item.images.blurHashes[image.type]?.[image.tag];
}

/** BlurHash for the image {@link resolveItemImage} would pick. */
export function getItemBlurHash(
  item: ImageSource,
  kind: ItemImageKind,
  options: ImageResolveOptions = {},
): string | undefined {
  const image = resolveItemImage(item, kind, options);
  return image ? getBlurHash(item, image) : undefined;
}

/** Avatar URL of a user (`/UserImage`); `undefined` if the user has no avatar. */
export function getUserAvatarUrl(
  host: ImageHost,
  user: { readonly id: string; readonly primaryImageTag?: string | undefined },
  options: Pick<ImageUrlOptions, 'maxWidth' | 'maxHeight' | 'quality'> = {},
): string | undefined {
  if (!user.primaryImageTag) return undefined;
  return joinUrl(host.address, '/UserImage', {
    userId: user.id,
    tag: user.primaryImageTag,
    maxWidth: options.maxWidth,
    maxHeight: options.maxHeight,
    quality: options.quality,
  });
}

/** Photo of a cast/crew member; `undefined` if there is none. */
export function getPersonImageUrl(
  host: ImageHost,
  person: Pick<Person, 'id' | 'primaryImageTag'>,
  options: ImageUrlOptions = {},
): string | undefined {
  const image = ref(person.id, 'Primary', person.primaryImageTag);
  return image ? buildImageUrl(host, image, options) : undefined;
}

/** Chapter thumbnail; `undefined` if the chapter has no image. */
export function getChapterImageUrl(
  host: ImageHost,
  itemId: string,
  chapter: Pick<Chapter, 'index' | 'imageTag'>,
  options: ImageUrlOptions = {},
): string | undefined {
  if (!chapter.imageTag) return undefined;
  const path = `/Items/${encodeURIComponent(itemId)}/Images/Chapter/${chapter.index}`;
  return joinUrl(host.address, path, {
    tag: chapter.imageTag,
    maxWidth: options.maxWidth,
    maxHeight: options.maxHeight,
    fillWidth: options.fillWidth,
    fillHeight: options.fillHeight,
    quality: options.quality,
  });
}
