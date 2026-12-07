/** Test fixtures for media data (only imported by *.test.ts[x]). */
import type { ItemImages, Library, MediaItem, MediaSource, UserData } from '@cleanfin/core';
import type { AppSession } from '../session';

const NO_IMAGES: ItemImages = {
  tags: {},
  backdropTags: [],
  blurHashes: {},
  parentBackdropTags: [],
};

export function item(id: string, patch: Partial<MediaItem> = {}): MediaItem {
  return {
    serverId: 'srv1',
    id,
    kind: 'Movie',
    name: `Item ${id}`,
    taglines: [],
    genres: [],
    studios: [],
    isFolder: false,
    providerIds: {},
    images: NO_IMAGES,
    people: [],
    chapters: [],
    mediaSources: [],
    trickplay: {},
    ...patch,
  };
}

export function userData(patch: Partial<UserData> = {}): UserData {
  return { isFavorite: false, played: false, playCount: 0, positionSeconds: 0, ...patch };
}

export function episode(
  id: string,
  season: number,
  number: number,
  patch: Partial<MediaItem> = {},
): MediaItem {
  return item(id, {
    kind: 'Episode',
    name: `Episode ${number}`,
    seriesId: 'show',
    seriesName: 'The Show',
    seasonId: `season-${season}`,
    parentIndexNumber: season,
    indexNumber: number,
    ...patch,
  });
}

export function withImages(value: MediaItem, images: Partial<ItemImages>): MediaItem {
  return { ...value, images: { ...NO_IMAGES, ...images } };
}

export function source(patch: Partial<MediaSource> = {}): MediaSource {
  return {
    id: 'src',
    isRemote: false,
    supportsDirectPlay: true,
    supportsDirectStream: true,
    supportsTranscoding: true,
    streams: [],
    ...patch,
  };
}

export function library(id: string, type: Library['type'], name = id): Library {
  return { serverId: 'srv1', id, name, type, images: NO_IMAGES };
}

/** Enough of an AppSession for query keys and injected API calls. */
export function fakeSession(profileId = 'srv1:anna'): AppSession {
  return {
    profileId,
    api: { address: 'http://jf.local' },
    key: (...parts: readonly unknown[]) => ['profile', profileId, ...parts],
  } as unknown as AppSession;
}
