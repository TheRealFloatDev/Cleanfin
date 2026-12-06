import type { FailureReason, PlaybackAttempt, PlayerError } from '@cleanfin/core';
import type { I18n } from '../i18n';

type T = Pick<I18n, 't'>;

/** HTTP status of the last failed attempt, if the backend reported one. */
export function lastHttpStatus(attempts: readonly PlaybackAttempt[]): number | undefined {
  for (let i = attempts.length - 1; i >= 0; i--) {
    const status = attempts[i]?.error?.httpStatus;
    if (status !== undefined) return status;
  }
  return undefined;
}

/** Cause of the final failure: the error's reason, else that of the last failed attempt. */
function failureReason(
  error: PlayerError,
  attempts: readonly PlaybackAttempt[],
): FailureReason | undefined {
  if (error.reason) return error.reason;
  for (let i = attempts.length - 1; i >= 0; i--) {
    const reason = attempts[i]?.error?.reason;
    if (reason) return reason;
  }
  return undefined;
}

/**
 * The user-facing message of a final playback error: by HTTP status where
 * the server answered with one (401/403, 404, 5xx), else by the classified
 * cause (network, timeout, decode), else the generic text per error code.
 */
export function errorMessage(
  error: PlayerError,
  attempts: readonly PlaybackAttempt[],
  i18n: T,
): string {
  if (error.code === 'notPlayable') return i18n.t('player.error.notPlayable');
  if (error.code === 'requestFailed') return i18n.t('player.error.requestFailed');
  const status = lastHttpStatus(attempts);
  if (status === 401 || status === 403) return i18n.t('player.error.unauthorized', { status });
  if (status === 404) return i18n.t('player.error.notFound', { status });
  if (status !== undefined && status >= 500) return i18n.t('player.error.serverError', { status });
  switch (failureReason(error, attempts)) {
    case 'network':
    case 'stall':
      return i18n.t('player.error.network');
    case 'loadTimeout':
    case 'startTimeout':
      return i18n.t('player.error.timeout');
    case 'decode':
      return i18n.t('player.error.decode');
    default:
      return i18n.t('player.error.playbackFailed');
  }
}

/** Technical detail of an error cause (HTTP status, playback error code …). */
function causeText(cause: unknown): string | undefined {
  if (cause === undefined || cause === null) return undefined;
  if (cause instanceof Error) {
    const extra = cause as Error & { status?: unknown; code?: unknown };
    const parts = [cause.name, cause.message];
    if (typeof extra.status === 'number') parts.push(`HTTP ${String(extra.status)}`);
    if (typeof extra.code === 'string') parts.push(extra.code);
    return parts.filter(Boolean).join(' · ');
  }
  if (typeof cause === 'string') return cause;
  return undefined;
}

/**
 * The folded-out details: error code and message, the classified cause, and
 * every stream attempt with its error code, cause and HTTP status.
 */
export function errorDetailLines(
  error: PlayerError,
  attempts: readonly PlaybackAttempt[],
  i18n: T,
): string[] {
  const result = [`${error.code}: ${error.message}`];
  const reason = failureReason(error, attempts);
  if (reason) {
    result.push(
      `${i18n.t('player.error.reasonLabel')}: ${i18n.t(`player.error.reasons.${reason}`)}`,
    );
  }
  const cause = causeText(error.cause);
  if (cause && cause !== error.message) result.push(cause);
  for (const attempt of attempts) {
    const e = attempt.error;
    let outcome = 'ok';
    if (e) {
      const extra = [
        e.reason && e.reason !== e.code ? e.reason : undefined,
        e.httpStatus !== undefined && !e.detail?.includes(`HTTP ${String(e.httpStatus)}`)
          ? `HTTP ${String(e.httpStatus)}`
          : undefined,
        e.detail,
      ].filter((part): part is string => part !== undefined && part !== '');
      outcome = extra.length > 0 ? `${e.code} (${extra.join(' · ')})` : e.code;
    }
    result.push(`${attempt.stage} · ${attempt.method} → ${outcome}`);
  }
  return result;
}
