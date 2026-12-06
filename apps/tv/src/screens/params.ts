/**
 * Screen name → params type. Add an entry here and a component in
 * `registry.ts` to register a screen. Use `undefined` for screens without params.
 */
export interface ScreenParams {
  onboarding: undefined;
  profiles: undefined;
  /** `depth` only exists for the placeholder (stacking homes to try the router). */
  home: { readonly depth?: number } | undefined;
  /** Full-screen player. `startFromBeginning` ignores the resume position. */
  player: {
    readonly itemId: string;
    readonly startFromBeginning?: boolean;
    readonly mediaSourceId?: string;
  };
}

export type ScreenName = keyof ScreenParams;
