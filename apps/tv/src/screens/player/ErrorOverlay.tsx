import type { PlaybackAttempt, PlayerError } from '@cleanfin/core';
import { FocusGroup, FocusScope } from '@cleanfin/focus';
import { Button, IconBack, Presence } from '@cleanfin/ui';
import { createSignal, For, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { errorDetailLines, errorMessage } from '../../player/error-text';

export interface ErrorOverlayProps {
  error: PlayerError | undefined;
  attempts: readonly PlaybackAttempt[];
  onRetry: () => void;
  onBack: () => void;
}

/**
 * Final playback error: a clear message, "Try Again" (focused) and "Back";
 * the technical details (error code, every stream attempt) fold out.
 */
export function ErrorOverlay(props: ErrorOverlayProps): JSX.Element {
  const i18n = useI18n();
  const [details, setDetails] = createSignal(false);
  const message = (): string =>
    props.error ? errorMessage(props.error, props.attempts, i18n) : '';
  const lines = (): string[] =>
    props.error ? errorDetailLines(props.error, props.attempts, i18n) : [];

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
