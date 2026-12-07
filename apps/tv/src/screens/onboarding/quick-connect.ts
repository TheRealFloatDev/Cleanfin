import {
  isAbortError,
  QuickConnectDisabledError,
  QuickConnectExpiredError,
  startQuickConnect,
  type ApiClient,
  type AuthResult,
  type QuickConnectPollOptions,
  type QuickConnectSession,
} from '@cleanfin/core';
import { createSignal, type Accessor } from 'solid-js';

export type QuickConnectState =
  /** Requesting a code (first one, or a replacement). */
  | { readonly kind: 'starting'; readonly renewed: boolean }
  /** Code shown, polling for the approval. `renewed`: the previous code expired. */
  | { readonly kind: 'waiting'; readonly code: string; readonly renewed: boolean }
  /** Polling stopped (screen covered); `code` is kept for the resume. */
  | { readonly kind: 'paused'; readonly code: string | null; readonly renewed: boolean }
  | { readonly kind: 'authorized' }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'error'; readonly error: unknown };

export interface QuickConnectController {
  readonly state: Accessor<QuickConnectState>;
  /** Shows a code (keeps the current one if it is still valid) and polls. */
  start(): void;
  /** Aborts polling and any request in flight; `start()` resumes. */
  stop(): void;
}

export interface QuickConnectOptions {
  readonly api: ApiClient;
  readonly onAuthorized: (auth: AuthResult) => void;
  /** Quick Connect turned out to be off on the server. */
  readonly onDisabled?: () => void;
  /** Polling tuning (tests). */
  readonly poll?: Omit<QuickConnectPollOptions, 'signal'>;
}

/**
 * Quick Connect as a small state machine: request a code, poll until it is
 * approved, replace an expired code automatically, stop cleanly (abort) when
 * the screen is covered or left. Only the code is exposed – the secret stays
 * in the core session object and is never logged.
 */
export function createQuickConnect(options: QuickConnectOptions): QuickConnectController {
  const [state, setState] = createSignal<QuickConnectState>({ kind: 'starting', renewed: false });
  let session: QuickConnectSession | null = null;
  let controller: AbortController | null = null;
  let renewed = false;

  const run = async (signal: AbortSignal): Promise<void> => {
    for (;;) {
      if (!session) {
        setState({ kind: 'starting', renewed });
        session = await startQuickConnect(options.api, { signal });
        if (signal.aborted) return;
      }
      setState({ kind: 'waiting', code: session.code, renewed });
      try {
        const auth = await session.waitForAuthorization({ ...options.poll, signal });
        session = null;
        setState({ kind: 'authorized' });
        options.onAuthorized(auth);
        return;
      } catch (error) {
        if (!(error instanceof QuickConnectExpiredError)) throw error;
        // The code ran out: fetch a fresh one right away.
        session = null;
        renewed = true;
      }
    }
  };

  const stop = (): void => {
    if (!controller) return;
    controller.abort();
    controller = null;
    const current = state();
    if (current.kind === 'waiting' || current.kind === 'starting') {
      setState({ kind: 'paused', code: session?.code ?? null, renewed });
    }
  };

  const start = (): void => {
    const current = state().kind;
    if (controller || current === 'authorized' || current === 'disabled') return;
    const own = new AbortController();
    controller = own;
    run(own.signal).then(
      () => {
        if (controller === own) controller = null;
      },
      (error: unknown) => {
        if (controller !== own) return; // stopped meanwhile
        controller = null;
        if (isAbortError(error)) return;
        if (error instanceof QuickConnectDisabledError) {
          setState({ kind: 'disabled' });
          options.onDisabled?.();
          return;
        }
        setState({ kind: 'error', error });
      },
    );
  };

  return { state, start, stop };
}
