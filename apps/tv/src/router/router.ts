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
}

/** The router plus internals for `RouterView` and the screen hooks. */
export interface RouterInternals<P extends ScreenParamsMap> extends Router<P> {
  /** Mounted screens: the stack plus screens still animating out (render order). */
  readonly rendered: Accessor<readonly InternalEntry<P>[]>;
  attachElement(entry: InternalEntry<P>, element: HTMLElement): void;
  attachLayer(element: HTMLElement | null): void;
  registerTarget(entry: InternalEntry<P>, name: string, target: SharedTarget | null): void;
  /** Completes any running transition at once (tests, teardown). */
  settle(): void;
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
}

const DEFAULT_MAX_DEPTH = 8;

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
      disposed: false,
    };
  };

  /** Phase change plus lifecycle hooks (activate/deactivate). */
  const setPhase = (entry: InternalEntry<P>, phase: ScreenPhase): void => {
    const previous = untrack(entry.phase);
    if (previous === phase) return;
    entry.setPhase(phase);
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
    run.handle?.cancel(false);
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
      const shared = fromCurrent ? null : resolveShared(run);
      const handle = driver({
        kind: run.kind,
        direction: run.direction,
        entering: run.entering?.element ?? null,
        leaving: run.leaving.map((e) => e.element).filter(isElement),
        revealed: run.revealed?.element ?? null,
        shared,
        layer,
        fromCurrent,
      });
      run.handle = handle;
      void Promise.resolve(handle.done).then(
        () => {
          finish(run);
        },
        () => {
          finish(run);
        },
      );
    });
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
      if (running.direction === 'forward' && kind !== 'reset') return false;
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
    if (running) {
      if (running.direction === 'forward') {
        // Reverse the incoming screen from where it is now.
        interrupted = running;
        running.handle?.cancel(true);
        fromCurrent = true;
        running.done = true;
        running = null;
        for (const proxy of interrupted.proxies) proxy.remove();
      } else {
        complete(running);
      }
    }
    const s = untrack(stack);
    const leavingEntry = s[s.length - 1];
    const revealed = s[s.length - 2];
    if (!leavingEntry || !revealed) {
      if (interrupted) finishInterrupted(interrupted);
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
      proxies: [],
    };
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
