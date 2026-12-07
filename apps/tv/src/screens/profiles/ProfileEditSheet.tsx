import {
  getUserAvatarUrl,
  MAX_PROFILE_NAME_LENGTH,
  normalizeProfileName,
  PROFILE_COLORS,
  profileDisplayName,
  type Profile,
  type ProfileAppearance,
  type ProfileAppearancePatch,
  type ProfileColor,
} from '@cleanfin/core';
import { createFocusable, FocusGroup, useFocusManager } from '@cleanfin/focus';
import {
  Button,
  ButtonRow,
  OnScreenKeyboard,
  Sheet,
  Swatch,
  TextField,
  type KeyboardLayoutName,
} from '@cleanfin/ui';
import { createEffect, createSignal, createUniqueId, For, on, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { focusInside, useTypingEnter } from '../onboarding/typing-enter';
import { Avatar, avatarGradient, initials, profileColorGradient } from './Avatar';
import './profiles.css';

/** What the avatar shows: the default look, the server image, or a palette colour. */
export type AvatarChoice = 'default' | 'image' | ProfileColor;

const PREVIEW = 168;
const SWATCH = 56;

/** The choice an appearance stands for (inverse of {@link choicePatch}). */
export function choiceOf(appearance: ProfileAppearance | undefined): AvatarChoice {
  if (appearance?.avatar === 'image') return 'image';
  return appearance?.color ?? 'default';
}

function choicePatch(choice: AvatarChoice): ProfileAppearancePatch {
  if (choice === 'default') return { color: null, avatar: null };
  if (choice === 'image') return { color: null, avatar: 'image' };
  return { color: choice, avatar: null };
}

function choiceAppearance(choice: AvatarChoice): ProfileAppearance {
  if (choice === 'default') return {};
  if (choice === 'image') return { avatar: 'image' };
  return { color: choice };
}

export interface ProfileEditSheetProps {
  /** The profile being edited; `null` closes the sheet. */
  profile: Profile | null;
  /** "Done": the changes, applied by the caller. */
  onSave: (profile: Profile, patch: ProfileAppearancePatch) => void;
  /** Back, "Cancel" or a click on the background: nothing changes. */
  onClose: () => void;
  id?: string;
}

/**
 * "Edit Profile": a local name and avatar look for a profile (stored in
 * Cleanfin only). Live preview, the name typed with the on-screen keyboard
 * (empty = the server's name), a row of colour swatches ("Default", the
 * server's picture if there is one, the palette). "Done" (or ✓ on the
 * keyboard) applies, Back cancels.
 */
export function ProfileEditSheet(props: ProfileEditSheetProps): JSX.Element {
  const { t, locale } = useI18n();
  const manager = useFocusManager();
  const uid = createUniqueId();
  const keyboardId = `pf-edit-kb-${uid}`;

  // Keep the last subject while the sheet animates out.
  const [subject, setSubject] = createSignal<Profile | null>(null);
  const [name, setName] = createSignal('');
  /** The name was typed in: only then is a custom name written. */
  const [edited, setEdited] = createSignal(false);
  const [choice, setChoice] = createSignal<AvatarChoice>('default');
  let keyboardEl: HTMLDivElement | undefined;

  createEffect(
    on(
      () => props.profile,
      (profile) => {
        if (!profile) return;
        setSubject(profile);
        setName(initialName(profile));
        setEdited(false);
        setChoice(choiceOf(profile.appearance));
      },
    ),
  );

  const open = (): boolean => props.profile !== null;
  const user = (): Profile['user'] => subject()?.user ?? { id: '', name: '' };
  /** The custom name as it would be stored (untouched: the current one). */
  const customName = (): string | undefined => {
    if (!edited()) {
      const current = subject()?.appearance?.displayName;
      return current === undefined ? undefined : normalizeProfileName(current);
    }
    const typed = normalizeProfileName(name());
    return typed !== undefined && typed !== user().name ? typed : undefined;
  };
  /** The look being edited, as it would be stored. */
  const draft = (): ProfileAppearance => {
    const custom = customName();
    return {
      ...(custom !== undefined ? { displayName: custom } : {}),
      ...choiceAppearance(choice()),
    };
  };
  const shownName = (): string => profileDisplayName({ user: user(), appearance: draft() });

  const done = (): void => {
    const profile = props.profile;
    if (!profile) return;
    props.onSave(profile, {
      // An untouched field never creates (or changes) a custom name.
      ...(edited() ? { displayName: customName() ?? null } : {}),
      ...choicePatch(choice()),
    });
  };

  useTypingEnter({
    active: () => open() && focusInside(keyboardEl),
    onEnter: done,
  });

  const keyboardLayout = (): KeyboardLayoutName => (locale() === 'de' ? 'de' : 'en');
  const choices = (): AvatarChoice[] => [
    'default',
    ...(user().primaryImageTag ? (['image'] as const) : []),
    ...PROFILE_COLORS,
  ];
  const selectedIndex = (): number => Math.max(0, choices().indexOf(choice()));
  const swatchLabel = (c: AvatarChoice): string =>
    c === 'default'
      ? t('profiles.colorDefault')
      : c === 'image'
        ? t('profiles.colorImage')
        : t(`profiles.colors.${c}`);

  return (
    <Sheet
      open={open()}
      onClose={() => {
        props.onClose();
      }}
      title={t('profiles.editTitle')}
      subtitle={subject()?.server.name}
      id={props.id}
      width={1520}
      class="pf-edit-sheet"
    >
      <FocusGroup
        orientation="horizontal"
        preferredChild={keyboardId}
        class="pf-edit"
        data-testid="profile-edit"
      >
        <FocusGroup orientation="vertical" class="pf-edit__form">
          <div class="pf-edit__identity">
            <div class="pf-edit__preview" data-testid="profile-edit-preview">
              <Show when={subject()}>
                {(profile) => (
                  <Avatar
                    address={profile().server.address}
                    user={profile().user}
                    appearance={draft()}
                    size={PREVIEW}
                  />
                )}
              </Show>
            </div>
            <NameField
              label={t('profiles.nameLabel')}
              value={name()}
              placeholder={user().name}
              testId="profile-edit-name"
              onSelect={() => manager.focus(keyboardId)}
            />
          </div>

          <div class="pf-edit__label">{t('profiles.colorLabel')}</div>
          <FocusGroup
            orientation="horizontal"
            rememberLast={false}
            preferredChild={selectedIndex()}
            class="pf-edit__swatches"
            data-testid="profile-edit-swatches"
          >
            <For each={choices()}>
              {(c) => (
                <Swatch
                  label={swatchLabel(c)}
                  size={SWATCH}
                  selected={choice() === c}
                  outlined={c === 'default'}
                  background={
                    c === 'image'
                      ? avatarGradient(user().name)
                      : c === 'default'
                        ? undefined
                        : profileColorGradient(c)
                  }
                  image={c === 'image' ? avatarImage(subject(), SWATCH) : undefined}
                  testId={`profile-edit-swatch-${c}`}
                  onSelect={() => setChoice(c)}
                >
                  <Show when={c === 'default'}>
                    <span class="pf-edit__swatch-initials">{initials(shownName())}</span>
                  </Show>
                </Swatch>
              )}
            </For>
          </FocusGroup>

          <p class="pf-edit__note">{t('profiles.localOnly')}</p>
          {/* Entered on "Done" (not the button nearest to the swatch above). */}
          <ButtonRow class="pf-edit__actions" preferred={0}>
            <Button label={t('common.done')} onSelect={done} />
            <Button
              label={t('common.cancel')}
              variant="secondary"
              onSelect={() => {
                props.onClose();
              }}
            />
          </ButtonRow>
        </FocusGroup>

        <div ref={keyboardEl} class="pf-edit__keyboard">
          <OnScreenKeyboard
            id={keyboardId}
            layout={keyboardLayout()}
            value={name()}
            maxLength={MAX_PROFILE_NAME_LENGTH}
            onInput={(value) => {
              setEdited(true);
              setName(value);
            }}
            onDone={done}
          />
        </div>
      </FocusGroup>
    </Sheet>
  );
}

/**
 * What the name field starts with: the custom name, else the server's name
 * if it can be typed as is (at most 24 characters, no surrounding spaces).
 * A longer server name stays empty and shows as the placeholder: the first
 * key starts a new name instead of editing a cut-off one.
 */
export function initialName(profile: Pick<Profile, 'user' | 'appearance'>): string {
  const custom = profile.appearance?.displayName;
  const name = custom === undefined ? undefined : normalizeProfileName(custom);
  if (name !== undefined) return name;
  return normalizeProfileName(profile.user.name) === profile.user.name ? profile.user.name : '';
}

/** The server's user picture for a swatch, if the user has one. */
function avatarImage(profile: Profile | null, size: number): string | undefined {
  if (!profile) return undefined;
  return getUserAvatarUrl({ address: profile.server.address }, profile.user, {
    maxWidth: Math.round(size * 1.5),
    quality: 90,
  });
}

/** The name field: focusable, OK hands over to the keyboard. */
function NameField(props: {
  label: string;
  value: string;
  placeholder: string;
  testId?: string;
  onSelect: () => void;
}): JSX.Element {
  const focusable = createFocusable({
    onSelect: () => {
      props.onSelect();
    },
  });
  return (
    <div ref={focusable.ref} class="pf-edit__field" data-testid={props.testId}>
      <TextField
        label={props.label}
        value={props.value}
        placeholder={props.placeholder}
        active
        width={640}
      />
      <div class="pf-edit__field-ring" aria-hidden="true" />
    </div>
  );
}
