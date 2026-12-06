import type { FocusScopeNode } from '@cleanfin/focus';
import {
  createContext,
  onCleanup,
  onMount,
  untrack,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import type { ScreenParams } from '../screens/params';
import type { InternalEntry, RouterInternals } from './router';
import type { Router, ScreenParamsMap, ScreenPhase, ScreenPresence } from './types';

/** The app router type. */
export type AppRouter = Router<ScreenParams>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- erased at the context boundary
const RouterContext = createContext<RouterInternals<any>>();

interface ScreenContextValue {
  readonly router: RouterInternals<ScreenParamsMap>;
  readonly entry: InternalEntry;
}
const ScreenContext = createContext<ScreenContextValue>();

export function RouterProvider<P extends ScreenParamsMap>(props: {
  router: RouterInternals<P>;
  children?: JSX.Element;
}): JSX.Element {
  return (
    // eslint-disable-next-line solid/reactivity -- the router never changes
    <RouterContext.Provider value={props.router}>{props.children}</RouterContext.Provider>
  );
}

/** @internal Used by `RouterView` to wrap each screen. */
export function ScreenContextProvider(props: {
  value: ScreenContextValue;
  children?: JSX.Element;
}): JSX.Element {
  return (
    // eslint-disable-next-line solid/reactivity -- one value per screen instance
    <ScreenContext.Provider value={props.value}>{props.children}</ScreenContext.Provider>
  );
}

/** The app router: `useRouter().push('detail', { id })`. */
export function useRouter<P extends ScreenParamsMap = ScreenParams>(): Router<P> {
  return useRouterInternals<P>();
}

/** @internal */
export function useRouterInternals<P extends ScreenParamsMap = ScreenParams>(): RouterInternals<P> {
  const router = useContext(RouterContext) as RouterInternals<P> | undefined;
  if (!router) throw new Error('useRouter: missing <RouterProvider>');
  return router;
}

export interface ScreenInfo<K extends keyof ScreenParams = keyof ScreenParams> {
  readonly id: number;
  readonly screen: K;
  readonly params: ScreenParams[K];
  readonly phase: Accessor<ScreenPhase>;
  readonly presence: Accessor<ScreenPresence>;
  /** Top of the stack (focus scope active). */
  readonly isActive: Accessor<boolean>;
}

/** Info about the screen the calling component is rendered in. */
export function useScreen<K extends keyof ScreenParams = keyof ScreenParams>(): ScreenInfo<K> {
  const { entry } = useScreenContext('useScreen');
  return {
    id: entry.id,
    screen: entry.screen,
    params: entry.params,
    phase: entry.phase,
    presence: entry.presence,
    isActive: () => entry.phase() === 'active',
  };
}

/**
 * Runs `fn` whenever this screen becomes the top screen: once after mount
 * (if it is on top then) and every time the user comes back to it. Use it to
 * start timers, refresh data, resume a hero rotation.
 */
export function onScreenActivate(fn: () => void): void {
  const { entry } = useScreenContext('onScreenActivate');
  entry.activateHooks.add(fn);
  onMount(() => {
    if (untrack(entry.phase) === 'active') fn();
  });
  onCleanup(() => entry.activateHooks.delete(fn));
}

/**
 * Runs `fn` whenever this screen stops being the top screen (another screen
 * is pushed over it, or it is popped/replaced). Stop timers and playback here.
 */
export function onScreenDeactivate(fn: () => void): void {
  const { entry } = useScreenContext('onScreenDeactivate');
  entry.deactivateHooks.add(fn);
  onCleanup(() => entry.deactivateHooks.delete(fn));
}

/**
 * Registers the element of this screen that a shared-element transition
 * lands on (`push(screen, params, { sharedElement: { name, source } })`).
 * Put the returned ref on an element that exists right away (not behind
 * loading data), e.g. the backdrop frame.
 *
 * ```tsx
 * const target = useSharedElementTarget('backdrop', { radius: 0 });
 * return <div ref={target} class="detail__backdrop">…</div>;
 * ```
 */
export function useSharedElementTarget(
  name: string,
  options: { radius?: number } = {},
): (element: HTMLElement) => void {
  const { router, entry } = useScreenContext('useSharedElementTarget');
  let current: HTMLElement | null = null;
  onCleanup(() => {
    if (current && entry.targets.get(name)?.element === current) {
      router.registerTarget(entry, name, null);
    }
  });
  return (element) => {
    current = element;
    router.registerTarget(entry, name, { element, radius: options.radius });
  };
}

function useScreenContext(hook: string): ScreenContextValue {
  const value = useContext(ScreenContext);
  if (!value) throw new Error(`${hook}: must be called inside a screen rendered by <RouterView>`);
  return value;
}

// ---------------------------------------------------------------------------
// Screen scopes (for the global back handler)
// ---------------------------------------------------------------------------

const screenScopes = new WeakSet<FocusScopeNode>();

/** @internal */
export function registerScreenScope(scope: FocusScopeNode): () => void {
  screenScopes.add(scope);
  return () => screenScopes.delete(scope);
}

/** Whether a focus scope is the scope of a router screen (not a modal layer). */
export function isScreenScope(scope: FocusScopeNode): boolean {
  return screenScopes.has(scope);
}
