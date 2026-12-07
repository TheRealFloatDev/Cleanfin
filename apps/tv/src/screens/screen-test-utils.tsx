/**
 * Test helpers for the screen tests (only imported by *.test.tsx, never part
 * of the app bundle): starts the real app (router, focus, layers, i18n) on a
 * jsdom stage and drives it with key presses.
 */
import { createProfileStore, type Profile } from '@cleanfin/core';
import { compareDomOrder, createFocusManager, type FocusManager } from '@cleanfin/focus';
import { createLocalStorage } from '@cleanfin/platform';
import { render } from 'solid-js/web';
import { App } from '../App';
import { bootstrap, type AppServices } from '../bootstrap';

export interface Harness {
  readonly services: AppServices;
  readonly manager: FocusManager;
  readonly host: HTMLElement;
  dispose(): void;
}

let current: Harness | undefined;

/**
 * Lets promises, microtasks, zero timeouts and one animation frame run (the
 * focus engine allows one D-pad move per frame and queues the rest).
 */
export async function settle(rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  await new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve(undefined);
    });
  });
}

/** Presses a key and waits until the app has handled it. */
export async function step(key: string): Promise<void> {
  press(key);
  await settle();
}

export async function startApp(
  options: {
    profiles?: readonly Profile[];
    active?: string;
    selectGuardMs?: number;
    /** Extra entries in the platform storage before the app starts. */
    storage?: Readonly<Record<string, string>>;
  } = {},
): Promise<Harness> {
  localStorage.clear();
  if (options.storage) {
    const storage = createLocalStorage(window);
    for (const [key, value] of Object.entries(options.storage)) storage.set(key, value);
  }
  if (options.profiles?.length) {
    const store = createProfileStore(createLocalStorage(window));
    for (const p of options.profiles) store.saveProfile(p);
    if (options.active) store.setActiveProfile(options.active);
  }
  const services = await bootstrap({ window });
  const manager = createFocusManager({ compareOrder: compareDomOrder });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const disposeRender = render(
    () => (
      <App
        services={services}
        focusManager={manager}
        routerOptions={{
          schedule: (cb) => {
            cb();
          },
          // Screen tests press OK right after navigating; the double-OK guard
          // has its own tests (router, App).
          selectGuardMs: options.selectGuardMs ?? 0,
        }}
      />
    ),
    host,
  );
  const harness: Harness = {
    services,
    manager,
    host,
    dispose: () => {
      disposeRender();
      host.remove();
      (services.platform as { dispose?: () => void }).dispose?.();
    },
  };
  current = harness;
  await settle();
  return harness;
}

/** Disposes the app started last (call in `afterEach`). */
export function stopApp(): void {
  current?.dispose();
  current = undefined;
  document.body.innerHTML = '';
  localStorage.clear();
}

export function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
}

/** Holds a key (long OK is 500 ms or more), then releases it. */
export async function hold(key: string, ms = 600): Promise<void> {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
  await settle();
}

/** Types on a "physical" keyboard (the on-screen keyboard takes printable keys). */
export function typeText(text: string): void {
  for (const key of Array.from(text)) press(key);
}

export function topScreen(host: HTMLElement): string | null {
  const screens = host.querySelectorAll('.cf-screen:not(.cf-screen--inactive)');
  return screens[screens.length - 1]?.getAttribute('data-screen') ?? null;
}

export function focusedText(host: HTMLElement): string {
  const el = host.ownerDocument.querySelector('[data-focused]');
  if (!el) return '';
  // Controls render their label twice (content and fill layer): read one.
  const label = el.querySelector('.cf-control__label, .cf-menu__label');
  return (
    el.getAttribute('data-testid') ??
    el.getAttribute('data-key') ??
    label?.textContent ??
    el.textContent
  );
}

export function byTestId(host: HTMLElement, id: string): HTMLElement | null {
  return host.ownerDocument.querySelector(`[data-testid="${id}"]`);
}

/** A promise with its resolvers, for controlling mocked core calls. */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
