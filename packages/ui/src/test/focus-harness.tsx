/**
 * Test harness (not exported): mounts UI inside a `FocusProvider` with a
 * deterministic key map and synchronous frame scheduling.
 */
import {
  createFocusManager,
  FocusProvider,
  type FocusManager,
  type InputAction,
} from '@cleanfin/focus';
import type { JSX } from 'solid-js';
import { render } from 'solid-js/web';

const KEYS: Record<string, InputAction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Enter: 'select',
  Escape: 'back',
  Backspace: 'back',
};

export interface Harness {
  fm: FocusManager;
  host: HTMLElement;
  dispose: () => void;
}

export function mountWithFocus(ui: () => JSX.Element, fm = createFocusManager()): Harness {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <FocusProvider
        manager={fm}
        mapKey={(e) => KEYS[e.key] ?? null}
        input={{
          requestFrame: (cb) => {
            queueMicrotask(cb);
          },
        }}
      >
        {ui()}
      </FocusProvider>
    ),
    host,
  );
  return {
    fm,
    host,
    dispose: () => {
      dispose();
      host.remove();
    },
  };
}

/** Narrow away `null`/`undefined` (fails the test otherwise). */
export function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`${what} missing`);
  return value;
}

/** Press and release a key on the document (as the remote does). */
export function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
}

/**
 * Press a key `n` times, letting deferred focus resolution (items revealed by
 * a virtualized collection) settle after each press – like a real key repeat.
 */
export async function pressN(key: string, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    press(key);
    await tick();
  }
}

/** Lets microtasks and zero-delay timers run. */
export const tick = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

export const focusedElement = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-focused]');
