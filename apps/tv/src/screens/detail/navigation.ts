import type { MediaItem } from '@cleanfin/core';
import { radius } from '@cleanfin/ui';
import { useRouter, type ClientRect } from '../../router';

/** Name of the shared element between a tile and the detail backdrop. */
export const DETAIL_SHARED = 'detail-backdrop';

/**
 * The 16:9 band of a tile's artwork, vertically centred: where the detail
 * backdrop flies from (and back to). A rect, not the element: the router then
 * flies the *backdrop's* picture (already decoded – the home hero showed
 * it), so the flight ends seamlessly on the real backdrop instead of cutting
 * from an upscaled poster.
 */
export function backdropBandOf(art: Element): ClientRect | null {
  if (!art.isConnected) return null;
  const r = art.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  const height = Math.min(r.height, (r.width * 9) / 16);
  return { left: r.left, top: r.top + (r.height - height) / 2, width: r.width, height };
}

export interface PlayOptions {
  /** Start from the beginning instead of the resume position. */
  fromStart?: boolean;
}

export interface MediaNavigation {
  /** Opens the detail page; with `art` the backdrop grows out of the tile. */
  openDetail(item: MediaItem, art?: HTMLElement): void;
  /**
   * Opens the detail page of a show by id (e.g. "Go to show" on an episode); `art` as
   * above. With `episode` the page opens on that episode (its season, focused).
   */
  openShow(seriesId: string, title?: string, art?: HTMLElement, episode?: MediaItem): void;
  play(item: MediaItem, options?: PlayOptions): void;
  /** Plays a local trailer (a separate item, see `useLocalTrailers`) from its start. */
  playTrailer(trailer: MediaItem): void;
}

function flightFrom(art: HTMLElement | undefined) {
  return art
    ? {
        sharedElement: {
          name: DETAIL_SHARED,
          // Re-evaluated for the flight back (the tile may have moved meanwhile).
          source: () => backdropBandOf(art),
          radius: radius.m,
          mode: 'uniform' as const,
        },
      }
    : undefined;
}

export function useMediaNavigation(): MediaNavigation {
  const router = useRouter();
  return {
    openDetail: (item, art) => {
      router.push(
        'detail',
        { itemId: item.id, item, title: item.name, kind: item.kind },
        flightFrom(art),
      );
    },
    openShow: (seriesId, title, art, episode) => {
      router.push(
        'detail',
        { itemId: seriesId, title, kind: 'Series', ...(episode ? { episode } : {}) },
        flightFrom(art),
      );
    },
    play: (item, options = {}) => {
      router.push('player', {
        itemId: item.id,
        startFromBeginning: options.fromStart === true ? true : undefined,
      });
    },
    playTrailer: (trailer) => {
      router.push('player', { itemId: trailer.id, startFromBeginning: true });
    },
  };
}
