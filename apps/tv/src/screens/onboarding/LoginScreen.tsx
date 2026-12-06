import { getPublicUsers, isQuickConnectEnabled, type PublicUser } from '@cleanfin/core';
import { ErrorState, IconInfo, Spinner } from '@cleanfin/ui';
import { createSignal, Match, onCleanup, onMount, Switch, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { useRouter, type ScreenProps } from '../../router';
import type { ScreenParams } from '../params';
import { PasswordPanel } from './PasswordPanel';
import { QuickConnectPanel } from './QuickConnectPanel';
import { useAuthServices } from './services';
import { useCompleteSignIn } from './sign-in';
import './onboarding.css';

type Phase = 'loading' | 'quickConnect' | 'password' | 'error';

/**
 * Sign-in on a connected server. Quick Connect comes first when the server
 * has it switched on; "Sign In with Password" opens the password screen.
 * Without Quick Connect the password sign-in is shown right here. The public
 * users are loaded alongside, so the password screen opens without waiting.
 */
export function LoginScreen(props: ScreenProps<ScreenParams['login']>): JSX.Element {
  const { t } = useI18n();
  const router = useRouter();
  const services = useAuthServices();
  const complete = useCompleteSignIn();
  // eslint-disable-next-line solid/reactivity -- params of a screen never change
  const { server, reauth } = props.params;
  const api = services.apiFor(server);

  const [phase, setPhase] = createSignal<Phase>('loading');
  const [users, setUsers] = createSignal<readonly PublicUser[]>([]);
  let controller: AbortController | undefined;
  onCleanup(() => controller?.abort());

  const load = (): void => {
    controller?.abort();
    const own = new AbortController();
    controller = own;
    setPhase('loading');
    Promise.all([
      isQuickConnectEnabled(api, { signal: own.signal }),
      // Hidden users or an old server: no list, the form asks for the name.
      getPublicUsers(api, { signal: own.signal }).catch((): PublicUser[] => []),
    ]).then(
      ([quickConnect, list]) => {
        if (controller !== own) return;
        setUsers(list);
        setPhase(quickConnect ? 'quickConnect' : 'password');
      },
      () => {
        if (controller !== own || own.signal.aborted) return;
        setPhase('error');
      },
    );
  };
  onMount(load);

  const notice = (): string | undefined => (reauth ? t('auth.sessionExpired') : undefined);
  const onSuccess = (auth: Parameters<typeof complete>[1]): void => {
    complete(server, auth);
  };

  return (
    <div class="ob-screen" data-testid="screen-login" data-phase={phase()}>
      <Switch>
        <Match when={phase() === 'loading'}>
          <header class="ob-header">
            <p class="ob-eyebrow">{server.name}</p>
          </header>
          <div class="ob-loading" data-testid="login-loading">
            <Spinner size={56} label={t('common.loading')} />
          </div>
        </Match>
        <Match when={phase() === 'error'}>
          <header class="ob-header">
            <p class="ob-eyebrow">{server.name}</p>
          </header>
          <div class="ob-center" data-testid="login-error">
            <ErrorState
              icon={IconInfo}
              title={t('auth.unreachable', { server: server.name })}
              message={t('onboarding.unreachableBody')}
              action={{ label: t('common.retry'), onSelect: load }}
            />
          </div>
        </Match>
        <Match when={phase() === 'quickConnect'}>
          <QuickConnectPanel
            server={server}
            api={api}
            notice={notice()}
            onAuthorized={onSuccess}
            onDisabled={() => setPhase('password')}
            onUsePassword={() => {
              router.push('loginPassword', { server, users: users(), user: reauth });
            }}
          />
        </Match>
        <Match when={phase() === 'password'}>
          <PasswordPanel
            server={server}
            api={api}
            users={users()}
            initialUser={reauth}
            notice={notice()}
            onSuccess={onSuccess}
          />
        </Match>
      </Switch>
    </div>
  );
}
