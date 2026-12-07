/**
 * Test helpers (fake globals). Only imported by *.test.ts files; tree-shaken
 * out of app bundles because nothing in index.ts re-exports it.
 */
import type { LunaBridge, LunaBridgeFactory } from './luna';
import type { MediaProbe } from './probe';

/**
 * A window-like object backed by the jsdom window (events, document, crypto)
 * with selected properties overridden. Property descriptors allow getters
 * that throw (e.g. blocked `localStorage`).
 */
export function fakeWindow(overrides: PropertyDescriptorMap = {}): Window {
  const base: PropertyDescriptorMap = {
    document: { value: document },
    navigator: { value: navigator },
    crypto: { value: crypto },
    localStorage: { value: localStorage },
    addEventListener: { value: window.addEventListener.bind(window) },
    removeEventListener: { value: window.removeEventListener.bind(window) },
    close: { value: () => undefined },
  };
  return Object.defineProperties({}, { ...base, ...overrides }) as Window;
}

/** Builds a fake key event; `target` defaults to the document body. */
export function keyEvent(
  init: { key?: string; keyCode?: number; ctrlKey?: boolean; target?: EventTarget | null } = {},
): KeyboardEvent {
  return { target: document.body, ...init } as unknown as KeyboardEvent;
}

/** Probe that answers `true` for exactly the given MIME types. */
export function fakeProbe(supported: readonly string[] = []): MediaProbe {
  const set = new Set(supported);
  return {
    canPlayType: (mime) => set.has(mime),
    isTypeSupported: () => false,
  };
}

export type LunaHandler = (params: Record<string, unknown>) => unknown;

/** A handler whose response is delivered after `delayMs` (via `setTimeout`). */
export interface DelayedLunaHandler {
  readonly delayMs: number;
  readonly handler: LunaHandler;
}

/**
 * Fake `PalmServiceBridge`: `handlers[uri]` returns the response object
 * (answered asynchronously), `'hang'` never answers, `{ delayMs, handler }`
 * answers after a timer, a thrown error makes `call()` throw.
 */
export function fakeBridgeFactory(
  handlers: Record<string, LunaHandler | DelayedLunaHandler | 'hang'>,
): {
  factory: LunaBridgeFactory;
  calls: { uri: string; params: Record<string, unknown> }[];
  cancelled: number;
} {
  const state = {
    calls: [] as { uri: string; params: Record<string, unknown> }[],
    cancelled: 0,
    factory: (() => {
      const bridge: LunaBridge = {
        onservicecallback: null,
        call(uri, payload) {
          const params = JSON.parse(payload) as Record<string, unknown>;
          state.calls.push({ uri, params });
          const entry = handlers[uri];
          if (entry === 'hang') return;
          const handler = typeof entry === 'object' ? entry.handler : entry;
          const response = handler
            ? handler(params)
            : { returnValue: false, errorCode: -1, errorText: 'Unknown method' };
          const deliver = (): void => {
            bridge.onservicecallback?.(
              typeof response === 'string' ? response : JSON.stringify(response),
            );
          };
          if (typeof entry === 'object') setTimeout(deliver, entry.delayMs);
          else queueMicrotask(deliver);
        },
        cancel() {
          state.cancelled++;
        },
      };
      return bridge;
    }) as LunaBridgeFactory,
  };
  return state;
}
