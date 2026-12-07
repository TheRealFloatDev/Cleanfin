import { batch, createSignal, untrack, type Accessor, type Setter } from 'solid-js';
import type {
  ClientRect,
  NavigateOptions,
  Router,
  ScreenEntry,
  ScreenParamsMap,
  ScreenPhase,
  ScreenPresence,
  SharedElementOptions,
  SharedElementSourceRef,
  TransitionKind,
} from './types';

// ---------------------------------------------------------------------------
// Transition driver contract (the default one lives in transitions.ts)
// ---------------------------------------------------------------------------

export interface ResolvedSharedElement {
  /** Element on the screen below (forward: where we come from). */
  readonly source: HTMLElement;
  /** Element registered by the upper screen via `useSharedElementTarget`. */
  readonly target: HTMLElement;
  readonly sourceRadius?: number;
  readonly targetRadius?: number;
  /**
   * The source is an invisible stand-in for a rect: clone the target for the
   * flight instead of the source.
   */
  readonly sourceIsProxy: boolean;
  readonly mode: 'stretch' | 'uniform';
}

export interface TransitionContext {
  readonly kind: TransitionKind;
  readonly direction: 'forward' | 'back';
  /** Forward: the new top screen (starts at opacity 0). Back: `null`. */
  readonly entering: HTMLElement | null;
  /** Back: the popped screen. Forward: screens being replaced (stay below, removed at the end). */
  readonly leaving: readonly HTMLElement[];
  /** Back: the screen that becomes visible again. */
  readonly revealed: HTMLElement | null;
  readonly shared: ResolvedSharedElement | null;
  /** Overlay for the shared-element clone (`.cf-transition-layer`). */
  readonly layer: HTMLElement | null;
  /**
   * A previous transition was interrupted: start from the element's current
   * inline `opacity`/`transform` instead of the usual start values.
   */
  readonly fromCurrent: boolean;
}

export interface TransitionHandle {
  readonly done: PromiseLike<unknown>;
  /** `holdCurrent`: keep the current visual state in the inline style (for reversing). */
  cancel(holdCurrent: boolean): void;
  /**
   * Optional: Back during this (forward) transition. Stops it and plays it
   * backwards from the current on-screen state – the entering screen fades
   * out, a shared-element clone flies back to its source – and returns the
   * handle of that reverse run. `null`: not supported here; the router then
   * cancels (holding the current state) and runs the driver with `fromCurrent`.
   */
  reverse?(): TransitionHandle | null;
}

export type TransitionDriver = (context: TransitionContext) => TransitionHandle;

// ---------------------------------------------------------------------------
// Internal entry
// ---------------------------------------------------------------------------

export interface SharedTarget {
  readonly element: HTMLElement;
  readonly radius?: number;
}

/** Entry with the internals the view and hooks need. */
export interface InternalEntry<P extends ScreenParamsMap = ScreenParamsMap> extends ScreenEntry<P> {
  element: HTMLElement | null;
  readonly targets: Map<string, SharedTarget>;
  readonly activateHooks: Set<() => void>;
  readonly deactivateHooks: Set<() => void>;
  /** How this screen was opened (for the reverse shared-element flight). */
  readonly shared: SharedElementOptions | null;
  readonly instant: boolean;
  /** Set while the entry waits for its enter animation (kept at opacity 0). */
  pendingEnter: boolean;
  /** When the entry last became the active (top) screen (`options.now` clock). */
  activeSince: number;
  disposed: boolean;
  setPhase: Setter<ScreenPhase>;
  setPresence: Setter<ScreenPresence>;
}

