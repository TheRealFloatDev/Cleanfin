import { Show, type JSX } from 'solid-js';
import { Button } from '../focusable/controls';
import type { IconComponent } from '../icons/icons';
import { cx } from '../util/cx';
import './feedback.css';

export interface StateAction {
  label: string;
  onSelect: () => void;
  icon?: IconComponent;
}

export interface EmptyStateProps {
  icon?: IconComponent;
  title: string;
  message?: string;
  /** One sensible action (Retry, Switch profile, Browse movies). */
  action?: StateAction;
  class?: string;
}

/**
 * Calm centred message with one action. The action button is focusable and
 * the natural landing spot when a screen has no other content.
 */
export function EmptyState(props: EmptyStateProps): JSX.Element {
  return (
    <div class={cx('cf-state', props.class)}>
      <Show when={props.icon}>
        {(Icon) => {
          const I = Icon();
          return (
            <div class="cf-state__icon">
              <I size={56} />
            </div>
          );
        }}
      </Show>
      <div class="cf-state__title">{props.title}</div>
      <Show when={props.message}>
        <p class="cf-state__message">{props.message}</p>
      </Show>
      <Show when={props.action}>
        {(action) => (
          <div class="cf-state__action">
            <Button
              label={action().label}
              icon={action().icon}
              onSelect={() => {
                action().onSelect();
              }}
            />
          </div>
        )}
      </Show>
    </div>
  );
}

export interface ErrorStateProps extends EmptyStateProps {
  /** Technical detail in small print (status code, server message). */
  detail?: string;
}

/** Like `EmptyState`, for failures (usually with a "Try again" action). */
export function ErrorState(props: ErrorStateProps): JSX.Element {
  return (
    <div class={cx('cf-state-error', props.class)}>
      <EmptyState
        icon={props.icon}
        title={props.title}
        message={props.message}
        action={props.action}
      />
      <Show when={props.detail}>
        <div class="cf-state__detail">{props.detail}</div>
      </Show>
    </div>
  );
}
