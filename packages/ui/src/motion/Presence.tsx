import {
  children,
  createEffect,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
  untrack,
  type JSX,
} from 'solid-js';
import type { MotionToken } from '../tokens/tokens';
import { animate, type MotionKeyframe } from './animate';

/** Default enter: fade in while rising 16 px. */
export const PRESENCE_ENTER: MotionKeyframe[] = [
  { opacity: 0, transform: 'translate3d(0, 16px, 0)' },
  { opacity: 1, transform: 'translate3d(0, 0, 0)' },
];
/** Default exit: fade out while sinking 8 px. */
export const PRESENCE_EXIT: MotionKeyframe[] = [
  { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  { opacity: 0, transform: 'translate3d(0, 8px, 0)' },
];

export interface PresenceProps {
  /** Show or hide the child. On `false` the child stays mounted until the exit animation ends. */
  when: boolean;
  /** One root element. */
  children: JSX.Element;
  enter?: MotionKeyframe[];
  exit?: MotionKeyframe[];
  /** Duration token for enter (default `screen`). */
  token?: MotionToken;
  /** Duration token for exit (default: `fade`). */
  exitToken?: MotionToken;
  /** Animate the very first mount too (default true). */
  appear?: boolean;
  /** Custom exit (overrides `exit` keyframes); the child unmounts when it settles. */
  onExit?: (el: HTMLElement) => Promise<unknown>;
  /** Custom enter (overrides `enter` keyframes). */
  onEnter?: (el: HTMLElement) => Promise<unknown>;
  /** Called after the child has been unmounted. */
  onExited?: () => void;
}

interface Running {
  cancel(holdCurrent?: boolean): void;
}

/**
 * Enter/exit presence for Solid: keeps the child mounted until its exit
 * animation has finished. Toggling back during the exit cancels it and
 * enters again from the current on-screen state.
 */
export function Presence(props: PresenceProps): JSX.Element {
  const [mounted, setMounted] = createSignal(untrack(() => props.when));
  let el: HTMLElement | undefined;
  let running: Running | undefined;
  let generation = 0;
  let firstMount = true;

  const stopRunning = (): void => {
    running?.cancel(true);
    running = undefined;
  };

  const runEnter = (interrupted: boolean): void => {
    const node = el;
    if (!node) return;
    stopRunning();
    if (props.onEnter) {
      void props.onEnter(node);
      return;
    }
    const frames = props.enter ?? PRESENCE_ENTER;
    const last = frames[frames.length - 1];
    const fromCurrent: MotionKeyframe[] =
      interrupted && last
        ? [
            {
              opacity: Number(node.style.opacity || '1'),
              transform: node.style.transform || 'none',
            },
            last,
          ]
        : frames;
    running = animate(node, fromCurrent, props.token ?? 'screen');
  };

  const runExit = (): void => {
    const node = el;
    const gen = ++generation;
    if (!node) {
      setMounted(false);
      return;
    }
    stopRunning();
    let done: Promise<unknown>;
    if (props.onExit) {
      done = props.onExit(node);
    } else {
      const handle = animate(node, props.exit ?? PRESENCE_EXIT, props.exitToken ?? 'fade');
      running = handle;
      done = handle;
    }
    void done.then(
      () => {
        finishExit(gen);
      },
      () => {
        finishExit(gen);
      },
    );
  };

  const finishExit = (gen: number): void => {
    if (gen !== generation) return; // re-entered meanwhile
    running = undefined;
    el = undefined;
    setMounted(false);
    props.onExited?.();
  };

  createEffect(
    on(
      () => props.when,
      (when) => {
        if (when) {
          generation++;
          if (mounted() && el) runEnter(true);
          else setMounted(true);
        } else if (mounted()) {
          runExit();
        }
      },
      { defer: true },
    ),
  );

  onCleanup(stopRunning);

  const onChildMount = (node: HTMLElement | undefined): void => {
    el = node;
    const animateIn = !firstMount || props.appear !== false;
    firstMount = false;
    if (node && animateIn) runEnter(false);
  };

  return (
    <Show when={mounted()}>
      <PresenceChild onMountElement={onChildMount}>{props.children}</PresenceChild>
    </Show>
  );
}

function PresenceChild(props: {
  children: JSX.Element;
  onMountElement: (el: HTMLElement | undefined) => void;
}): JSX.Element {
  const resolved = children(() => props.children);
  onMount(() => {
    const node = resolved.toArray().find((n): n is HTMLElement => n instanceof HTMLElement);
    props.onMountElement(node);
  });
  return <>{resolved()}</>;
}
