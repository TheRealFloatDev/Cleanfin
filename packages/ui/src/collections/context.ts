import { createContext, useContext } from 'solid-js';
import type { Rect } from '@cleanfin/focus';

/**
 * Provided by virtualized collections (Rail, Grid) to the items they render:
 * the *logical* rect of an index (final layout position without running
 * transform animations or focus scale), used by the focus engine for
 * geometric decisions. Focusable cards read it automatically.
 */
export interface CollectionItemContext {
  rect: (index: number) => Rect | null;
}

export const CollectionItemContext = createContext<CollectionItemContext>();

export function useCollectionItem(): CollectionItemContext | undefined {
  return useContext(CollectionItemContext);
}

/** Stage geometry of an element: its client rect origin and the stage scale. */
export interface StageOrigin {
  left: number;
  top: number;
  scale: number;
}

/**
 * Measures an element's viewport origin and the CSS scale of the stage it
 * lives in. Cached until the end of the current task, so a batch of `getRect`
 * calls (one geometric focus decision) costs a single layout read.
 */
export function createOriginReader(element: () => Element | undefined): () => StageOrigin | null {
  let cached: StageOrigin | null = null;
  let valid = false;
  return () => {
    if (valid) return cached;
    const el = element();
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const layoutWidth = (el as HTMLElement).offsetWidth;
    const scale = layoutWidth > 0 && r.width > 0 ? r.width / layoutWidth : 1;
    cached = { left: r.left, top: r.top, scale };
    valid = true;
    setTimeout(() => {
      valid = false;
    }, 0);
    return cached;
  };
}
