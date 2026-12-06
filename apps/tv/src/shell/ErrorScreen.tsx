import { NetworkError, TimeoutError, UnauthorizedError } from '@cleanfin/core';
import { IconInfo, Stack } from '@cleanfin/ui';
import { FocusGroup } from '@cleanfin/focus';
import { Show, type JSX } from 'solid-js';
import { useI18n } from '../i18n';
import { FocusButton } from './FocusButton';
import './shell.css';

export interface ErrorScreenProps {
  error: unknown;
  /** "Try again": re-renders what failed. */
  onRetry: () => void;
  /** Optional second action, e.g. back to home. */
  onHome?: () => void;
}

/** Friendly full-screen error with "Try Again" (used by the screen error boundaries). */
export function ErrorScreen(props: ErrorScreenProps): JSX.Element {
  const { t } = useI18n();
  const texts = (): ErrorTexts => describeError(props.error);
  const detail = (): string | null =>
    import.meta.env.DEV && props.error instanceof Error ? props.error.message : null;
  return (
    <div class="cf-error cf-fill cf-center" data-testid="error-screen" role="alert">
      <Stack gap={6} align="center" class="cf-error__content">
        <IconInfo size={72} class="cf-text-secondary" />
        <Stack gap={4} align="center">
          <h1 class="cf-type-title2">{t(texts().title)}</h1>
          <p class="cf-type-body cf-text-secondary cf-error__body">{t(texts().body)}</p>
          <Show when={detail()}>
            {(message) => (
              <p class="cf-type-caption cf-text-tertiary cf-error__detail">{message()}</p>
            )}
          </Show>
        </Stack>
        <FocusGroup orientation="horizontal" class="cf-row">
          <FocusButton
            label={t('common.retry')}
            onSelect={() => {
              props.onRetry();
            }}
            testId="error-retry"
          />
          <Show when={props.onHome}>
            {(onHome) => (
              <FocusButton
                label={t('errors.goHome')}
                variant="secondary"
                onSelect={() => {
                  onHome()();
                }}
              />
            )}
          </Show>
        </FocusGroup>
      </Stack>
    </div>
  );
}

interface ErrorTexts {
  readonly title: 'errors.genericTitle' | 'errors.networkTitle';
  readonly body:
    'errors.genericBody' | 'errors.networkBody' | 'errors.timeout' | 'errors.unauthorized';
}

function describeError(error: unknown): ErrorTexts {
  if (error instanceof UnauthorizedError)
    return { title: 'errors.genericTitle', body: 'errors.unauthorized' };
  if (error instanceof TimeoutError)
    return { title: 'errors.networkTitle', body: 'errors.timeout' };
  if (error instanceof NetworkError)
    return { title: 'errors.networkTitle', body: 'errors.networkBody' };
  return { title: 'errors.genericTitle', body: 'errors.genericBody' };
}