export interface RouterOptions<P extends ScreenParamsMap> {
  /** First screen (no transition). Without it, call `reset()` before rendering. */
  readonly initial?: { readonly screen: keyof P; readonly params?: P[keyof P] };
  /**
   * Maximum number of screens kept mounted (≥ 2, default 8). On overflow the
   * oldest screens above the root are disposed (back then skips them).
   */
  readonly maxDepth?: number;
  /** Back on the root screen. */
  readonly onExitRequest?: () => void;
  /**
   * Animations. Without a driver every navigation completes synchronously
   * (tests); the app passes `defaultTransitionDriver`.
   */
  readonly driver?: TransitionDriver;
  /** Runs `cb` once the new screen is mounted and styled. Default `requestAnimationFrame`. */
  readonly schedule?: (cb: () => void) => void;
  /**
   * Safety net (ms): a transition whose `done` has not settled after this long
   * is completed by force, so a stuck animation can never block navigation.
   * Default 4000; `0` disables it.
   */
  readonly watchdogMs?: number;
  /**
   * Input guard (ms): OK/click on a screen is ignored until it has been the
   * active screen this long, so a quick double OK can never act on a page the
   * user has not seen yet. Default `SELECT_GUARD_MS`; `0` disables it.
   */
  readonly selectGuardMs?: number;
  /** Clock for the select guard. Default `Date.now`. */
  readonly now?: () => number;
}

/**
 * Minimum time a screen must have been on top before OK/click acts on it.
 * Long enough to swallow the second press of a double OK (typically
 * 80–250 ms apart), short enough that a deliberate OK → glance → OK on "Play"
 * still feels instant – after it, a select during a still-running transition
 * fast-forwards that transition and acts (`navigateForward`).
 */
export const SELECT_GUARD_MS = 350;

/** The router plus internals for `RouterView` and the screen hooks. */
export interface RouterInternals<P extends ScreenParamsMap> extends Router<P> {
  /** Mounted screens: the stack plus screens still animating out (render order). */
  readonly rendered: Accessor<readonly InternalEntry<P>[]>;
  attachElement(entry: InternalEntry<P>, element: HTMLElement): void;
  attachLayer(element: HTMLElement | null): void;
  registerTarget(entry: InternalEntry<P>, name: string, target: SharedTarget | null): void;
  /** Completes any running transition at once (tests, teardown). */
  settle(): void;
  /** Whether OK/click may act on this screen yet (see `selectGuardMs`). */
  canSelect(entry: InternalEntry<P>): boolean;
}

interface Run<P extends ScreenParamsMap> {
  readonly kind: TransitionKind;
  readonly direction: 'forward' | 'back';
  readonly entering: InternalEntry<P> | null;
  readonly leaving: InternalEntry<P>[];
  readonly revealed: InternalEntry<P> | null;
  handle: TransitionHandle | null;
  done: boolean;
  proxies: HTMLElement[];
  watchdog?: ReturnType<typeof setTimeout>;
}

const DEFAULT_MAX_DEPTH = 8;
const DEFAULT_WATCHDOG_MS = 4000;

function defaultSchedule(cb: () => void): void {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      cb();
    });
  } else {
    setTimeout(cb, 16);
  }
}

