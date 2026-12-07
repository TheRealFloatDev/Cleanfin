import {
  compareDomOrder,
  createFocusable,
  createFocusManager,
  FocusProvider,
  getElement,
  type FocusManager,
  type InputAction,
} from '@cleanfin/focus';
import type { JSX } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  onScreenActivate,
  onScreenDeactivate,
  RouterProvider,
  useRouter,
  useSharedElementTarget,
} from './context';
import {
  createRouter,
  SELECT_GUARD_MS,
  type RouterInternals,
  type TransitionContext,
  type TransitionDriver,
} from './router';
import { RouterView, type ScreenRegistry } from './RouterView';

interface TestParams {
  a: undefined;
  b: { readonly n: number } | undefined;
  c: undefined;
}

// ---- manual transition driver ---------------------------------------------

interface ManualRun {
  readonly ctx: TransitionContext;
  cancelled: 'hold' | 'jump' | null;
  finish(): void;
}

function manualDriver(): { driver: TransitionDriver; runs: ManualRun[] } {
  const runs: ManualRun[] = [];
  const driver: TransitionDriver = (ctx) => {
    let resolve: () => void = () => undefined;
    const done = new Promise<void>((r) => {
      resolve = r;
    });
    const run: ManualRun = {
      ctx,
      cancelled: null,
      finish: () => {
        resolve();
      },
    };
    runs.push(run);
    return {
      done,
      cancel: (hold) => {
        run.cancelled = hold ? 'hold' : 'jump';
        resolve();
      },
    };
  };
  return { driver, runs };
}

/** Lets microtasks (focus resolution, promise callbacks) run. */
const tick = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

// ---- test screens -----------------------------------------------------------

const hooks: string[] = [];
let sourceTile: HTMLElement | null = null;

function Button(props: { id: string; onSelect?: () => void }): JSX.Element {
  const f = createFocusable({
    // eslint-disable-next-line solid/reactivity -- static in tests
    id: props.id,
    onSelect: () => props.onSelect?.(),
  });
  return <div ref={f.ref} data-testid={props.id} />;
}

function ScreenA(): JSX.Element {
  const router = useRouter<TestParams>();
  onScreenActivate(() => hooks.push('a:activate'));
  onScreenDeactivate(() => hooks.push('a:deactivate'));
  return (
    <div>
      <div
        ref={(el) => {
          sourceTile = el;
        }}
        data-testid="a-tile"
      />
      <Button id="a1" onSelect={() => router.push('b', { n: 1 })} />
      <Button
        id="a2"
        onSelect={() =>
          router.push('b', { n: 2 }, { sharedElement: { name: 'hero', source: () => sourceTile } })
        }
      />
    </div>
  );
}

function ScreenB(props: { params: TestParams['b'] }): JSX.Element {
  const router = useRouter<TestParams>();
  const hero = useSharedElementTarget('hero', { radius: 4 });
  // eslint-disable-next-line solid/reactivity -- params never change for a stack entry
  const n = String(props.params?.n ?? 0);
  onScreenActivate(() => hooks.push(`b${n}:activate`));
  onScreenDeactivate(() => hooks.push(`b${n}:deactivate`));
  return (
    <div>
      <div ref={hero} data-testid="b-hero" />
      <Button id={`b-${String(props.params?.n ?? 0)}`} onSelect={() => router.push('c')} />
    </div>
  );
}

function ScreenC(): JSX.Element {
  return <Button id="c1" />;
}

const screens: ScreenRegistry<TestParams> = { a: ScreenA, b: ScreenB, c: ScreenC };

const mapKey = (e: KeyboardEvent): InputAction | null =>
  (({ Enter: 'select', Escape: 'back', ArrowDown: 'down', ArrowUp: 'up' })[e.key] as
    InputAction | undefined) ?? null;

// ---- harness ---------------------------------------------------------------

let dispose: (() => void) | undefined;
/** Manual clock for the select guard. */
const clock = { now: 0 };

interface Harness {
  router: RouterInternals<TestParams>;
  manager: FocusManager;
  runs: ManualRun[];
  host: HTMLElement;
  onExit: ReturnType<typeof vi.fn>;
  /** Pending `schedule` callbacks (manual frame scheduling). */
  frames: (() => void)[];
  flushFrames: () => void;
}

