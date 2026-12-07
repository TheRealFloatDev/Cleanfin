import {
  createUserSession,
  logout,
  profileDisplayName,
  type Profile,
  type ServerInfo,
} from '@cleanfin/core';
import { useFocusManager } from '@cleanfin/focus';
import { animate, Dialog, IconPlus, MenuItem, MenuList, Sheet } from '@cleanfin/ui';
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  untrack,
  type JSX,
} from 'solid-js';
import { CLIENT_INFO } from '../../bootstrap';
import { useI18n } from '../../i18n';
import { usePlatformServices } from '../../platform/context';
import { useRouter } from '../../router';
import { useProfiles } from '../../session';
import { IconUnlocked, isInsecureAddress } from '../onboarding/insecure';
import { displayAddress } from '../onboarding/services';
import { Avatar } from './Avatar';
import { ProfileEditSheet } from './ProfileEditSheet';
import { ProfileTile, TileRow } from './ProfileTile';
import { useExpiredProfiles } from './session-expiry';
import './profiles.css';

const AVATAR = 220;
const TILE = AVATAR + 80;
const GAP = 32;

/** Servers of the saved profiles, each once (most recently used first). */
function knownServers(profiles: readonly Profile[]): ServerInfo[] {
  const seen = new Set<string>();
  const out: ServerInfo[] = [];
  for (const p of profiles) {
    if (seen.has(p.server.id)) continue;
    seen.add(p.server.id);
    out.push(p.server);
  }
  return out;
}

/**
 * "Who's watching?": one round avatar per profile (server image, else
 * initials on a calm gradient), name and server below; the most recently
 * used profile is focused first. OK picks it (a short fade, then home); long
 * OK opens "Sign Out and Remove" (confirmed). A profile whose token was
 * rejected stays here marked "Signed out" and leads to a new sign-in for that
 * server and user. "Add Profile" offers the known servers or a new one.
 */
