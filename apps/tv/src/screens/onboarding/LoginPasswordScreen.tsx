import type { JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import type { ScreenProps } from '../../router';
import type { ScreenParams } from '../params';
import { PasswordPanel } from './PasswordPanel';
import { useAuthServices } from './services';
import { useCompleteSignIn } from './sign-in';
import './onboarding.css';

/** "Sign In with Password" from the Quick Connect screen (Back returns to the code). */
export function LoginPasswordScreen(
  props: ScreenProps<ScreenParams['loginPassword']>,
): JSX.Element {
  const { t } = useI18n();
  const services = useAuthServices();
  const complete = useCompleteSignIn();
  // eslint-disable-next-line solid/reactivity -- params of a screen never change
  const { server, users, user } = props.params;
  return (
    <div class="ob-screen" data-testid="screen-login-password">
      <PasswordPanel
        server={server}
        api={services.apiFor(server)}
        users={users ?? []}
        initialUser={user}
        notice={user ? t('auth.sessionExpired') : undefined}
        onSuccess={(auth) => {
          complete(server, auth);
        }}
      />
    </div>
  );
}
