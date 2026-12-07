import {
  profileDisplayName,
  type ApiClient,
  type AuthResult,
  type QuickConnectPollOptions,
  type ServerInfo,
} from '@cleanfin/core';
import { FocusGroup } from '@cleanfin/focus';
import { animate, Button, ButtonRow } from '@cleanfin/ui';
import { createEffect, createMemo, For, on, onCleanup, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import type { LoginUserHint } from '../params';
import { usePlatform } from '../../platform/context';
import { onScreenActivate, onScreenDeactivate, useScreen } from '../../router';
import { createQuickConnect } from './quick-connect';
import { StatusLine, type StatusMessage } from './StatusLine';
import './onboarding.css';

export interface QuickConnectPanelProps {
  server: ServerInfo;
  api: ApiClient;
  /** Optional note (re-login: "Your sign-in has expired"). */
  notice?: string;
  /** Re-sign-in: the expired profile, named the way the profile shows it. */
  user?: LoginUserHint;
  /** Optional problem shown more prominently (e.g. approved by another user). */
  problem?: string;
  onAuthorized: (auth: AuthResult) => void;
  /** The server refused to start Quick Connect after all. */
  onDisabled: () => void;
  onUsePassword: () => void;
  /** Polling tuning (tests). */
  poll?: Omit<QuickConnectPollOptions, 'signal'>;
}

/** Quick Connect codes are six digits; the cells are reserved before the code arrives. */
const CODE_LENGTH = 6;

/**
 * Large Quick Connect code with one explaining sentence and a quiet waiting
 * line. Polling runs while the screen is on top and the app is visible; it
 * stops when the screen is covered (password sign-in pushed) or left, or the
 * app goes to the background, and resumes on return. An expired code is
 * replaced automatically.
 */
export function QuickConnectPanel(props: QuickConnectPanelProps): JSX.Element {
  const { t } = useI18n();
  const qc = createQuickConnect({
    // eslint-disable-next-line solid/reactivity -- one panel per server
    api: props.api,
    onAuthorized: (auth) => {
      props.onAuthorized(auth);
    },
    onDisabled: () => {
      props.onDisabled();
    },
    // eslint-disable-next-line solid/reactivity -- read once
    poll: props.poll,
  });
  const screen = useScreen();
  const { visibility } = usePlatform();
  onScreenActivate(() => {
    if (visibility.get() === 'visible') qc.start();
  });
  onScreenDeactivate(() => {
    qc.stop();
  });
  // In the background (TV home button, other app) no polling; back in front it resumes.
  onCleanup(
    visibility.subscribe((state) => {
      if (state === 'hidden') qc.stop();
      else if (screen.isActive()) qc.start();
    }),
  );
  onCleanup(() => {
    qc.stop();
  });

  const code = createMemo((): string | null => {
    const s = qc.state();
    return s.kind === 'waiting' || s.kind === 'paused' ? s.code : null;
  });
  const cells = (): string[] => {
    const value = code() ?? '';
    const length = Math.max(CODE_LENGTH, value.length);
    return Array.from({ length }, (_, i) => value.charAt(i));
  };

  let codeEl: HTMLDivElement | undefined;
  createEffect(
    on(code, (value, previous) => {
      if (!codeEl || !value || value === previous) return;
      void animate(
        codeEl,
        [
          { opacity: 0, transform: 'scale(0.98)' },
          { opacity: 1, transform: 'scale(1)' },
        ],
        'hero',
      );
    }),
  );

  const message = createMemo<StatusMessage | null>(() => {
    const s = qc.state();
    switch (s.kind) {
      case 'starting':
      case 'waiting':
      case 'paused':
        return {
          tone: 'busy',
          title: s.renewed ? t('auth.quickConnectRenewed') : t('auth.quickConnectWaiting'),
        };
      case 'error':
        return { tone: 'error', title: t('auth.unreachable', { server: props.server.name }) };
      default:
        return null;
    }
  });

  return (
    <FocusGroup orientation="vertical" class="ob-qc" data-testid="quick-connect">
      <header class="ob-header">
        <p class="ob-eyebrow" data-testid="quick-connect-eyebrow">
          {props.user
            ? `${profileDisplayName({ user: props.user, appearance: props.user.appearance })} · ${props.server.name}`
            : props.server.name}
        </p>
        <h1 class="ob-title">{t('auth.quickConnectTitle')}</h1>
        <p class="ob-lead">{t('auth.quickConnectInstructions')}</p>
        <Show when={props.problem}>
          <p class="ob-notice ob-notice--problem" data-testid="login-problem">
            {props.problem}
          </p>
        </Show>
        <Show when={!props.problem && props.notice}>
          <p class="ob-notice" data-testid="login-notice">
            {props.notice}
          </p>
        </Show>
      </header>

      <div class="ob-qc__body">
        <div
          ref={codeEl}
          class="ob-code"
          classList={{ 'is-empty': code() === null }}
          role="img"
          aria-label={code() ? t('auth.quickConnectCode', { code: code() ?? '' }) : undefined}
          data-testid="quick-connect-code"
          data-code={code() ?? ''}
        >
          <For each={cells()}>
            {(char) => (
              <div class="ob-code__cell" aria-hidden="true">
                {char}
              </div>
            )}
          </For>
        </div>
        <StatusLine
          message={message()}
          testId="quick-connect-status"
          class="ob-status--centred ob-status--compact"
        />
        <ButtonRow class="ob-actions ob-actions--centred" align="center">
          <Show when={qc.state().kind === 'error'}>
            <Button
              label={t('common.retry')}
              onSelect={() => {
                qc.start();
              }}
            />
          </Show>
          <Button
            label={t('auth.usePassword')}
            onSelect={() => {
              props.onUsePassword();
            }}
          />
        </ButtonRow>
      </div>
    </FocusGroup>
  );
}
