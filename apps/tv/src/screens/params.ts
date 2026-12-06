import type { PublicUser, ServerInfo } from '@cleanfin/core';

/** A user the sign-in should start with (re-login after an expired token, a public user). */
export interface LoginUserHint {
  readonly id: string;
  readonly name: string;
  readonly primaryImageTag?: string;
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
  /** `depth` only exists for the placeholder (stacking homes to try the router). */
  home: { readonly depth?: number } | undefined;
}

export type ScreenName = keyof ScreenParams;