export function ProfilesScreen(): JSX.Element {
  const { t } = useI18n();
  const router = useRouter();
  const profiles = useProfiles();
  const expired = useExpiredProfiles();
  const manager = useFocusManager();
  const { device } = usePlatformServices();
  const uid = createUniqueId();
  const rowId = `pf-row-${uid}`;

  const [menuFor, setMenuFor] = createSignal<Profile | null>(null);
  const [confirmFor, setConfirmFor] = createSignal<Profile | null>(null);
  const [editFor, setEditFor] = createSignal<Profile | null>(null);
  const [adding, setAdding] = createSignal(false);
  // Keep the last subject while a sheet animates out.
  const [menuSubject, setMenuSubject] = createSignal<Profile | null>(null);
  const [leaving, setLeaving] = createSignal(false);
  let content: HTMLDivElement | undefined;
  let leaveAnimations: { cancel: () => void }[] = [];
  onCleanup(() => {
    for (const a of leaveAnimations) a.cancel();
  });

  const list = (): readonly Profile[] => profiles.profiles();
  /**
   * Tiles are keyed by profile id: a changed profile (renamed, recoloured)
   * updates its tile in place instead of replacing it, so focus stays on it.
   */
  const ids = createMemo(() => list().map((p) => p.id), [], {
    equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
  });
  const servers = createMemo(() => knownServers(list()));
  /** Most recently used first: the store keeps that order, so index 0. */
  const preferred = (): number => {
    const active = profiles.activeProfile();
    const index = active ? list().findIndex((p) => p.id === active.id) : 0;
    return Math.max(0, index);
  };

  /** Display name of the menu's profile, as stored now (it may have been renamed). */
  const subjectName = (): string => {
    const subject = menuSubject();
    if (!subject) return '';
    return profileDisplayName(list().find((p) => p.id === subject.id) ?? subject);
  };

  const openMenu = (profile: Profile): void => {
    setMenuSubject(profile);
    setMenuFor(profile);
  };

  const signIn = (profile: Profile): void => {
    router.push('login', {
      server: profile.server,
      reauth: {
        id: profile.user.id,
        name: profile.user.name,
        primaryImageTag: profile.user.primaryImageTag,
        // The look the profile has here; the server name stays for signing in.
        ...(profile.appearance ? { appearance: profile.appearance } : {}),
      },
    });
  };

  const choose = (profile: Profile, art: HTMLElement): void => {
    if (leaving()) return;
    if (expired.has(profile.id)) {
      signIn(profile);
      return;
    }
    if (profiles.activeProfile()?.id === profile.id) {
      // Opened from the top bar while this profile is active: just go back.
      if (!router.pop()) router.reset('home');
      return;
    }
    setLeaving(true);
    // Calm exit: everything fades, the chosen avatar lifts a little.
    const fade = content
      ? animate(content, [{ opacity: 1 }, { opacity: 0 }], 'screen', { easing: 'exit' })
      : null;
    const lift = animate(art, [{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }], 'screen');
    leaveAnimations = [lift, ...(fade ? [fade] : [])];
    void Promise.all([lift, fade]).then(() => {
      leaveAnimations = [];
      profiles.select(profile.id);
      // Still here (e.g. selection did not change the root): show the content again.
      setLeaving(false);
      if (content) content.style.opacity = '';
      art.style.transform = '';
    });
  };

  /**
   * Back: reached via Settings → "Switch Profile", return to the profile that
   * was active (if it is still here and signed in). Otherwise (cold start)
   * Back falls through to the screen: "Exit Cleanfin?".
   */
  const backToPrevious = (): boolean => {
    const id = profiles.returnTo();
    const previous = id ? list().find((p) => p.id === id) : undefined;
    if (!previous || expired.has(previous.id) || leaving()) return false;
    profiles.select(previous.id);
    return true;
  };

  /**
   * The confirmation replaces the menu: close the sheet first, open the
   * dialog once its focus scope is gone, so Back from the dialog lands on the
   * profile again (one step) and the panels never stack.
   */
  const askRemove = (): void => {
    const profile = menuFor();
    setMenuFor(null);
    if (!profile) return;
    setTimeout(() => {
      setConfirmFor(profile);
    }, 0);
  };

  /** Same as {@link askRemove}: the editor replaces the menu, never on top of it. */
  const askEdit = (): void => {
    const profile = menuFor();
    setMenuFor(null);
    if (!profile) return;
    setTimeout(() => {
      setEditFor(profile);
    }, 0);
  };

  const remove = (profile: Profile): void => {
    setConfirmFor(null);
    setMenuFor(null);
    expired.clear(profile.id);
    // Revoke the token in the background (best effort), remove at once.
    const session = createUserSession(profile, { device, client: CLIENT_INFO, timeoutMs: 5000 });
    void logout(session.api).catch(() => undefined);
    profiles.remove(profile.id);
    queueMicrotask(() => manager.focus(rowId));
  };

  return (
    <div class="pf-screen" data-testid="screen-profiles">
      <div ref={content} class="pf-content">
        <h1 class="pf-title">{t('profiles.title')}</h1>
        <TileRow
          id={rowId}
          count={list().length + 1}
          tileWidth={TILE}
          gap={GAP}
          preferred={preferred()}
          testId="profile-row"
          onBack={backToPrevious}
        >
          <For each={ids()}>
            {(id) => {
              // Rendered for ids of the list only, so the profile exists; the
              // last one found is kept while a removed tile is disposed.
              const first = untrack(list).find((p) => p.id === id);
              if (!first) return null;
              let last: Profile = first;
              const profile = (): Profile => {
                last = list().find((p) => p.id === id) ?? last;
                return last;
              };
              return (
                <ProfileTile
                  size={AVATAR}
                  name={profileDisplayName(profile())}
                  detail={profile().server.name}
                  insecureLabel={
                    isInsecureAddress(profile().server.address)
                      ? t('recovery.unencryptedHint')
                      : undefined
                  }
                  note={expired.has(id) ? t('profiles.expired') : undefined}
                  dimmed={expired.has(id)}
                  testId={`profile-${id}`}
                  art={
                    <Avatar
                      address={profile().server.address}
                      user={profile().user}
                      appearance={profile().appearance}
                      size={AVATAR}
                    />
                  }
                  onSelect={(art) => {
                    choose(profile(), art);
                  }}
                  onLongSelect={() => {
                    openMenu(profile());
                  }}
                />
              );
            }}
          </For>
          <ProfileTile
            size={AVATAR}
            name={t('profiles.add')}
            outlined
            testId="profile-add"
            art={
              <div class="pf-glyph">
                <IconPlus size={80} />
              </div>
            }
            onSelect={() => setAdding(true)}
          />
        </TileRow>
      </div>

      <Sheet
        open={menuFor() !== null}
        onClose={() => setMenuFor(null)}
        title={subjectName()}
        subtitle={menuSubject()?.server.name}
        id={`pf-menu-${uid}`}
      >
        <MenuList checkColumn={false}>
          <MenuItem
            label={t('profiles.edit')}
            id={`pf-menu-edit-${uid}`}
            onSelect={() => {
              askEdit();
            }}
          />
          <MenuItem
            label={t('profiles.removeAction')}
            id={`pf-menu-remove-${uid}`}
            onSelect={() => {
              askRemove();
            }}
          />
        </MenuList>
      </Sheet>

      <Dialog
        open={confirmFor() !== null}
        title={t('profiles.removeConfirmTitle', { name: subjectName() })}
        message={t('profiles.removeConfirmBody', { name: subjectName() })}
        onClose={() => setConfirmFor(null)}
        id={`pf-confirm-${uid}`}
        actions={[
          { label: t('common.cancel'), preferred: true, onSelect: () => setConfirmFor(null) },
          {
            label: t('common.remove'),
            onSelect: () => {
              const profile = confirmFor();
              if (profile) remove(profile);
            },
          },
        ]}
      />

      <ProfileEditSheet
        profile={editFor()}
        onClose={() => setEditFor(null)}
        onSave={(profile, patch) => {
          setEditFor(null);
          profiles.updateAppearance(profile.id, patch);
        }}
        id={`pf-edit-${uid}`}
      />

      <Sheet
        open={adding()}
        onClose={() => setAdding(false)}
        title={t('profiles.add')}
        subtitle={t('profiles.addSubtitle')}
        id={`pf-add-${uid}`}
        width={760}
      >
        <MenuList checkColumn={false}>
          <For each={servers()}>
            {(server) => (
              <MenuItem
                label={server.name}
                icon={isInsecureAddress(server.address) ? IconUnlocked : undefined}
                detail={
                  isInsecureAddress(server.address)
                    ? `${displayAddress(server.address)} · ${t('recovery.unencrypted')}`
                    : displayAddress(server.address)
                }
                onSelect={() => {
                  setAdding(false);
                  router.push('login', { server });
                }}
              />
            )}
          </For>
          <MenuItem
            label={t('profiles.newServer')}
            icon={IconPlus}
            onSelect={() => {
              setAdding(false);
              router.push('onboarding', { addServer: true });
            }}
          />
        </MenuList>
      </Sheet>
    </div>
  );
}