function mount(
  options: {
    maxDepth?: number;
    manualFrames?: boolean;
    instant?: boolean;
    driver?: TransitionDriver;
    watchdogMs?: number;
    /** Double-OK guard; default off (most tests press OK right after a push). */
    selectGuardMs?: number;
  } = {},
): Harness {
  const manual = manualDriver();
  const runs = manual.runs;
  const driver = options.driver ?? manual.driver;
  const frames: (() => void)[] = [];
  const onExit = vi.fn();
  const router = createRouter<TestParams>({
    initial: { screen: 'a' },
    maxDepth: options.maxDepth,
    driver: options.instant ? undefined : driver,
    schedule: options.manualFrames
      ? (cb) => {
          frames.push(cb);
        }
      : (cb) => {
          cb();
        },
    onExitRequest: onExit,
    watchdogMs: options.watchdogMs,
    selectGuardMs: options.selectGuardMs ?? 0,
    now: () => clock.now,
  });
  const manager = createFocusManager({ compareOrder: compareDomOrder });
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(
    () => (
      <FocusProvider
        manager={manager}
        mapKey={mapKey}
        input={{
          requestFrame: (cb) => {
            queueMicrotask(cb);
          },
          onUnhandledBack: () => router.back(),
        }}
        pointer={false}
      >
        <RouterProvider router={router}>
          <RouterView router={router} screens={screens} />
        </RouterProvider>
      </FocusProvider>
    ),
    host,
  );
  return {
    router,
    manager,
    runs,
    host,
    onExit,
    frames,
    flushFrames: () => {
      for (const cb of frames.splice(0)) cb();
    },
  };
}

function key(k: string, type: 'keydown' | 'keyup' = 'keydown'): void {
  document.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));
}

function press(k: string): void {
  key(k, 'keydown');
  key(k, 'keyup');
}

const names = (router: RouterInternals<TestParams>): string[] =>
  router.stack().map((e) => e.screen);

const focusedId = (manager: FocusManager): string | null => {
  const node = manager.focused.get();
  const el = node ? getElement(node) : undefined;
  return el?.getAttribute('data-testid') ?? null;
};

const screensInDom = (host: HTMLElement): string[] =>
  Array.from(host.querySelectorAll('.cf-screen')).map((el) => el.getAttribute('data-screen') ?? '');

