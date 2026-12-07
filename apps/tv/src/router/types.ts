import type { Accessor } from 'solid-js';

/** Screen name → params type. `undefined` = the screen takes no params. */
export type ScreenParamsMap = object;

/** Client-px rectangle (e.g. from `getBoundingClientRect()`). */
export interface ClientRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Where a shared-element transition starts: an element, a client rect, or a lookup. */
export type SharedElementSourceRef =
  HTMLElement | ClientRect | (() => HTMLElement | ClientRect | null);

export interface SharedElementOptions {
  /** Name the new screen registers its target under (`useSharedElementTarget(name)`). */
  readonly name: string;
  /**
   * The element on the calling screen (e.g. the card's artwork frame, not the
   * whole card). Used again for the reverse flight on `pop()` if it is still
   * in the document; a function is re-evaluated then (e.g. for recycled cards).
   */
  readonly source: SharedElementSourceRef;
  /** Visual corner radius of the source (px). */
  readonly radius?: number;
  /**
   * `stretch` (default): exact fit, distorts if the aspect ratios differ.
   * `uniform`: one scale, like `object-fit: cover` (for different aspect ratios).
   */
  readonly mode?: 'stretch' | 'uniform';
}

export interface NavigateOptions {
  readonly sharedElement?: SharedElementOptions;
  /** `none` switches instantly (e.g. player → detail after the end). Default `default`. */
  readonly transition?: 'default' | 'none';
}

/** Arguments after the screen name: params are optional for screens whose params type allows `undefined`. */
export type NavigateArgs<P extends ScreenParamsMap, K extends keyof P> = undefined extends P[K]
  ? [params?: P[K], options?: NavigateOptions]
  : [params: P[K], options?: NavigateOptions];

/** `active`: top of the stack · `covered`: below it · `leaving`: popped/replaced, animating out. */
export type ScreenPhase = 'active' | 'covered' | 'leaving';

/**
 * How a mounted screen is kept:
 * - `shown`: visible (top, or taking part in a transition),
 * - `hidden`: `visibility: hidden` – laid out, painted never; instant return
 *   and measurable for the reverse shared-element flight (the screen directly below the top),
 * - `parked`: `display: none` – no style/layout work at all (deeper screens).
 */
export type ScreenPresence = 'shown' | 'hidden' | 'parked';

export type TransitionKind = 'push' | 'replace' | 'reset' | 'pop';

/** Public view of a stack entry. */
export interface ScreenEntry<
  P extends ScreenParamsMap = ScreenParamsMap,
  K extends keyof P = keyof P,
> {
  /** Unique, increasing id. */
  readonly id: number;
  readonly screen: K;
  readonly params: P[K];
  readonly phase: Accessor<ScreenPhase>;
  readonly presence: Accessor<ScreenPresence>;
}

export interface Router<P extends ScreenParamsMap> {
  /**
   * Opens a screen on top. During a running forward transition
   * (push/replace/reset), a request for the very screen that is opening
   * (same name, shallow-equal params – a double OK on one tile) returns
   * `false` and does nothing; any other request completes the running
   * transition at once and goes on (OK on "Play" of a page still flying in
   * acts immediately). A running pop is completed first.
   */
  push<K extends keyof P>(screen: K, ...args: NavigateArgs<P, K>): boolean;
  /** Replaces the top screen. Same rules as `push`. */
  replace<K extends keyof P>(screen: K, ...args: NavigateArgs<P, K>): boolean;
  /**
   * Clears the stack and shows `screen` as the new root. Never ignored: any
   * running transition is completed first (state changes like a profile
   * switch must always win).
   */
  reset<K extends keyof P>(screen: K, ...args: NavigateArgs<P, K>): void;
  /**
   * Removes the top screen. `false` on the root. During a forward transition
   * the incoming screen is sent back from where it currently is; during
   * another pop that pop is completed at once and the next one starts.
   */
  pop(): boolean;
  /**
   * Back key: `pop()`, or on the root `onExitRequest()`. Always returns
   * `true` (handled). A back press while a pop towards the root is still
   * animating is swallowed (no accidental exit dialog from a double press).
   */
  back(): boolean;
  /** Top of the stack (reactive). */
  current(): ScreenEntry<P> | undefined;
  /** The stack, root first (reactive). */
  stack(): readonly ScreenEntry<P>[];
  /** Running transition, or `null` (reactive). */
  transitioning(): TransitionKind | null;
  canGoBack(): boolean;
}
