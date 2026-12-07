import type { ServerInfo } from '@cleanfin/core';
import { FocusGroup } from '@cleanfin/focus';
import {
  Button,
  ButtonRow,
  Dialog,
  LogoMark,
  OnScreenKeyboard,
  Pill,
  TextField,
} from '@cleanfin/ui';
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { useRouter, type ScreenProps } from '../../router';
import { useProfiles } from '../../session';
import type { ScreenParams } from '../params';
import {
  classifyConnectError,
  displayAddress,
  useAuthServices,
  type ConnectProblem,
} from './services';
import { IconUnlocked, isInsecureAddress } from './insecure';
import { StatusLine, type StatusMessage } from './StatusLine';
import { focusInside, useTypingEnter } from './typing-enter';
import './onboarding.css';

type ShownProblem = Exclude<ConnectProblem, { kind: 'aborted' } | { kind: 'insecure' }>;

type Status =
  | { readonly kind: 'idle' }
  | { readonly kind: 'connecting'; readonly input: string }
  | { readonly kind: 'error'; readonly problem: ShownProblem };

/** Recent addresses shown under the field. */
const MAX_RECENT = 3;

/**
 * Welcome / server address. The address is typed with the on-screen keyboard
 * (URL layout, physical keys work too); recent addresses are one OK away.
 * "Connect" probes the server with a calm inline loading state that Back
 * cancels. Problems appear in a fixed-height line under the field (no layout
 * jump); an unencrypted public server asks first (safe default: Cancel).
 */
