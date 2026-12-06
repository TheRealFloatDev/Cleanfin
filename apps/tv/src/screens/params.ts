import type { MediaItem } from '@cleanfin/core';

/**
 * Screen name → params type. Add an entry here and a component in
 * `registry.ts` to register a screen. Use `undefined` for screens without params.
 */
export interface ScreenParams {
  onboarding: undefined;
  profiles: undefined;
  /** `focusNav`: opened from the top bar – keep focus there instead of the first row. */
  home: { readonly focusNav?: boolean } | undefined;
  /**
   * Movie / show / collection page. `item` is the list item the user came
   * from: the page renders it at once while the details load.
   */
  detail: { readonly itemId: string; readonly item?: MediaItem; readonly title?: string };
  /** Placeholder until the player exists. */
  player: {
    readonly itemId: string;
    readonly title?: string;
    /** Resume position; `0` = from the beginning, absent = server default. */
    readonly startSeconds?: number;
    /** Play the item's local trailer instead. */
    readonly trailer?: boolean;
  };
  /** Movies / TV shows grid (placeholder). */
  library: { readonly kind: 'movies' | 'shows' };
  search: undefined;
  settings: undefined;
}

export type ScreenName = keyof ScreenParams;
