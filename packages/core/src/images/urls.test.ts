import { describe, expect, it } from 'vitest';
import { toMediaItem } from '../library/mapping';
import { EPISODE_DTO, MOVIE_DTO } from '../testing/fixtures';
import {
  buildImageUrl,
  getBlurHash,
  getChapterImageUrl,
  getItemBlurHash,
  getItemImageUrl,
  getPersonImageUrl,
  getUserAvatarUrl,
  resolveItemImage,
} from './urls';

const host = { address: 'http://srv:8096' };
const episode = toMediaItem(EPISODE_DTO, 'srv1');
const movie = toMediaItem(MOVIE_DTO, 'srv1');

describe('resolveItemImage', () => {
  it('uses own images when present', () => {
    expect(resolveItemImage(movie, 'Primary')).toEqual({
      itemId: 'movie1',
      type: 'Primary',
      tag: 'm-primary',
    });
    expect(resolveItemImage(movie, 'Logo')?.tag).toBe('m-logo');
    expect(resolveItemImage(movie, 'Thumb')?.tag).toBe('m-thumb');
    expect(resolveItemImage(movie, 'Backdrop', { backdropIndex: 1 })).toEqual({
      itemId: 'movie1',
      type: 'Backdrop',
      tag: 'm-bd1',
      index: 1,
    });
    // Missing index falls back to the first backdrop.
    expect(resolveItemImage(movie, 'Backdrop', { backdropIndex: 5 })?.tag).toBe('m-bd0');
  });

  it('falls back from an episode to series artwork', () => {
    expect(resolveItemImage(episode, 'Backdrop')).toEqual({
      itemId: 'series1',
      type: 'Backdrop',
      tag: 'series-backdrop',
      index: 0,
    });
    expect(resolveItemImage(episode, 'Logo')).toEqual({
      itemId: 'series1',
      type: 'Logo',
      tag: 'series-logo',
    });
    // Thumb: the episode still comes before series art by default …
    expect(resolveItemImage(episode, 'Thumb')).toEqual({
      itemId: 'ep1',
      type: 'Primary',
      tag: 'ep-primary',
    });
    // … and after it with preferSeriesArt.
    expect(resolveItemImage(episode, 'Thumb', { preferSeriesArt: true })).toEqual({
      itemId: 'series1',
      type: 'Thumb',
      tag: 'series-thumb',
    });
  });

  it('falls back to the series poster for Primary', () => {
    const noStill = { ...episode, images: { ...episode.images, tags: {} } };
    expect(resolveItemImage(noStill, 'Primary')).toEqual({
      itemId: 'series1',
      type: 'Primary',
      tag: 'series-primary',
    });
    expect(resolveItemImage(noStill, 'Primary', { fallback: false })).toBeUndefined();
  });

  it('walks the whole Thumb chain down to the parent backdrop', () => {
    const bare = {
      ...episode,
      images: { ...episode.images, tags: {}, parentThumbTag: undefined, seriesThumbTag: undefined },
    };
    expect(resolveItemImage(bare, 'Thumb')?.tag).toBe('series-backdrop');
  });

  it('returns undefined when nothing is available', () => {
    const empty = toMediaItem({ Id: 'x', Type: 'Movie', MediaType: 'Video' }, 'srv1');
    for (const kind of ['Primary', 'Backdrop', 'Logo', 'Thumb'] as const) {
      expect(getItemImageUrl(host, empty, kind)).toBeUndefined();
    }
  });
});

describe('image URLs', () => {
  it('builds sized URLs with tag, quality and blur', () => {
    expect(
      getItemImageUrl(host, episode, 'Backdrop', { maxWidth: 1920, quality: 80, blur: 20 }),
    ).toBe(
      'http://srv:8096/Items/series1/Images/Backdrop?tag=series-backdrop&maxWidth=1920&quality=80&blur=20',
    );
    expect(
      buildImageUrl(
        host,
        { itemId: 'movie1', type: 'Backdrop', tag: 'm-bd1', index: 1 },
        { fillWidth: 400, fillHeight: 225 },
      ),
    ).toBe('http://srv:8096/Items/movie1/Images/Backdrop/1?tag=m-bd1&fillWidth=400&fillHeight=225');
  });

  it('exposes BlurHashes, including inherited ones', () => {
    expect(getItemBlurHash(episode, 'Backdrop')).toBe('LKO2?U%2Tw=w');
    expect(getItemBlurHash(episode, 'Thumb')).toBe('LEHV6nWB2yk8');
    const ref = resolveItemImage(episode, 'Thumb', { preferSeriesArt: true });
    expect(ref && getBlurHash(episode, ref)).toBe('L9AS}j^-0K');
    expect(movie.people[0]?.blurHash).toBe('LBELUGOSI');
  });

  it('builds avatar, person and chapter URLs', () => {
    expect(getUserAvatarUrl(host, { id: 'u1', primaryImageTag: 'av' }, { maxWidth: 200 })).toBe(
      'http://srv:8096/UserImage?userId=u1&tag=av&maxWidth=200',
    );
    expect(getUserAvatarUrl(host, { id: 'u1' })).toBeUndefined();
    const person = movie.people[0];
    expect(person && getPersonImageUrl(host, person, { maxHeight: 300 })).toBe(
      'http://srv:8096/Items/p1/Images/Primary?tag=p1-tag&maxHeight=300',
    );
    const [first, second] = movie.chapters;
    expect(first && getChapterImageUrl(host, movie.id, first, { maxWidth: 320 })).toBe(
      'http://srv:8096/Items/movie1/Images/Chapter/0?tag=c0&maxWidth=320',
    );
    expect(second && getChapterImageUrl(host, movie.id, second)).toBeUndefined();
  });
});
