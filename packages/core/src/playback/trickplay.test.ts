import { describe, expect, it } from 'vitest';
import { createApiClient } from '../http/client';
import { toMediaItem, toTrickplay } from '../library/mapping';
import { TEST_CLIENT, TEST_DEVICE } from '../testing/mock-fetch';
import { defined } from '../testing/player-fakes';
import {
  getTrickplayInfo,
  selectTrickplayResolution,
  trickplayFrame,
  trickplayPreloadUrls,
  trickplayThumbnailIndex,
} from './trickplay';

const api = createApiClient({
  address: 'https://jf.example/base',
  accessToken: 'tok',
  device: TEST_DEVICE,
  client: TEST_CLIENT,
});

// As the demo server returns it (`Trickplay` of `/Items/{id}`).
const DTO = {
  Id: 'f717d85df782816c2ab75423e32f740b',
  Type: 'Episode' as const,
  MediaType: 'Video' as const,
  Trickplay: {
    f717d85df782816c2ab75423e32f740b: {
      '320': {
        Width: 320,
        Height: 180,
        TileWidth: 10,
        TileHeight: 10,
        ThumbnailCount: 190,
        Interval: 10000,
        Bandwidth: 7193,
      },
      '160': {
        Width: 160,
        Height: 90,
        TileWidth: 10,
        TileHeight: 10,
        ThumbnailCount: 190,
        Interval: 10000,
      },
      '999': { Width: 0 },
    },
  },
};

describe('trickplay', () => {
  const item = toMediaItem(DTO, 'srv');

  it('maps the manifest per media source, sorted by width, invalid entries dropped', () => {
    expect(item.trickplay[DTO.Id]?.map((r) => r.width)).toEqual([160, 320]);
    expect(item.trickplay[DTO.Id]?.[1]).toEqual({
      width: 320,
      height: 180,
      tileWidth: 10,
      tileHeight: 10,
      thumbnailCount: 190,
      intervalSeconds: 10,
      bandwidth: 7193,
    });
    expect(toTrickplay(null)).toEqual({});
    expect(toMediaItem({ MediaType: 'Video' }, 's').trickplay).toEqual({});
  });

  it('selects the smallest resolution at least as wide as the target, else the widest', () => {
    const list = item.trickplay[DTO.Id] ?? [];
    expect(selectTrickplayResolution(list, 200)?.width).toBe(320);
    expect(selectTrickplayResolution(list, 100)?.width).toBe(160);
    expect(selectTrickplayResolution(list, 640)?.width).toBe(320);
    expect(selectTrickplayResolution([], 320)).toBeUndefined();
  });

  it('builds tile URLs with media source and token', () => {
    const info = getTrickplayInfo(api, item, undefined, 320);
    expect(info).toMatchObject({ width: 320, tileCount: 2, thumbnailsPerTile: 100 });
    expect(trickplayFrame(defined(info), 0).url).toBe(
      `https://jf.example/base/Videos/${DTO.Id}/Trickplay/320/0.jpg?mediaSourceId=${DTO.Id}&ApiKey=tok`,
    );
    expect(getTrickplayInfo(api, item, 'other-source')).toBeUndefined();
    // Dashed GUIDs match the undashed manifest keys.
    expect(getTrickplayInfo(api, item, 'f717d85d-f782-816c-2ab7-5423e32f740b')?.mediaSourceId).toBe(
      'f717d85d-f782-816c-2ab7-5423e32f740b',
    );
  });

  it('computes the sprite crop for a position', () => {
    const info = defined(getTrickplayInfo(api, item, DTO.Id, 320));
    expect(trickplayFrame(info, 0)).toMatchObject({ tileIndex: 0, x: 0, y: 0, w: 320, h: 180 });
    // 135 s → thumbnail 13 → row 1, column 3.
    expect(trickplayFrame(info, 135)).toMatchObject({
      thumbnailIndex: 13,
      tileIndex: 0,
      x: 960,
      y: 180,
      spriteWidth: 3200,
      spriteHeight: 1800,
    });
    // 1005 s → thumbnail 100 → second sprite, first cell; that sprite holds only 90
    // thumbnails but Jellyfin pads it to the full 10×10 grid (measured 3200×1800).
    expect(trickplayFrame(info, 1005)).toMatchObject({
      tileIndex: 1,
      x: 0,
      y: 0,
      spriteHeight: 10 * 180,
    });
    expect(trickplayFrame(info, 1005).url).toContain('/Trickplay/320/1.jpg?');
    // Clamped to the last thumbnail / to 0.
    expect(trickplayThumbnailIndex(info, 99_999)).toBe(189);
    expect(trickplayThumbnailIndex(info, -5)).toBe(0);
    expect(trickplayThumbnailIndex(info, Number.NaN)).toBe(0);
  });

  it('lists sprites to preload around a position', () => {
    const info = defined(getTrickplayInfo(api, item, DTO.Id, 320));
    const urls = trickplayPreloadUrls(info, 1005, 2);
    expect(urls.map((u) => /\/(\d+)\.jpg/.exec(u)?.[1])).toEqual(['1', '0']);
    expect(trickplayPreloadUrls(info, 0, 1).length).toBe(2);
  });
});
