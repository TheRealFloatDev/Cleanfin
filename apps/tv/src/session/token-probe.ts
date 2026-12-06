import type { AccessCheck } from '@cleanfin/core';

/**
 * Detects a rejected token that the browser hides: a reverse proxy that
 * answers 401 *without* CORS headers makes every request fail like a network
 * error, so core's `onUnauthorized` never fires and Home would loop on "Try
 * again".
 *
 * Every status-less failure of an authenticated request is `report()`ed. A
 * burst of them is debounced into one check. The token counts as rejected
 * only if the server is reachable (public endpoint answers) while an
 * authenticated request fails – twice, a few seconds apart – or the server
 * answers a real 401. A merely flaky or offline network never signs anyone
 * out: an unreachable server, a timeout or one good answer ends the check,
 * and further reports are ignored for a while (cooldown).
 */
export interface TokenProbe {
  /** An authenticated request failed without HTTP status. */
  report(): void;
  dispose(): void;
}

export interface TokenProbeOptions {
  /** One probe (`checkAccessToken` of core). */
  check: (signal: AbortSignal) => Promise<AccessCheck>;
  /** The token is rejected (called at most once). */
  onRejected: () => void;
  /** Rest after the first report before probing (bursts → one check). Default 1 s. */
  debounceMs?: number;
  /** Pause between the two probes that both have to fail. Default 3 s. */
  confirmDelayMs?: number;
  /** After a check that found nothing wrong, reports are ignored this long. Default 30 s. */
  cooldownMs?: number;
  /** Clock (tests). */
  now?: () => number;
}

export const TOKEN_PROBE_DEFAULTS = {
  debounceMs: 1000,
  confirmDelayMs: 3000,
  cooldownMs: 30_000,
} as const;

export function createTokenProbe(options: TokenProbeOptions): TokenProbe {
  const debounceMs = options.debounceMs ?? TOKEN_PROBE_DEFAULTS.debounceMs;
  const confirmDelayMs = options.confirmDelayMs ?? TOKEN_PROBE_DEFAULTS.confirmDelayMs;
  const cooldownMs = options.cooldownMs ?? TOKEN_PROBE_DEFAULTS.cooldownMs;
  const now = options.now ?? (() => Date.now());

  let busy = false;
  let done = false;
  /** Read through a function: `done` changes while `run` awaits. */
  const stopped = (): boolean => done;
  let quietUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    });

  const checkOnce = async (): Promise<AccessCheck> => {
    try {
      return await options.check(controller.signal);
    } catch {
      return 'unknown';
    }
  };

  const run = async (): Promise<void> => {
    await sleep(debounceMs);
    if (stopped()) return;
    let result = await checkOnce();
    if (result === 'suspect' && !stopped()) {
      await sleep(confirmDelayMs);
      if (stopped()) return;
      // A real 401 on the second probe counts as well.
      result = await checkOnce();
    }
    if (stopped()) return;
    if (result === 'unauthorized' || result === 'suspect') {
      done = true;
      options.onRejected();
      return;
    }
    quietUntil = now() + cooldownMs;
  };

  return {
    report: () => {
      if (done || busy || now() < quietUntil) return;
      busy = true;
      void run().finally(() => {
        busy = false;
      });
    },
    dispose: () => {
      done = true;
      clearTimeout(timer);
      controller.abort();
    },
  };
}