beforeEach(() => {
  clock.now = 0;
  hooks.length = 0;
  sourceTile = null;
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

// ---- tests -----------------------------------------------------------------

describe('router stack', () => {
  it('pushes, pops, replaces and resets', async () => {
    const { router } = mount({ instant: true });
    expect(names(router)).toEqual(['a']);
    expect(router.canGoBack()).toBe(false);

    expect(router.push('b', { n: 1 })).toBe(true);
    expect(router.push('c')).toBe(true);
    expect(names(router)).toEqual(['a', 'b', 'c']);
    expect(router.current()?.screen).toBe('c');

    expect(router.replace('b', { n: 2 })).toBe(true);
    expect(names(router)).toEqual(['a', 'b', 'b']);
    expect(router.current()?.params).toEqual({ n: 2 });

    expect(router.pop()).toBe(true);
    expect(names(router)).toEqual(['a', 'b']);

    router.reset('c');
    expect(names(router)).toEqual(['c']);
    expect(router.pop()).toBe(false);
    await tick();
  });

  it('keeps screens mounted: top shown, the one below hidden, deeper ones parked', () => {
    const { router, host } = mount({ instant: true });
    router.push('b', { n: 1 });
    router.push('c');
    const [a, b, c] = router.stack();
    expect(a?.presence()).toBe('parked');
    expect(b?.presence()).toBe('hidden');
    expect(c?.presence()).toBe('shown');
    expect(a?.phase()).toBe('covered');
    expect(c?.phase()).toBe('active');
    const els = host.querySelectorAll('.cf-screen');
    expect(els).toHaveLength(3);
    expect(els[0]?.classList.contains('cf-screen--parked')).toBe(true);
    expect(els[1]?.classList.contains('cf-screen--hidden')).toBe(true);
    expect(els[2]?.classList.contains('cf-screen--hidden')).toBe(false);

    // The same DOM nodes come back on pop (nothing re-rendered).
    const bEl = els[1];
    router.pop();
    expect(host.querySelectorAll('.cf-screen')[1]).toBe(bEl);
    expect(router.stack()[1]?.presence()).toBe('shown');
    expect(router.stack()[0]?.presence()).toBe('hidden');
  });

  it('disposes the oldest screens above the root beyond maxDepth', () => {
    const { router, host } = mount({ instant: true, maxDepth: 3 });
    router.push('b', { n: 1 });
    router.push('b', { n: 2 });
    router.push('b', { n: 3 });
    expect(router.stack().map((e) => e.params)).toEqual([undefined, { n: 2 }, { n: 3 }]);
    expect(screensInDom(host)).toEqual(['a', 'b', 'b']);
    router.pop();
    router.pop();
    expect(names(router)).toEqual(['a']);
  });
});

describe('router focus', () => {
  it('activates the top scope and restores focus on pop', async () => {
    const { router, manager } = mount({ instant: true });
    await tick();
    expect(focusedId(manager)).toBe('a1');
    press('ArrowDown');
    await tick();
    expect(focusedId(manager)).toBe('a2');

    router.push('b', { n: 1 });
    await tick();
    expect(focusedId(manager)).toBe('b-1');

    router.pop();
    await tick();
    expect(focusedId(manager)).toBe('a2');
  });

  it('never moves focus into covered screens', async () => {
    const { router, manager } = mount({ instant: true });
    router.push('b', { n: 1 });
    await tick();
    press('ArrowUp');
    press('ArrowDown');
    await tick();
    expect(focusedId(manager)).toBe('b-1');
    expect(manager.focus('a1')).toBe(false);
  });

  it('pops with the back key and asks to exit on the root', async () => {
    const { router, onExit } = mount({ instant: true });
    router.push('b', { n: 1 });
    await tick();
    press('Escape');
    expect(names(router)).toEqual(['a']);
    await tick();
    press('Escape');
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(names(router)).toEqual(['a']);
  });
});

describe('screen lifecycle', () => {
  it('runs activate/deactivate hooks on push and return', async () => {
    const { router } = mount({ instant: true });
    await tick();
    expect(hooks).toEqual(['a:activate']);
    router.push('b', { n: 1 });
    await tick();
    expect(hooks).toEqual(['a:activate', 'a:deactivate', 'b1:activate']);
    router.pop();
    await tick();
    expect(hooks).toEqual([
      'a:activate',
      'a:deactivate',
      'b1:activate',
      'b1:deactivate',
      'a:activate',
    ]);
  });
});

describe('input during transitions', () => {
  it('ignores a repeated request for the screen that is opening (double OK on a tile)', async () => {
    const { router, runs } = mount();
    await tick();
    expect(router.push('b', { n: 1 })).toBe(true);
    expect(router.push('b', { n: 1 })).toBe(false); // same screen, equal params
    expect(router.replace('b', { n: 1 })).toBe(false);
    expect(names(router)).toEqual(['a', 'b']);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.cancelled).toBeNull(); // the running flight is left alone
    expect(router.transitioning()).toBe('push');
    runs[0]?.finish();
    await tick();
    expect(router.transitioning()).toBeNull();
    expect(router.push('c')).toBe(true);
  });

  it('ignores OK on an incoming screen the user cannot have seen yet (double OK)', async () => {
    const { router, runs, manager } = mount({ selectGuardMs: SELECT_GUARD_MS });
    clock.now = 10_000; // the start screen has long been visible
    await tick();
    press('Enter'); // a1 → push b
    await tick();
    expect(router.transitioning()).toBe('push');
    expect(focusedId(manager)).toBe('b-1');
    clock.now += 150;
    press('Enter'); // the quick second OK of a double press: swallowed
    await tick();
    expect(names(router)).toEqual(['a', 'b']);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.cancelled).toBeNull(); // the flight goes on undisturbed
    clock.now += SELECT_GUARD_MS - 150 - 1;
    press('Enter');
    await tick();
    expect(names(router)).toEqual(['a', 'b']);
  });

  it('lets D-pad movement reach an incoming screen at once', async () => {
    const { router, manager } = mount({ selectGuardMs: SELECT_GUARD_MS });
    clock.now = 10_000;
    await tick();
    press('Enter');
    await tick();
    expect(router.transitioning()).toBe('push');
    // b has a single button; moving is allowed (handled, no select fired).
    press('ArrowDown');
    await tick();
    expect(focusedId(manager)).toBe('b-1');
    expect(names(router)).toEqual(['a', 'b']);
  });

  it('acts on a deliberate OK on the incoming screen (fast-forwards the push)', async () => {
    const { router, runs, manager, host } = mount({ selectGuardMs: SELECT_GUARD_MS });
    clock.now = 10_000;
    await tick();
    press('Enter'); // a1 → push b
    await tick();
    expect(router.transitioning()).toBe('push');
    expect(focusedId(manager)).toBe('b-1');
    clock.now += SELECT_GUARD_MS; // OK → glance → OK on "Play" while b still flies in (slow TV)
    press('Enter');
    await tick();
    expect(runs[0]?.cancelled).toBe('jump'); // b jumped to its end state
    expect(names(router)).toEqual(['a', 'b', 'c']);
    expect(runs).toHaveLength(2);
    expect(runs[1]?.ctx.entering?.getAttribute('data-screen')).toBe('c');
    const b = host.querySelector<HTMLElement>('[data-screen="b"]');
    expect(b?.style.opacity).toBe(''); // not left half-transparent
    clock.now += SELECT_GUARD_MS;
    press('Enter'); // c1 has no action: nothing more is pushed
    await tick();
    expect(names(router)).toEqual(['a', 'b', 'c']);
    runs[1]?.finish();
    await tick();
    expect(router.transitioning()).toBeNull();
    expect(focusedId(manager)).toBe('c1');
  });

  it('never counts a held OK (OS key repeat) as a second select', async () => {
    const { router } = mount({ selectGuardMs: SELECT_GUARD_MS });
    clock.now = 10_000;
    await tick();
    key('Enter', 'keydown');
    for (let i = 0; i < 5; i++) {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          repeat: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
    key('Enter', 'keyup');
    await tick();
    clock.now += 1000;
    await tick();
    expect(names(router)).toEqual(['a', 'b']);
  });

  it('guards a screen revealed by Back the same way', async () => {
    const { router } = mount({ selectGuardMs: SELECT_GUARD_MS });
    clock.now = 10_000;
    await tick();
    router.push('b', { n: 1 });
    router.settle();
    clock.now += 1000;
    router.pop();
    router.settle();
    await tick();
    press('Enter');
    await tick();
    expect(names(router)).toEqual(['a']);
    clock.now += SELECT_GUARD_MS;
    press('Enter');
    await tick();
    expect(names(router)).toEqual(['a', 'b']);
  });

  it('fast-forwards a push that has not even started its animation', async () => {
    const { router, runs, frames, flushFrames } = mount({ manualFrames: true });
    router.push('b', { n: 2 });
    expect(router.push('c')).toBe(true);
    expect(names(router)).toEqual(['a', 'b', 'c']);
    flushFrames();
    expect(frames).toHaveLength(0);
    // Only the second push animates; the first never started.
    expect(runs.map((r) => r.ctx.entering?.getAttribute('data-screen'))).toEqual(['c']);
    runs[0]?.finish();
    await tick();
    expect(router.transitioning()).toBeNull();
  });

  it('sends the incoming screen back from where it is when Back interrupts a push', async () => {
    const { router, runs, host } = mount();
    router.push('b', { n: 1 });
    expect(runs).toHaveLength(1);
    expect(router.pop()).toBe(true);
    expect(runs[0]?.cancelled).toBe('hold');
    expect(runs[1]?.ctx.direction).toBe('back');
    expect(runs[1]?.ctx.fromCurrent).toBe(true);
    expect(names(router)).toEqual(['a']);
    // The popped screen stays mounted until its exit animation finished.
    expect(screensInDom(host)).toEqual(['a', 'b']);
    runs[1]?.finish();
    await tick();
    expect(screensInDom(host)).toEqual(['a']);
    expect(router.transitioning()).toBeNull();
  });

  it('handles Back before the push animation even started', async () => {
    const { router, runs, frames, flushFrames, host } = mount({ manualFrames: true });
    router.push('b', { n: 1 });
    const b = host.querySelector<HTMLElement>('[data-screen="b"]');
    expect(b?.style.opacity).toBe('0'); // kept invisible until the first frame
    router.pop();
    expect(frames).toHaveLength(2);
    flushFrames();
    expect(runs).toHaveLength(1); // the cancelled push never ran
    expect(runs[0]?.ctx.direction).toBe('back');
    runs[0]?.finish();
    await tick();
    expect(screensInDom(host)).toEqual(['a']);
  });

  it('completes a running pop at once when Back is pressed again', async () => {
    const { router, runs } = mount();
    router.push('b', { n: 1 });
    runs[0]?.finish();
    await tick();
    router.push('c');
    runs[1]?.finish();
    await tick();
    router.pop();
    expect(runs[2]?.ctx.direction).toBe('back');
    router.pop();
    expect(runs[2]?.cancelled).toBe('jump');
    expect(runs[3]?.ctx.direction).toBe('back');
    expect(names(router)).toEqual(['a']);
  });

  it('swallows Back while popping to the root instead of asking to exit', async () => {
    const { router, runs, onExit } = mount();
    router.push('b', { n: 1 });
    runs[0]?.finish();
    await tick();
    expect(router.back()).toBe(true); // pop to root, animating
    expect(router.back()).toBe(true); // swallowed
    expect(onExit).not.toHaveBeenCalled();
    expect(names(router)).toEqual(['a']);
  });

  it('never ignores reset (state changes win over running transitions)', async () => {
    const { router, runs, host } = mount();
    router.push('b', { n: 1 });
    router.reset('c');
    expect(runs[0]?.cancelled).toBe('jump');
    expect(names(router)).toEqual(['c']);
    runs[1]?.finish();
    await tick();
    expect(screensInDom(host)).toEqual(['c']);
  });
});

describe('shared elements', () => {
  it('passes source and registered target to the driver, reversed on pop', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const { router, runs, host } = mount();
    await tick();
    const tile = host.querySelector<HTMLElement>('[data-testid="a-tile"]');
    router.push('b', { n: 2 }, { sharedElement: { name: 'hero', source: () => tile, radius: 12 } });
    const hero = host.querySelector('[data-testid="b-hero"]');
    expect(runs[0]?.ctx.shared).toMatchObject({
      source: tile,
      target: hero,
      sourceRadius: 12,
      targetRadius: 4,
    });
    runs[0]?.finish();
    await tick();
    router.pop();
    expect(runs[1]?.ctx.direction).toBe('back');
    expect(runs[1]?.ctx.shared).toMatchObject({ source: tile, target: hero });
  });

  it('accepts a client rect as source (flies the target picture)', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const { router, runs } = mount();
    router.push(
      'b',
      { n: 1 },
      {
        sharedElement: { name: 'hero', source: { left: 10, top: 20, width: 30, height: 40 } },
      },
    );
    const shared = runs[0]?.ctx.shared;
    expect(shared?.sourceIsProxy).toBe(true);
    expect(shared?.source.style.left).toBe('10px');
    runs[0]?.finish();
  });

  it('falls back to the plain transition when the source is gone', () => {
    const { router, runs } = mount();
    const detached = document.createElement('div');
    router.push('b', { n: 1 }, { sharedElement: { name: 'hero', source: detached } });
    expect(runs[0]?.ctx.shared).toBeNull();
  });
});