export function ServerScreen(props: ScreenProps<ScreenParams['onboarding']>): JSX.Element {
  const { t } = useI18n();
  const router = useRouter();
  const profiles = useProfiles();
  const services = useAuthServices();
  const uid = createUniqueId();
  const keyboardId = `ob-server-kb-${uid}`;

  const [address, setAddress] = createSignal('');
  const [status, setStatus] = createSignal<Status>({ kind: 'idle' });
  const [insecure, setInsecure] = createSignal<ServerInfo | null>(null);
  let controller: AbortController | undefined;
  let keyboardEl: HTMLDivElement | undefined;

  const connecting = (): boolean => status().kind === 'connecting';
  const recent = (): readonly string[] => profiles.recentAddresses().slice(0, MAX_RECENT);

  const cancel = (): void => {
    controller?.abort();
    controller = undefined;
  };
  onCleanup(cancel);

  const proceed = (server: ServerInfo): void => {
    profiles.addRecentAddress(server.address);
    setStatus({ kind: 'idle' });
    router.push('login', { server });
  };

  const connect = (input = address()): void => {
    const value = input.trim();
    if (value === '' || connecting()) return;
    cancel();
    const own = new AbortController();
    controller = own;
    setStatus({ kind: 'connecting', input: value });
    services.connect(value, { signal: own.signal }).then(
      (server) => {
        if (controller !== own) return; // cancelled meanwhile
        controller = undefined;
        proceed(server);
      },
      (error: unknown) => {
        if (controller !== own) return;
        controller = undefined;
        const problem = classifyConnectError(error);
        if (problem.kind === 'aborted') {
          setStatus({ kind: 'idle' });
        } else if (problem.kind === 'insecure') {
          setStatus({ kind: 'idle' });
          setInsecure(problem.server);
        } else {
          setStatus({ kind: 'error', problem });
        }
      },
    );
  };

  const edit = (value: string): void => {
    if (connecting()) return;
    setAddress(value);
    if (status().kind === 'error') setStatus({ kind: 'idle' });
  };

  const message = createMemo<StatusMessage | null>(() => {
    const s = status();
    switch (s.kind) {
      case 'idle':
        return null;
      case 'connecting':
        return {
          tone: 'busy',
          title: t('onboarding.connecting', { server: displayAddress(s.input) }),
          body: t('onboarding.cancelHint'),
        };
      case 'error':
        switch (s.problem.kind) {
          case 'tooOld':
            return {
              tone: 'error',
              title: t('onboarding.serverTooOldTitle'),
              body: t('onboarding.serverTooOldBody', {
                minimum: s.problem.minimum,
                version: s.problem.version,
              }),
            };
          case 'notJellyfin':
            return {
              tone: 'error',
              title: t('onboarding.notJellyfinTitle'),
              body: t('onboarding.notJellyfinBody'),
            };
          case 'unreachable':
            return {
              tone: 'error',
              title: t('onboarding.unreachableTitle'),
              body: t('onboarding.unreachableBody'),
            };
        }
    }
  });

  useTypingEnter({
    active: () => focusInside(keyboardEl),
    onEnter: () => {
      connect();
    },
  });

  const isRetry = (): boolean => {
    const s = status();
    return s.kind === 'error' && s.problem.kind === 'unreachable';
  };

  return (
    <div class="ob-screen" data-testid="screen-onboarding">
      <header class="ob-header">
        <LogoMark size={56} title={t('app.name')} class="ob-brand" />
        <h1 class="ob-title">
          {props.params?.addServer ? t('onboarding.addServerTitle') : t('onboarding.welcomeTitle')}
        </h1>
        <p class="ob-lead">
          {props.params?.addServer ? t('onboarding.addServerBody') : t('onboarding.welcomeBody')}
        </p>
      </header>

      <FocusGroup
        orientation="horizontal"
        preferredChild={keyboardId}
        class="ob-columns ob-server"
        onBack={() => {
          if (!connecting()) return false;
          cancel();
          setStatus({ kind: 'idle' });
          return true;
        }}
      >
        <FocusGroup orientation="vertical" class="ob-column ob-server__form">
          <TextField
            label={t('onboarding.serverLabel')}
            value={address()}
            placeholder={t('onboarding.serverPlaceholder')}
            active={!connecting()}
            width={720}
          />
          <StatusLine message={message()} testId="server-status" />
          <ButtonRow class="ob-actions">
            <Button
              id={`ob-connect-${uid}`}
              label={isRetry() ? t('common.retry') : t('onboarding.connect')}
              disabled={address().trim() === ''}
              onSelect={() => {
                connect();
              }}
            />
          </ButtonRow>
          <Show when={recent().length > 0}>
            <div class="ob-recent" data-testid="recent-servers">
              <p class="ob-recent__title">{t('onboarding.recentServers')}</p>
              <ButtonRow gap={3} rememberLast={false}>
                <For each={recent()}>
                  {(entry) => (
                    <Pill
                      label={displayAddress(entry)}
                      icon={isInsecureAddress(entry) ? IconUnlocked : undefined}
                      class="ob-recent__pill"
                      onSelect={() => {
                        if (connecting()) return;
                        setAddress(entry);
                        connect(entry);
                      }}
                    />
                  )}
                </For>
              </ButtonRow>
            </div>
          </Show>
        </FocusGroup>

        <div ref={keyboardEl} class="ob-keyboard" classList={{ 'is-busy': connecting() }}>
          <OnScreenKeyboard
            id={keyboardId}
            layout="url"
            value={address()}
            maxLength={256}
            onInput={edit}
            onDone={() => {
              connect();
            }}
          />
        </div>
      </FocusGroup>

      <Dialog
        open={insecure() !== null}
        title={t('onboarding.insecureTitle')}
        message={t('onboarding.insecureBody', {
          server: displayAddress(insecure()?.address ?? ''),
        })}
        onClose={() => setInsecure(null)}
        id={`ob-insecure-${uid}`}
        actions={[
          { label: t('common.cancel'), preferred: true, onSelect: () => setInsecure(null) },
          {
            label: t('onboarding.insecureConfirm'),
            onSelect: () => {
              const server = insecure();
              setInsecure(null);
              if (server) proceed(server);
            },
          },
        ]}
      />
    </div>
  );
}
