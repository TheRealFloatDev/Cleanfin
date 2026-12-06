/**
 * Screen name → params type. Add an entry here and a component in
 * `registry.ts` to register a screen. Use `undefined` for screens without params.
 */
export interface ScreenParams {
  onboarding: undefined;
  profiles: undefined;
  /** `depth` only exists for the placeholder (stacking homes to try the router). */
  home: { readonly depth?: number } | undefined;
}

export type ScreenName = keyof ScreenParams;
