import type { PlaybackAttempt, PlayerError } from '@cleanfin/core';
import { FocusGroup, FocusScope } from '@cleanfin/focus';
import { Button, IconBack, Presence } from '@cleanfin/ui';
import { createSignal, For, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';

export interface ErrorOverlayProps {
  error: PlayerError | undefined;
  attempts: readonly PlaybackAttempt[];
  onRetry: () => void;
  onBack: () => void;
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
 * Final playback error: a clear message, "Try Again" (focused) and "Back";
 * the technical details (error code, every stream attempt) fold out.
 */
export function ErrorOverlay(props: ErrorOverlayProps): JSX.Element {
  const i18n = useI18n();
  const [details, setDetails] = createSignal(false);
  const message = (): string => {
    switch (props.error?.code) {
      case 'notPlayable':
        return i18n.t('player.error.notPlayable');
      case 'requestFailed':
        return i18n.t('player.error.requestFailed');
      default:
        return i18n.t('player.error.playbackFailed');
    }
  };
  const lines = (): string[] => {
    const error = props.error;
    if (!error) return [];
    const result = [`${error.code}: ${error.message}`];
    const cause = causeText(error.cause);
    if (cause && cause !== error.message) result.push(cause);
    for (const attempt of props.attempts) {
      const outcome = attempt.error
        ? `${attempt.error.code}${attempt.error.detail ? ` (${attempt.error.detail})` : ''}`
        : 'ok';
      result.push(`${attempt.stage} · ${attempt.method} → ${outcome}`);
    }
    return result;
  };

  return (
    <Presence when={props.error !== undefined} token="screen">
      <div class="player-error" data-testid="player-error">
        <FocusScope
          class="player-error__panel"
          onBack={() => {
            props.onBack();
            return true;
          }}
        >
          <div class="player-error__title">{i18n.t('player.error.title')}</div>
          <p class="player-error__message">{message()}</p>
          <FocusGroup orientation="horizontal" class="player-error__actions">
            <Button
              label={i18n.t('common.retry')}
              variant="primary"
              onSelect={() => {
                setDetails(false);
                props.onRetry();
              }}
              id="player-error-retry"
            />
            <Button
              label={i18n.t('common.back')}
              icon={IconBack}
              onSelect={() => {
                props.onBack();
              }}
            />
            <Button
              label={
                details() ? i18n.t('player.error.hideDetails') : i18n.t('player.error.showDetails')
              }
              onSelect={() => setDetails((v) => !v)}
            />
          </FocusGroup>
          <Show when={details()}>
            <div class="player-error__details" data-testid="player-error-details">
              <For each={lines()}>{(line) => <div class="player-error__line">{line}</div>}</For>
            </div>
          </Show>
        </FocusScope>
      </div>
    </Presence>
  );
}
