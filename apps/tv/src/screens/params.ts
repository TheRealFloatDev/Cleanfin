import type {
  ItemKind,
  MediaItem,
  ProfileAppearance,
  PublicUser,
  ServerInfo,
} from '@cleanfin/core';

/** A user the sign-in should start with (re-login after an expired token, a public user). */
export interface LoginUserHint {
  readonly id: string;
  /** The server's user name (signs in). */
  readonly name: string;
  readonly primaryImageTag?: string;
  /** The profile's local look (re-login): shown instead of the server's name and image. */
  readonly appearance?: ProfileAppearance;
}

/**
 * Screen name → params type. Add an entry here and a component in
 * `registry.ts` to register a screen. Use `undefined` for screens without params.
 */
export interface ScreenParams {
  /** Server address entry. `addServer`: opened from "Add Profile" (not the first start). */
  onboarding: { readonly addServer?: boolean } | undefined;
  /** Sign-in on a connected server: Quick Connect first, password as fallback. */
  login: { readonly server: ServerInfo; readonly reauth?: LoginUserHint };
  /**
   * Password sign-in: the server's public users (already loaded by `login`)
   * plus "Other User"; `user` skips the choice (re-login).
   */
  loginPassword: {
    readonly server: ServerInfo;
    readonly users?: readonly PublicUser[];
    readonly user?: LoginUserHint;
  };
  profiles: undefined;
  /** `focusNav`: opened from the top bar – keep focus there instead of the first row. */
  home: { readonly focusNav?: boolean } | undefined;
  /**
   * Movie / show / collection page. `item` is the list item the user came
   * from: the page renders it at once while the details load. `kind` (when
   * known without `item`, e.g. "open the show") lets the page start the
   * queries of that kind right away instead of after the details.
   */
  detail: {
    readonly itemId: string;
    readonly item?: MediaItem;
    readonly title?: string;
    readonly kind?: ItemKind;
    /** A show opened for one of its episodes (search hit): that season and episode get the focus. */
    readonly episode?: MediaItem;
  };
  /** Full-screen player. `startFromBeginning` ignores the resume position. */
  player: {
    readonly itemId: string;
    readonly startFromBeginning?: boolean;
    readonly mediaSourceId?: string;
  };
  /**
   * Movies / TV shows grid (all libraries of that kind combined). `focusNav`:
   * opened from the top bar – keep focus there instead of the grid.
   */
  library: { readonly kind: 'movies' | 'shows'; readonly focusNav?: boolean };
  search: undefined;
  /** `page`: open that sub-page right away (back after a restart). */
  settings: { readonly page?: 'advanced' } | undefined;
}

export type ScreenName = keyof ScreenParams;
