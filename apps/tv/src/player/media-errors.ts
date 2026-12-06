import type { VideoErrorCode, VideoErrorEvent } from '@cleanfin/core';

/** The refining fields of a backend error event. */
export type ErrorDetails = Pick<VideoErrorEvent, 'httpStatus' | 'fatal' | 'transient'>;

/**
 * How retrying an HTTP failure can help: 401/403/404/410 and other 4xx are
 * `fatal` (the same request will fail again), 5xx, 408 and 429 `transient`
 * (server busy / restarting). `status` 0 or undefined = no response at all
 * (connection reset, timeout): `transient`.
 */
export function httpErrorDetails(status: number | undefined): ErrorDetails {
  if (status === undefined || status <= 0) return { transient: true };
  if (status >= 500 || status === 408 || status === 429)
    return { httpStatus: status, transient: true };
  if (status >= 400) return { httpStatus: status, fatal: true };
  return { httpStatus: status };
}

/** Outcome of probing a media URL after the element failed. */
export type ProbeResult =
  /** The server answered with this HTTP status. */
  | { readonly kind: 'status'; readonly status: number }
  /** No answer (connection failed, reset, timed out). */
  | { readonly kind: 'unreachable'; readonly detail: string }
  /** The probe could not tell (e.g. CORS, method not allowed). */
  | { readonly kind: 'unknown' };

export type UrlProbe = (url: string) => Promise<ProbeResult>;

/**
 * `HEAD` request on a media URL (short timeout) to learn why the element
 * failed: `<video>` reports an HTTP error of a progressive `src` as
 * `MEDIA_ERR_SRC_NOT_SUPPORTED` without the status. `HEAD` neither downloads
 * media nor starts a transcode on Jellyfin (its stream endpoints answer HEAD
 * with headers only); a status of 405/501 is inconclusive.
 */
export function createUrlProbe(
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
): UrlProbe {
  const timeoutMs = options.timeoutMs ?? 4000;
  return async (url) => {
    const doFetch = options.fetch ?? (typeof fetch === 'function' ? fetch : undefined);
    if (!doFetch) return { kind: 'unknown' };
    const abort = typeof AbortController === 'function' ? new AbortController() : undefined;
    const timer = setTimeout(() => abort?.abort(), timeoutMs);
    try {
      const response = await doFetch(url, {
        method: 'HEAD',
        cache: 'no-store',
        signal: abort?.signal,
      });
      if (response.status === 405 || response.status === 501) return { kind: 'unknown' };
      return { kind: 'status', status: response.status };
    } catch (error) {
      const detail = abort?.signal.aborted
        ? `no answer within ${String(Math.round(timeoutMs / 1000))} s`
        : error instanceof Error
          ? error.message
          : String(error);
      return { kind: 'unreachable', detail };
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Turns a failed `<video>` load plus the probe result into the error event.
 * `retryable` is set when the URL answers fine now although the element said
 * "not supported": a one-off server hiccup (e.g. a single 503) that a reload
 * of the same source can fix – the caller may reload once before reporting.
 */
export function classifyProbedFailure(
  code: VideoErrorCode,
  detail: string,
  probe: ProbeResult,
): { event: VideoErrorEvent; retryable: boolean } {
  if (probe.kind === 'unreachable') {
    return {
      event: {
        type: 'error',
        code: 'network',
        detail: `${detail} (${probe.detail})`,
        transient: true,
      },
      retryable: false,
    };
  }
  if (probe.kind === 'status' && probe.status >= 400) {
    return {
      event: {
        type: 'error',
        code: 'network',
        detail: `${detail} (HTTP ${String(probe.status)})`,
        ...httpErrorDetails(probe.status),
      },
      retryable: false,
    };
  }
  if (probe.kind === 'status') {
    // The server delivers the URL: a network error was a hiccup; "not supported"
    // may be one too (HTTP error answered earlier) – or really the format.
    if (code === 'network') {
      return { event: { type: 'error', code, detail, transient: true }, retryable: false };
    }
    if (code === 'notSupported') {
      return { event: { type: 'error', code, detail, fatal: true }, retryable: true };
    }
  }
  return { event: { type: 'error', code, detail }, retryable: false };
}
