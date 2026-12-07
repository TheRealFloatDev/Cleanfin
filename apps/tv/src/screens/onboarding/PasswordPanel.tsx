import {
  authenticateByName,
  profileDisplayName,
  TimeoutError,
  type ApiClient,
  type AuthResult,
  type PublicUser,
  type ServerInfo,
} from '@cleanfin/core';
import { createFocusable, FocusGroup, useFocusManager } from '@cleanfin/focus';
import {
  animate,
  Button,
  ButtonRow,
  IconUser,
  OnScreenKeyboard,
  TextField,
  type KeyboardLayoutName,
} from '@cleanfin/ui';
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
  type JSX,
} from 'solid-js';
import { useI18n } from '../../i18n';
import type { LoginUserHint } from '../params';
import { Avatar } from '../profiles/Avatar';
import { ProfileTile, TileRow } from '../profiles/ProfileTile';
import { useAuthServices } from './services';
import { classifySignInError, type SignInProblem } from './sign-in';
import { StatusLine, type StatusMessage } from './StatusLine';
import { focusInside, useTypingEnter } from './typing-enter';
import './onboarding.css';

type Field = 'username' | 'password';
type Step = 'users' | 'form';
type FormStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'error'; readonly problem: 'credentials' | 'unreachable' | 'failed' };

export interface PasswordPanelProps {
  server: ServerInfo;
  api: ApiClient;
  /** Public users of the server (may be empty: then straight to the form). */
  users: readonly PublicUser[];
  /** Start with this user (re-login): no user choice. */
  initialUser?: LoginUserHint;
  /** Optional note below the title (e.g. "Your sign-in has expired"). */
  notice?: string;
  onSuccess: (auth: AuthResult) => void;
}

const USER_AVATAR = 200;
const USER_TILE = USER_AVATAR + 80;

/**
 * Password sign-in in two steps: pick one of the server's public users (or
 * "Other User"), then type the password (and the user name for "Other User")
 * with the on-screen keyboard. A wrong password keeps everything typed. Back
 * goes from the form to the user choice (if there was one), then leaves the
 * screen; while signing in, Back cancels the request.
 */