export function createRouter<P extends ScreenParamsMap>(
  options: RouterOptions<P> = {},
): RouterInternals<P> {
  const maxDepth = Math.max(2, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  const driver = options.driver ?? null;
  const schedule = options.schedule ?? defaultSchedule;
  const watchdogMs = options.watchdogMs ?? DEFAULT_WATCHDOG_MS;
  const selectGuardMs = options.selectGuardMs ?? SELECT_GUARD_MS;
  const now = options.now ?? Date.now;

  let nextId = 1;
  const [stack, setStack] = createSignal<readonly InternalEntry<P>[]>([]);
  const [rendered, setRendered] = createSignal<readonly InternalEntry<P>[]>([]);
  const [transitioning, setTransitioning] = createSignal<TransitionKind | null>(null);
  let layer: HTMLElement | null = null;
  let running: Run<P> | null = null;

  const makeEntry = (
    screen: keyof P,
    params: P[keyof P] | undefined,
    navigate: NavigateOptions | undefined,
  ): InternalEntry<P> => {
    const [phase, setPhase] = createSignal<ScreenPhase>('active');
    const [presence, setPresence] = createSignal<ScreenPresence>('shown');
    return {
      id: nextId++,
      screen,
      // Screens whose params type allows `undefined` may be opened without params.
      // eslint-disable-next-line @typescript-eslint/non-nullable-type-assertion-style
      params: params as P[keyof P],
      phase,
      presence,
      setPhase,
      setPresence,
      element: null,
      targets: new Map(),
      activateHooks: new Set(),
      deactivateHooks: new Set(),
      shared: navigate?.sharedElement ?? null,
      instant: navigate?.transition === 'none',
      pendingEnter: false,
      activeSince: now(),
      disposed: false,
    };
  };

  /** Phase change plus lifecycle hooks (activate/deactivate). */
  const setPhase = (entry: InternalEntry<P>, phase: ScreenPhase): void => {
    const previous = untrack(entry.phase);
    if (previous === phase) return;
    entry.setPhase(phase);
    if (phase === 'active') entry.activeSince = now();
    if (previous === 'active') runHooks(entry.deactivateHooks);
    else if (phase === 'active') runHooks(entry.activateHooks);
  };

  /** Presence after transitions: top shown, the one below hidden, deeper ones parked. */
  const settlePresence = (): void => {
    const s = untrack(stack);
    s.forEach((entry, i) => {
      const fromTop = s.length - 1 - i;
      entry.setPresence(fromTop === 0 ? 'shown' : fromTop === 1 ? 'hidden' : 'parked');
    });
  };

  const dispose = (entries: readonly InternalEntry<P>[]): void => {
    if (entries.length === 0) return;
    for (const entry of entries) entry.disposed = true;
    setRendered((list) => list.filter((e) => !e.disposed));
  };

  const clearInline = (entry: InternalEntry<P> | null): void => {
    const el = entry?.element;
    if (!el) return;
    el.style.opacity = '';
    el.style.transform = '';
  };

  const finish = (run: Run<P>): void => {
    if (run.done) return;
    run.done = true;
    clearTimeout(run.watchdog);
    if (running === run) running = null;
    for (const proxy of run.proxies) proxy.remove();
    batch(() => {
      if (run.entering) run.entering.pendingEnter = false;
      clearInline(run.entering);
      clearInline(run.revealed);
      dispose(run.leaving);
      if (!running) {
        settlePresence();
        setTransitioning(null);
      }
    });
  };

  /** Jumps a running transition to its end. */
  const complete = (run: Run<P>): void => {
    try {
      run.handle?.cancel(false);
    } catch (error) {
      console.error('[router] cancelling a transition failed', error);
    }
    finish(run);
  };

  const start = (run: Run<P>, fromCurrent: boolean, instant: boolean): void => {
    running = run;
    setTransitioning(run.kind);
    if (instant || !driver) {
      finish(run);
      return;
    }
    schedule(() => {
      if (run.done) return;
      let handle: TransitionHandle;
      try {
        const shared = fromCurrent ? null : resolveShared(run);
        handle = driver({
          kind: run.kind,
          direction: run.direction,
          entering: run.entering?.element ?? null,
          leaving: run.leaving.map((e) => e.element).filter(isElement),
          revealed: run.revealed?.element ?? null,
          shared,
          layer,
          fromCurrent,
        });
      } catch (error) {
        // A broken animation must never leave the router "running" forever.
        console.error('[router] transition driver failed', error);
        finish(run);
        return;
      }
      attach(run, handle);
    });
  };

  /** Follows a driver handle: finish on settle, force-finish after the watchdog. */
  const attach = (run: Run<P>, handle: TransitionHandle): void => {
    run.handle = handle;
    if (watchdogMs > 0) {
      run.watchdog = setTimeout(() => {
        if (run.done) return;
        console.error('[router] transition did not settle; completing it');
        complete(run);
      }, watchdogMs);
    }
    let settled: PromiseLike<unknown>;
    try {
      settled = Promise.resolve(handle.done);
    } catch {
      settled = Promise.resolve();
    }
    void settled.then(
      () => {
        finish(run);
      },
      () => {
        finish(run);
      },
    );
  };

  const resolveShared = (run: Run<P>): ResolvedSharedElement | null => {
    if (run.direction === 'forward') {
      const entry = run.entering;
      const spec = entry?.shared;
      if (!entry || !spec) return null;
      const target = entry.targets.get(spec.name);
      const source = target ? resolveSource(spec.source, run) : null;
      if (!target || !source) return null;
      return {
        source: source.element,
        target: target.element,
        sourceRadius: spec.radius,
        targetRadius: target.radius,
        sourceIsProxy: source.proxy,
        mode: spec.mode ?? 'stretch',
      };
    }
    const entry = run.leaving[0];
    const spec = entry?.shared;
    if (!entry || !spec) return null;
    const target = entry.targets.get(spec.name);
    const source = target ? resolveSource(spec.source, run) : null;
    if (!target || !source || !isLaidOut(target.element)) return null;
    return {
      source: source.element,
      target: target.element,
      sourceRadius: spec.radius,
      targetRadius: target.radius,
      sourceIsProxy: source.proxy,
      mode: spec.mode ?? 'stretch',
    };
  };

  const navigateForward = (
    kind: 'push' | 'replace' | 'reset',
    screen: keyof P,
    params: P[keyof P] | undefined,
    navigate: NavigateOptions | undefined,
  ): boolean => {
    if (running) {
      // The same screen again (double OK on one tile, a double click): ignored.
      // Anything else – e.g. "Play" on the page that is still flying in – jumps
      // the running transition to its end and goes on at once.
      if (
        running.direction === 'forward' &&
        kind !== 'reset' &&
        sameTarget(running.entering, screen, params)
      ) {
        return false;
      }
      complete(running);
    }
    const previousStack = untrack(stack);
    const previousTop = previousStack[previousStack.length - 1];
    const entry = makeEntry(screen, params, navigate);
    const instant = entry.instant || previousTop === undefined;
    entry.pendingEnter = !instant;

    let nextStack: InternalEntry<P>[];
    let leaving: InternalEntry<P>[] = [];
    let discard: InternalEntry<P>[] = [];
    if (kind === 'push') {
      nextStack = [...previousStack, entry];
      if (nextStack.length > maxDepth) {
        // Keep the root; drop the oldest screens above it.
        const excess = nextStack.length - maxDepth;
        discard = nextStack.slice(1, 1 + excess);
        nextStack = [...nextStack.slice(0, 1), ...nextStack.slice(1 + excess)];
      }
    } else if (kind === 'replace') {
      nextStack = [...previousStack.slice(0, -1), entry];
      leaving = previousTop ? [previousTop] : [];
    } else {
      nextStack = [entry];
      leaving = previousTop ? [previousTop] : [];
      discard = previousStack.slice(0, -1);
    }

    const run: Run<P> = {
      kind,
      direction: 'forward',
      entering: entry,
      leaving,
      revealed: null,
      handle: null,
      done: false,
      proxies: [],
    };
    batch(() => {
      if (previousTop) setPhase(previousTop, kind === 'push' ? 'covered' : 'leaving');
      for (const e of discard) setPhase(e, 'leaving');
      dispose(discard);
      setStack(nextStack);
      setRendered((list) => [...list.filter((e) => !e.disposed), entry]);
    });
    start(run, false, instant);
    return true;
  };

  const pop = (): boolean => {
    let fromCurrent = false;
    let interrupted: Run<P> | null = null;
    let reverse: (() => TransitionHandle | null) | null = null;
    if (running) {
      if (running.direction === 'forward') {
        // Reverse the incoming screen from where it is now.
        interrupted = running;
        const handle = running.handle;
        if (handle?.reverse) reverse = () => handle.reverse?.() ?? null;
        else safeCancel(handle, true);
        fromCurrent = true;
        running.done = true;
        clearTimeout(running.watchdog);
        running = null;
      } else {
        complete(running);
      }
    }
    const s = untrack(stack);
    const leavingEntry = s[s.length - 1];
    const revealed = s[s.length - 2];
    if (!leavingEntry || !revealed) {
      if (interrupted) {
        if (reverse) safeCancel(interrupted.handle, false);
        finishInterrupted(interrupted);
      }
      return false;
    }
    const run: Run<P> = {
      kind: 'pop',
      direction: 'back',
      entering: null,
      leaving: [leavingEntry],
      revealed,
      handle: null,
      done: false,
      // The shared clone may still fly back to a rect stand-in: keep it until the end.
      proxies: interrupted && reverse ? interrupted.proxies : [],
    };
    if (interrupted && !reverse) for (const proxy of interrupted.proxies) proxy.remove();
    batch(() => {
      if (interrupted) {
        // Screens the interrupted forward transition was replacing are gone for good.
        dispose(interrupted.leaving);
        leavingEntry.pendingEnter = false;
      }
      setPhase(leavingEntry, 'leaving');
      setStack(s.slice(0, -1));
      revealed.setPresence('shown');
      setPhase(revealed, 'active');
    });
    if (reverse && !leavingEntry.instant) {
      running = run;
      setTransitioning(run.kind);
      let handle: TransitionHandle | null = null;
      try {
        handle = reverse();
      } catch (error) {
        console.error('[router] reversing a transition failed', error);
      }
      if (handle) {
        attach(run, handle);
        return true;
      }
      running = null;
      safeCancel(interrupted?.handle ?? null, true);
    } else if (reverse) {
      safeCancel(interrupted?.handle ?? null, true);
    }
    start(run, fromCurrent, leavingEntry.instant);
    return true;
  };

  const finishInterrupted = (run: Run<P>): void => {
    run.done = false;
    finish(run);
  };

  const router: RouterInternals<P> = {
    push: (screen, ...args) => navigateForward('push', screen, args[0], args[1]),
    replace: (screen, ...args) => navigateForward('replace', screen, args[0], args[1]),
    reset: (screen, ...args) => {
      navigateForward('reset', screen, args[0], args[1]);
    },
    pop,
    back: () => {
      if (running?.direction === 'back' && untrack(stack).length <= 1) return true;
      if (pop()) return true;
      options.onExitRequest?.();
      return true;
    },
    current: () => {
      const s = stack();
      return s[s.length - 1];
    },
    stack,
    transitioning,
    canGoBack: () => stack().length > 1,
    rendered,
    attachElement: (entry, element) => {
      entry.element = element;
      if (entry.pendingEnter) element.style.opacity = '0';
    },
    attachLayer: (element) => {
      layer = element;
    },
    registerTarget: (entry, name, target) => {
      if (target) entry.targets.set(name, target);
      else entry.targets.delete(name);
    },
    settle: () => {
      if (running) complete(running);
    },
    canSelect: (entry) =>
      selectGuardMs <= 0 ||
      (untrack(entry.phase) === 'active' && now() - entry.activeSince >= selectGuardMs),
  };

  if (options.initial)
    navigateForward('reset', options.initial.screen, options.initial.params, undefined);
  return router;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function runHooks(hooks: Set<() => void>): void {
  for (const hook of [...hooks]) {
    try {
      hook();
    } catch (error) {
      console.error('[router] screen lifecycle hook failed', error);
    }
  }
}

function safeCancel(handle: TransitionHandle | null, holdCurrent: boolean): void {
  try {
    handle?.cancel(holdCurrent);
  } catch (error) {
    console.error('[router] cancelling a transition failed', error);
  }
}

/** Same screen with shallow-equal params (a repeated request for what is already opening). */
function sameTarget<P extends ScreenParamsMap>(
  entry: InternalEntry<P> | null,
  screen: keyof P,
  params: P[keyof P] | undefined,
): boolean {
  if (entry?.screen !== screen) return false;
  const a: unknown = entry.params;
  const b: unknown = params;
  if (Object.is(a, b)) return true;
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isElement(el: HTMLElement | null): el is HTMLElement {
  return el !== null;
}

function isLaidOut(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function resolveSource(
  ref: SharedElementSourceRef,
  run: { proxies: HTMLElement[] },
): { element: HTMLElement; proxy: boolean } | null {
  let value: HTMLElement | ClientRect | null;
  if (typeof ref === 'function') {
    try {
      value = ref();
    } catch {
      value = null;
    }
  } else {
    value = ref;
  }
  if (!value) return null;
  if (isHtmlElement(value)) return isLaidOut(value) ? { element: value, proxy: false } : null;
  if (!(value.width > 0 && value.height > 0) || typeof document === 'undefined') return null;
  // A rect: an invisible fixed-position stand-in with exactly that client rect.
  const proxy = document.createElement('div');
  const s = proxy.style;
  s.position = 'fixed';
  s.left = `${value.left}px`;
  s.top = `${value.top}px`;
  s.width = `${value.width}px`;
  s.height = `${value.height}px`;
  s.pointerEvents = 'none';
  s.visibility = 'hidden';
  proxy.setAttribute('aria-hidden', 'true');
  document.body.appendChild(proxy);
  run.proxies.push(proxy);
  return { element: proxy, proxy: true };
}

function isHtmlElement(value: HTMLElement | ClientRect): value is HTMLElement {
  return typeof (value as HTMLElement).getBoundingClientRect === 'function';
}