describe('robustness', () => {
  it('recovers when the transition driver throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let calls = 0;
    const driver: TransitionDriver = () => {
      calls++;
      if (calls === 1) throw new Error('animate() rejected a keyframe');
      return { done: Promise.resolve(), cancel: () => undefined };
    };
    const { router, host } = mount({ driver });
    expect(router.push('b', { n: 1 })).toBe(true);
    // The failed run is finished: the new screen is visible and settled.
    expect(router.transitioning()).toBeNull();
    expect(host.querySelector<HTMLElement>('[data-screen="b"]')?.style.opacity).toBe('');
    expect(router.push('c')).toBe(true);
    await tick();
    expect(names(router)).toEqual(['a', 'b', 'c']);
    expect(router.transitioning()).toBeNull();
  });

  it('completes a transition whose animation never settles (watchdog)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let cancelled: boolean | null = null;
    const driver: TransitionDriver = () => ({
      done: new Promise(() => undefined),
      cancel: (hold) => {
        cancelled = hold;
      },
    });
    const { router } = mount({ driver, watchdogMs: 20 });
    router.push('b', { n: 1 });
    expect(router.transitioning()).toBe('push');
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(cancelled).toBe(false);
    expect(router.transitioning()).toBeNull();
    expect(router.push('c')).toBe(true);
  });

  it('lets the driver reverse an interrupted push (shared flight flies back)', async () => {
    const reversed: TransitionContext[] = [];
    let finishBack: () => void = () => undefined;
    const driver: TransitionDriver = (ctx) => ({
      done: new Promise(() => undefined),
      cancel: () => undefined,
      reverse: () => {
        reversed.push(ctx);
        return {
          done: new Promise<void>((resolve) => {
            finishBack = resolve;
          }),
          cancel: () => undefined,
        };
      },
    });
    const { router, host } = mount({ driver });
    router.push('b', { n: 1 });
    expect(router.pop()).toBe(true);
    expect(reversed).toHaveLength(1);
    expect(reversed[0]?.direction).toBe('forward');
    expect(router.transitioning()).toBe('pop');
    expect(screensInDom(host)).toEqual(['a', 'b']);
    finishBack();
    await tick();
    expect(router.transitioning()).toBeNull();
    expect(screensInDom(host)).toEqual(['a']);
  });
});