export function PasswordPanel(props: PasswordPanelProps): JSX.Element {
  const { t, locale } = useI18n();
  const manager = useFocusManager();
  const services = useAuthServices();
  const uid = createUniqueId();
  const keyboardId = `ob-pw-kb-${uid}`;
  const usernameId = `ob-pw-user-${uid}`;
  const usersId = `ob-pw-users-${uid}`;

  const initial = untrack(() => props.initialUser);
  const hasChoice = (): boolean => props.users.length > 0;
  const [step, setStep] = createSignal<Step>(
    initial || untrack(() => props.users.length) === 0 ? 'form' : 'users',
  );
  /** The chosen known user, or `null` for "Other User" (name typed). */
  const [user, setUser] = createSignal<LoginUserHint | null>(initial ?? null);
  const [username, setUsername] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [field, setField] = createSignal<Field>(initial ? 'password' : 'username');
  const [status, setStatus] = createSignal<FormStatus>({ kind: 'idle' });
  const [chosenIndex, setChosenIndex] = createSignal(0);
  let controller: AbortController | undefined;
  let content: HTMLDivElement | undefined;
  let keyboardEl: HTMLDivElement | undefined;

  const busy = (): boolean => status().kind === 'busy';
  const cancel = (): void => {
    controller?.abort();
    controller = undefined;
  };
  onCleanup(cancel);

  const keyboardLayout = (): KeyboardLayoutName => (locale() === 'de' ? 'de' : 'en');
  const keyboardValue = (): string => (field() === 'username' ? username() : password());

  const fadeIn = (): void => {
    queueMicrotask(() => {
      if (!content) return;
      void animate(
        content,
        [
          { opacity: 0, transform: 'translate3d(0, 16px, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        'screen',
      );
    });
  };

  /**
   * One sign-in attempt. A failed request without an HTTP status can also be
   * a rejected password: reverse proxies often answer 401 with their own page
   * without CORS headers, which the browser reports as a network error. If
   * the server still answers, the credentials are the likely cause.
   */
  const signIn = async (
    name: string,
    pw: string,
    signal: AbortSignal,
  ): Promise<{ auth: AuthResult } | { problem: SignInProblem }> => {
    try {
      return { auth: await authenticateByName(props.api, name, pw, { signal }) };
    } catch (error) {
      const problem = classifySignInError(error);
      if (problem === 'unreachable' && !(error instanceof TimeoutError)) {
        if (await services.isReachable(props.server, signal)) return { problem: 'credentials' };
      }
      return { problem: signal.aborted ? 'aborted' : problem };
    }
  };

  const submit = (): void => {
    if (busy()) return;
    const name = user()?.name ?? username().trim();
    if (name === '') {
      setField('username');
      return;
    }
    cancel();
    const own = new AbortController();
    controller = own;
    setStatus({ kind: 'busy' });
    void signIn(name, password(), own.signal).then((result) => {
      if (controller !== own) return;
      controller = undefined;
      if ('auth' in result) {
        setStatus({ kind: 'idle' });
        props.onSuccess(result.auth);
        return;
      }
      if (result.problem === 'aborted') {
        setStatus({ kind: 'idle' });
        return;
      }
      setStatus({ kind: 'error', problem: result.problem });
      // Wrong password: back to the password, everything typed is kept.
      if (result.problem === 'credentials') setField('password');
    });
  };

  const chooseUser = (picked: PublicUser | null, index: number): void => {
    setChosenIndex(index);
    setUser(picked);
    setStatus({ kind: 'idle' });
    setPassword('');
    setField(picked ? 'password' : 'username');
    setStep('form');
    fadeIn();
    queueMicrotask(() => manager.focus(keyboardId));
    // Users without a password sign in right away.
    if (picked && !picked.hasPassword) submit();
  };

  const backToUsers = (): void => {
    setStep('users');
    setStatus({ kind: 'idle' });
    fadeIn();
    queueMicrotask(() => manager.focus(usersId));
  };

  const edit = (value: string): void => {
    if (busy()) return;
    if (field() === 'username') setUsername(value);
    else setPassword(value);
    if (status().kind === 'error') setStatus({ kind: 'idle' });
  };

  const done = (): void => {
    if (field() === 'username') {
      if (username().trim() !== '') setField('password');
      return;
    }
    submit();
  };

  useTypingEnter({
    active: () => step() === 'form' && focusInside(keyboardEl),
    onEnter: () => {
      done();
    },
  });

  const message = createMemo<StatusMessage | null>(() => {
    const s = status();
    if (s.kind === 'busy') return { tone: 'busy', title: t('auth.signingIn') };
    if (s.kind === 'error') {
      switch (s.problem) {
        case 'credentials':
          return { tone: 'error', title: t('auth.invalidCredentials') };
        case 'unreachable':
          return { tone: 'error', title: t('auth.unreachable', { server: props.server.name }) };
        case 'failed':
          return { tone: 'error', title: t('auth.failed') };
      }
    }
    return null;
  });

  return (
    <FocusGroup
      orientation="vertical"
      class="ob-password"
      onBack={() => {
        if (busy()) {
          cancel();
          setStatus({ kind: 'idle' });
          return true;
        }
        if (step() === 'form' && hasChoice() && !initial) {
          backToUsers();
          return true;
        }
        return false;
      }}
    >
      <header class="ob-header">
        <p class="ob-eyebrow">{props.server.name}</p>
        <h1 class="ob-title">
          {step() === 'users' ? t('auth.chooseUser') : t('auth.passwordTitle')}
        </h1>
        <Show when={props.notice}>
          <p class="ob-notice" data-testid="login-notice">
            {props.notice}
          </p>
        </Show>
      </header>

      <div ref={content} class="ob-password__content">
        <Switch>
          <Match when={step() === 'users'}>
            <div class="ob-users" data-testid="login-users">
              <TileRow
                id={usersId}
                count={props.users.length + 1}
                tileWidth={USER_TILE}
                gap={32}
                preferred={chosenIndex()}
              >
                <For each={props.users}>
                  {(u, i) => (
                    <ProfileTile
                      size={USER_AVATAR}
                      name={u.name}
                      testId={`login-user-${u.id}`}
                      art={<Avatar address={props.server.address} user={u} size={USER_AVATAR} />}
                      onSelect={() => {
                        chooseUser(u, i());
                      }}
                    />
                  )}
                </For>
                <ProfileTile
                  size={USER_AVATAR}
                  name={t('auth.otherUser')}
                  testId="login-user-other"
                  outlined
                  art={
                    <div class="pf-glyph">
                      <IconUser size={72} />
                    </div>
                  }
                  onSelect={() => {
                    chooseUser(null, props.users.length);
                  }}
                />
              </TileRow>
            </div>
          </Match>

          <Match when={step() === 'form'}>
            <FocusGroup
              orientation="horizontal"
              preferredChild={keyboardId}
              class="ob-columns ob-columns--form"
              data-testid="login-form"
            >
              <FocusGroup orientation="vertical" class="ob-column ob-password__form">
                <Show
                  when={user()}
                  fallback={
                    <FormField
                      id={usernameId}
                      testId="field-username"
                      label={t('auth.username')}
                      value={username()}
                      active={field() === 'username' && !busy()}
                      onActivate={() => setField('username')}
                      onSelect={() => manager.focus(keyboardId)}
                    />
                  }
                >
                  {(u) => <LoginUser address={props.server.address} user={u()} />}
                </Show>
                <FormField
                  testId="field-password"
                  label={t('auth.password')}
                  value={password()}
                  masked
                  active={field() === 'password' && !busy()}
                  onActivate={() => setField('password')}
                  onSelect={() => manager.focus(keyboardId)}
                />
                <StatusLine message={message()} testId="login-status" class="ob-status--compact" />
                <ButtonRow class="ob-actions">
                  <Button
                    label={t('auth.signIn')}
                    onSelect={() => {
                      submit();
                    }}
                  />
                </ButtonRow>
              </FocusGroup>
              <div
                ref={keyboardEl}
                class="ob-keyboard ob-keyboard--letters"
                classList={{ 'is-busy': busy() }}
              >
                <OnScreenKeyboard
                  id={keyboardId}
                  layout={keyboardLayout()}
                  value={keyboardValue()}
                  maxLength={128}
                  onInput={edit}
                  onDone={done}
                />
              </div>
            </FocusGroup>
          </Match>
        </Switch>
      </div>
    </FocusGroup>
  );
}

/** Text field that can be focused: OK (or moving onto it) makes it the keyboard's target. */
function FormField(props: {
  label: string;
  value: string;
  masked?: boolean;
  active: boolean;
  id?: string;
  testId?: string;
  onActivate: () => void;
  onSelect: () => void;
}): JSX.Element {
  const focusable = createFocusable({
    get id() {
      return props.id;
    },
    onFocus: () => {
      props.onActivate();
    },
    onSelect: () => {
      props.onActivate();
      props.onSelect();
    },
  });
  return (
    <div
      ref={focusable.ref}
      class="ob-field"
      data-testid={props.testId}
      data-active={props.active ? '' : undefined}
    >
      <TextField
        label={props.label}
        value={props.value}
        masked={props.masked}
        active={props.active}
        width={720}
      />
      <div class="ob-field__ring" aria-hidden="true" />
    </div>
  );
}

/** Re-login: the profile's look (custom name and avatar), the server's user name below if different. */
export function LoginUser(props: { address: string; user: LoginUserHint }): JSX.Element {
  const shown = (): string =>
    profileDisplayName({ user: props.user, appearance: props.user.appearance });
  return (
    <div class="ob-user" data-testid="login-user">
      <Avatar
        address={props.address}
        user={props.user}
        appearance={props.user.appearance}
        size={88}
      />
      <div class="ob-user__text">
        <div class="ob-user__name">{shown()}</div>
        <Show when={shown() !== props.user.name}>
          <div class="ob-user__account" data-testid="login-user-account">
            {props.user.name}
          </div>
        </Show>
      </div>
    </div>
  );
}
