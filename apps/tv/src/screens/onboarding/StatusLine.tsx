import { animate, IconInfo, Spinner } from '@cleanfin/ui';
import { createEffect, on, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import './onboarding.css';

export interface StatusMessage {
  /** `busy`: spinner (loading, signing in); `error`: info glyph; `info`: no glyph. */
  readonly tone: 'busy' | 'error' | 'info';
  readonly title: string;
  readonly body?: string;
}

/**
 * Fixed-height status area under a form: loading, errors and hints all
 * appear in the same reserved space, so nothing below moves. A new message
 * fades in (motion token `fade`).
 */
export function StatusLine(props: {
  message: StatusMessage | null;
  testId?: string;
  class?: string;
}): JSX.Element {
  const { t } = useI18n();
  let content: HTMLDivElement | undefined;
  createEffect(
    on(
      () => (props.message ? `${props.message.tone}\u0000${props.message.title}` : ''),
      (key, previous) => {
        if (!content || key === '' || previous === undefined) return;
        void animate(
          content,
          [
            { opacity: 0, transform: 'translate3d(0, 8px, 0)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          'fade',
        );
      },
    ),
  );
  return (
    <div
      class={`ob-status${props.class ? ` ${props.class}` : ''}`}
      data-testid={props.testId}
      data-tone={props.message?.tone ?? 'none'}
      role="status"
      aria-live="polite"
    >
      <div ref={content} class="ob-status__content">
        <Show when={props.message}>
          {(message) => (
            <>
              <div class="ob-status__glyph" aria-hidden="true">
                <Show when={message().tone === 'busy'}>
                  <Spinner size={30} label={t('common.loading')} />
                </Show>
                <Show when={message().tone === 'error'}>
                  <IconInfo size={30} />
                </Show>
              </div>
              <div class="ob-status__text">
                <span
                  class="ob-status__title"
                  data-testid={props.testId && `${props.testId}-title`}
                >
                  {message().title}
                </span>
                <Show when={message().body}>
                  <span class="ob-status__body">{message().body}</span>
                </Show>
              </div>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}
