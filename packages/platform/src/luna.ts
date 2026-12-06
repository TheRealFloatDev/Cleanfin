/**
 * Minimal Luna service client for webOS web apps.
 *
 * Talks to `PalmServiceBridge` directly (the same mechanism webOSTV.js uses
 * internally) instead of bundling webOSTV.js. One-shot calls only; every call
 * has a timeout so a missing/hanging service never blocks app start, and the
 * bridge is cancelled after the answer (or the timeout).
 */

/** The `PalmServiceBridge` instance API injected by the webOS web runtime. */
export interface LunaBridge {
  onservicecallback: ((message: string) => void) | null;
  call(uri: string, payload: string): void;
  cancel(): void;
}

export type LunaBridgeFactory = () => LunaBridge;

export type LunaErrorKind = 'unavailable' | 'timeout' | 'service' | 'parse';

/** A failed Luna call. `kind` says why; `errorCode`/`errorText` come from the service. */
export class LunaError extends Error {
  readonly kind: LunaErrorKind;
  readonly uri: string;
  readonly errorCode?: string | number;
  readonly errorText?: string;

  constructor(
    kind: LunaErrorKind,
    uri: string,
    detail: { errorCode?: string | number; errorText?: string; message?: string } = {},
  ) {
    super(
      detail.message ??
        `Luna call ${uri} failed (${kind}${detail.errorCode === undefined ? '' : ` ${String(detail.errorCode)}`}${detail.errorText ? `: ${detail.errorText}` : ''})`,
    );
    this.name = 'LunaError';
    this.kind = kind;
    this.uri = uri;
    if (detail.errorCode !== undefined) this.errorCode = detail.errorCode;
    if (detail.errorText !== undefined) this.errorText = detail.errorText;
  }
}

/** Every successful Luna response has `returnValue: true` plus service fields. */
export type LunaResponse = Record<string, unknown> & { returnValue: true };

export interface LunaClient {
  /** `true` if a bridge exists at all (i.e. running inside webOS). */
  readonly available: boolean;
  /**
   * Calls `luna://<service>/<method>` once.
   * Rejects with {@link LunaError} on missing bridge, timeout, `returnValue: false`
   * or unparseable response.
   */
  call(
    service: string,
    method: string,
    params?: Record<string, unknown>,
    options?: { timeoutMs?: number },
  ): Promise<LunaResponse>;
}

export interface LunaClientOptions {
  /** Creates a bridge per call; `null` = not on webOS. */
  readonly createBridge: LunaBridgeFactory | null;
  /** Default timeout per call (ms). */
  readonly timeoutMs?: number;
  /** Injectable timers (tests). */
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
}

export const DEFAULT_LUNA_TIMEOUT_MS = 3000;

/** Returns a bridge factory if the window exposes `PalmServiceBridge`. */
export function bridgeFactoryFromWindow(win: unknown): LunaBridgeFactory | null {
  const ctor = (win as { PalmServiceBridge?: unknown } | null | undefined)?.PalmServiceBridge;
  if (typeof ctor !== 'function') return null;
  const Bridge = ctor as new () => LunaBridge;
  return () => new Bridge();
}

export function createLunaClient(options: LunaClientOptions): LunaClient {
  const { createBridge } = options;
  const defaultTimeout = options.timeoutMs ?? DEFAULT_LUNA_TIMEOUT_MS;
  const startTimer =
    options.setTimeout ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms));
  const stopTimer =
    options.clearTimeout ??
    ((handle: unknown): void => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    });
  // Bridges must stay referenced until they answer; a garbage-collected bridge
  // silently drops its callback (webOSTV.js keeps them in a map for this).
  const pending = new Set<LunaBridge>();

  return {
    available: createBridge !== null,
    call(service, method, params = {}, callOptions = {}) {
      const base = service.startsWith('luna://') ? service : `luna://${service}`;
      const uri = `${base.replace(/\/+$/, '')}/${method}`;
      if (!createBridge) return Promise.reject(new LunaError('unavailable', uri));

      return new Promise<LunaResponse>((resolve, reject) => {
        let bridge: LunaBridge;
        try {
          bridge = createBridge();
        } catch (error) {
          reject(new LunaError('unavailable', uri, { message: String(error) }));
          return;
        }
        pending.add(bridge);
        let settled = false;
        const finish = (): boolean => {
          if (settled) return false;
          settled = true;
          stopTimer(timer);
          pending.delete(bridge);
          bridge.onservicecallback = null;
          return true;
        };

        const timer = startTimer(() => {
          if (!finish()) return;
          try {
            bridge.cancel();
          } catch {
            // Ignore: the call is abandoned either way.
          }
          reject(new LunaError('timeout', uri));
        }, callOptions.timeoutMs ?? defaultTimeout);

        bridge.onservicecallback = (message: string) => {
          if (!finish()) return;
          // One-shot call (no `subscribe`): close the bridge after the first
          // answer, as webOSTV.js does, so the service can release it.
          try {
            bridge.cancel();
          } catch {
            // Ignore: the answer is what matters.
          }
          let response: unknown;
          try {
            response = JSON.parse(message);
          } catch {
            reject(new LunaError('parse', uri));
            return;
          }
          if (typeof response !== 'object' || response === null) {
            reject(new LunaError('parse', uri));
            return;
          }
          const body = response as Record<string, unknown>;
          if (body.returnValue !== true) {
            const detail: { errorCode?: string | number; errorText?: string } = {};
            if (typeof body.errorCode === 'string' || typeof body.errorCode === 'number') {
              detail.errorCode = body.errorCode;
            }
            if (typeof body.errorText === 'string') detail.errorText = body.errorText;
            reject(new LunaError('service', uri, detail));
            return;
          }
          resolve(body as LunaResponse);
        };

        try {
          bridge.call(uri, JSON.stringify(params));
        } catch (error) {
          if (finish()) reject(new LunaError('unavailable', uri, { message: String(error) }));
        }
      });
    },
  };
}
