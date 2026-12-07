import {
  createUserSession,
  getItems,
  logout,
  profileDisplayName,
  type MediaItem,
} from '@cleanfin/core';
import { FocusGroup, useFocusManager } from '@cleanfin/focus';
import type { WebosPlatform } from '@cleanfin/platform';
import {
  animate,
  Dialog,
  IconInfo,
  type MotionKeyframe,
  type SoundLab,
  type SoundLabVariant,
} from '@cleanfin/ui';
import { useQuery } from '@tanstack/solid-query';
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  onMount,
  Show,
  untrack,
  type Accessor,
  type JSX,
  type Setter,
} from 'solid-js';
import { CLIENT_INFO } from '../../bootstrap';
import { backdropUrl } from '../../data/images';
import { useI18n } from '../../i18n';
import { usePlatformServices } from '../../platform/context';
import type { ScreenProps } from '../../router';
import { useActiveSession, useProfiles, writeRestartResume } from '../../session';
import { capabilitiesDiffer, capabilityOverridesFrom, useSettings } from '../../settings';
import { TopNav, useSectionBack } from '../../shell/TopNav';
import { IconUnlocked, isInsecureAddress } from '../onboarding/insecure';
import { Avatar } from '../profiles/Avatar';
import { ProfileEditSheet } from '../profiles/ProfileEditSheet';
import { useToast } from '../../shell/layers';
import { openSoundLab, uiSounds } from '../../ui-sounds/ui-sounds';
import type { SoundOutputInfo } from './sound-info';
import type { ScreenParams } from '../params';
import {
  advancedPage,
  mainPage,
  type DeviceDetails,
  type PagesContext,
  type ProfileInfo,
} from './pages';
import { SettingsList } from './SettingsList';
import { SubtitlePreview } from './SubtitlePreview';
import type { SettingsPage, SettingsRow } from './types';
import './settings.css';

interface PageEntry {
  readonly page: SettingsPage;
  readonly id: string;
  el?: HTMLElement;
  readonly leaving: Accessor<boolean>;
  readonly setLeaving: Setter<boolean>;
}

/** Sub-pages slide in from the right and back out to it; the page below steps aside to the left. */
const SHIFT = 56;
const IN_FROM_RIGHT: MotionKeyframe[] = [
  { opacity: 0, transform: `translate3d(${String(SHIFT)}px, 0, 0)` },
  { opacity: 1, transform: 'translate3d(0, 0, 0)' },
];
const OUT_TO_LEFT: MotionKeyframe[] = [
  { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  { opacity: 0, transform: `translate3d(${String(-SHIFT)}px, 0, 0)` },
];

/**
 * Settings, tvOS style: a calm list on the right (current values in
 * secondary text), a large quiet title and explanation of the focused row on
 * the left. Choices open in place as a sub-list; Back returns to the row.
 * Every change is applied and stored at once.
 */
export function SettingsScreen(props: ScreenProps<ScreenParams['settings']>): JSX.Element {
  const i18n = useI18n();
  const { t } = i18n;
  const settings = useSettings();
  const services = usePlatformServices();
  const profiles = useProfiles();
  const session = useActiveSession();
  const manager = useFocusManager();
  const toast = useToast();
  const uid = createUniqueId();

  // ---- page stack -------------------------------------------------------------------
  let counter = 0;
  const [stack, setStack] = createSignal<readonly PageEntry[]>([]);
  const visible = createMemo(() => stack().filter((entry) => !entry.leaving()));
  const top = (): PageEntry | undefined => visible()[visible().length - 1];
  const depth = (): number => visible().length;

  const [focusedRow, setFocusedRow] = createSignal<SettingsRow | null>(null);
  const [inList, setInList] = createSignal(false);
  const [confirm, setConfirm] = createSignal<'signOut' | 'reset' | null>(null);
  const [editing, setEditing] = createSignal(false);

  const makeEntry = (page: SettingsPage): PageEntry => {
    const [leaving, setLeaving] = createSignal(false);
    counter += 1;
    return { page, id: `st-${uid}-${page.key}-${String(counter)}`, leaving, setLeaving };
  };

  const push = (page: SettingsPage): void => {
    const below = top();
    const entry = makeEntry(page);
    // Pages still sliding out are dropped at once (fast double Back + OK).
    setStack((list) => [...list.filter((e) => !e.leaving()), entry]);
    manager.focus(entry.id);
    if (entry.el) void animate(entry.el, IN_FROM_RIGHT, 'screen');
    if (below?.el) void animate(below.el, OUT_TO_LEFT, 'screen', { easing: 'exit' });
  };

  const pop = (): boolean => {
    const list = visible();
    const leaving = list[list.length - 1];
    const below = list[list.length - 2];
    if (!leaving || !below) return false;
    leaving.setLeaving(true);
    manager.focus(below.id);
    if (below.el) void animate(below.el, [...OUT_TO_LEFT].reverse(), 'screen');
    const remove = (): void => {
      setStack((current) => current.filter((e) => e !== leaving));
    };
    if (leaving.el) {
      void animate(leaving.el, [...IN_FROM_RIGHT].reverse(), 'fade', { easing: 'exit' }).then(
        remove,
      );
    } else remove();
    return true;
  };

  // ---- data for the pages ---------------------------------------------------------------
  const restartPending = (): boolean =>
    capabilitiesDiffer(services.capabilityOverrides, capabilityOverridesFrom(settings.settings));

  const profile = (): ProfileInfo => ({
    // `session.profile` is the stored profile now: a rename shows at once.
    userName: profileDisplayName(session.profile),
    serverName: session.profile.server.name,
    serverVersion: session.profile.server.version,
    insecure: isInsecureAddress(session.profile.server.address),
  });

  const [device, setDevice] = createSignal<DeviceDetails>({});
  onMount(() => {
    const platform = services.platform;
    platform.getMediaCapabilities().then(
      (capabilities) => setDevice((d) => ({ ...d, capabilities })),
      () => undefined,
    );
    const webos = platform as Partial<WebosPlatform>;
    if (platform.id === 'webos' && typeof webos.getSystemInfo === 'function') {
      webos.getSystemInfo().then(
        (info) =>
          setDevice((d) => ({ ...d, model: info.modelName, webosVersion: info.webosVersion })),
        () => undefined,
      );
    }
  });

  // The navigation sounds' diagnostics: refreshed twice a second while the
  // Advanced page is open (the WebAudio clock check compares two readings).
  const [uiSound, setUiSound] = createSignal<SoundOutputInfo | undefined>(undefined, {
    equals: false,
  });
  const advancedOpen = createMemo(() => stack().some((entry) => entry.page.key === 'advanced'));
  createEffect(() => {
    if (!advancedOpen()) return;
    const read = (): void => {
      try {
        setUiSound({
          ...uiSounds().diagnostics(),
          env: {
            visibility: services.platform.visibility.get(),
            documentState: typeof document === 'undefined' ? '?' : document.visibilityState,
          },
        });
      } catch {
        setUiSound(undefined);
      }
    };
    read();
    const timer = setInterval(read, 500);
    onCleanup(() => {
      clearInterval(timer);
    });
  });

  // The sound lab: while its page is open the engine is torn down (contexts
  // closed, navigation sounds off); leaving the page (or the screen) brings
  // the selected engine back. Its statuses are read four times a second.
  const [labTick, setLabTick] = createSignal(0);
  let soundLab: SoundLab | null = null;
  const labOpen = createMemo(() => visible().some((entry) => entry.page.key === 'soundLab'));
  createEffect(() => {
    if (!labOpen()) return;
    const handle = openSoundLab(uiSounds(), {
      onChange: () => setLabTick((n) => n + 1),
    });
    soundLab = handle.lab;
    const timer = setInterval(() => setLabTick((n) => n + 1), 250);
    onCleanup(() => {
      clearInterval(timer);
      soundLab = null;
      handle.close();
      setLabTick((n) => n + 1);
    });
  });

  // A still from the library behind the subtitle preview (loaded when first needed).
  const [previewWanted, setPreviewWanted] = createSignal(false);
  const previewItems = useQuery(() => ({
    queryKey: session.key('settings', 'previewStill'),
    queryFn: ({ signal }) =>
      getItems(session, {
        includeItemTypes: ['Movie', 'Series'],
        recursive: true,
        sortBy: ['Random'],
        limit: 12,
        signal,
      }),
    enabled: previewWanted(),
    staleTime: Infinity,
  }));
  const previewImage = (): string | undefined => {
    const items: readonly MediaItem[] = previewItems.data?.items ?? [];
    for (const item of items) {
      const url = backdropUrl(session.api, item);
      if (url) return url;
    }
    return undefined;
  };

  const subtitleAside = (): JSX.Element => {
    setPreviewWanted(true);
    const row = focusedRow();
    return (
      <div class="st-aside__preview">
        <SubtitlePreview
          style={{ ...settings.settings.subtitleStyle, ...row?.preview }}
          text={t('settingsScreen.subtitleStyle.preview')}
          image={previewImage()}
        />
        <AsideText
          title={row?.title?.() ?? row?.label() ?? t('settingsScreen.subtitleStyle.label')}
          description={row?.description?.()}
        />
      </div>
    );
  };

  const profileAside = (): JSX.Element => {
    const info = profile();
    return (
      <div class="st-aside__profile">
        <Avatar
          address={session.profile.server.address}
          user={session.profile.user}
          appearance={session.profile.appearance}
          size={176}
        />
        <h2 class="st-aside__title">{info.userName}</h2>
        <p class="st-aside__text">
          {t('settingsScreen.profile.description', { server: info.serverName })}
          <br />
          {t('settingsScreen.profile.version', { version: info.serverVersion })}
        </p>
        <Show when={info.insecure}>
          <p class="st-aside__warning">
            <IconUnlocked size={28} class="st-aside__warning-icon" />
            <span>
              <strong>{t('settingsScreen.profile.insecure')}</strong>
              <br />
              {t('settingsScreen.profile.insecureHint')}
            </span>
          </p>
        </Show>
      </div>
    );
  };

  const ctx: PagesContext = {
    i18n,
    settings,
    platform: services.platform,
    deviceName: services.device.deviceName,
    appVersion: __APP_VERSION__,
    restartPending,
    profile,
    device,
    uiSound,
    soundLabStatus: (variant: SoundLabVariant) => {
      labTick();
      return soundLab?.status(variant);
    },
    runSoundLab: (variant: SoundLabVariant) => {
      soundLab?.run(variant);
    },
    profileAside,
    subtitleAside,
    push,
    pop: () => {
      pop();
    },
    switchProfile: () => {
      profiles.deactivate();
    },
    editProfile: () => setEditing(true),
    askSignOut: () => setConfirm('signOut'),
    askReset: () => setConfirm('reset'),
    restart: () => {
      // Come back to this profile and this page after the restart.
      writeRestartResume(services.platform.storage, {
        profileId: session.profileId,
        page: 'advanced',
      });
      window.location.reload();
    },
  };

  // Back after a restart: the Advanced page is open again (Back leads to the main list).
  // eslint-disable-next-line solid/reactivity -- the start page is read once
  const startPage = props.params?.page;
  setStack(
    startPage === 'advanced'
      ? [makeEntry(mainPage(ctx)), makeEntry(advancedPage(ctx))]
      : [makeEntry(mainPage(ctx))],
  );

  // A change that could not be stored (storage full or unavailable) is said once per change.
  createEffect(
    on(
      settings.saveFailures,
      () => {
        toast.show(t('settingsScreen.saveFailed'), { icon: IconInfo });
      },
      { defer: true },
    ),
  );

  const signOut = (): void => {
    setConfirm(null);
    const current = session.profile;
    // Revoke the token in the background (best effort); remove the profile at once.
    const user = createUserSession(current, {
      device: services.device,
      client: CLIENT_INFO,
      timeoutMs: 5000,
    });
    void logout(user.api).catch(() => undefined);
    profiles.remove(current.id);
  };

  // ---- view ---------------------------------------------------------------------------------
  const aside = (): JSX.Element => {
    const row = inList() ? focusedRow() : null;
    return (
      <Show
        when={row}
        keyed
        fallback={
          <div class="st-aside__content">
            <AsideText title={t('settingsScreen.title')} description={t('settingsScreen.intro')} />
          </div>
        }
      >
        {(current) => (
          <div class="st-aside__content">
            {current.aside ? (
              current.aside()
            ) : (
              <AsideText
                title={current.title?.() ?? current.label()}
                description={current.description?.()}
              />
            )}
          </div>
        )}
      </Show>
    );
  };

  // Back: a sub-page closes first (st-pages); then the top bar; there → Home.
  const onBack = useSectionBack();

  return (
    <div class="st-screen" data-testid="screen-settings">
      <FocusGroup orientation="vertical" class="st-screen__focus" onBack={onBack}>
        <TopNav active="settings" visible={depth() <= 1} />
        <div class="st-aside">{aside()}</div>
        <FocusGroup
          orientation="vertical"
          class="st-pages"
          onFocus={() => setInList(true)}
          onBlur={() => setInList(false)}
          onBack={() => pop()}
        >
          <For each={stack()}>
            {(entry) => (
              <div
                ref={(el) => {
                  entry.el = el;
                }}
                class="st-page"
                classList={{
                  'is-below': !entry.leaving() && entry !== top(),
                  'is-leaving': entry.leaving(),
                }}
                aria-hidden={entry === top() ? undefined : 'true'}
              >
                <Show when={entry.page.key !== 'main'}>
                  <h1 class="st-page__title">{entry.page.title()}</h1>
                </Show>
                <SettingsList
                  id={entry.id}
                  page={entry.page}
                  active={entry === top()}
                  onRowFocus={(row) => {
                    if (untrack(top) === entry) setFocusedRow(row);
                  }}
                />
              </div>
            )}
          </For>
        </FocusGroup>
      </FocusGroup>
      <ProfileEditSheet
        profile={editing() ? session.profile : null}
        onClose={() => setEditing(false)}
        onSave={(profile, patch) => {
          setEditing(false);
          profiles.updateAppearance(profile.id, patch);
        }}
        id={`st-edit-${uid}`}
      />
      <Dialog
        open={confirm() === 'signOut'}
        title={t('settingsScreen.profile.signOutTitle', { server: profile().serverName })}
        message={t('settingsScreen.profile.signOutBody', { user: profile().userName })}
        onClose={() => setConfirm(null)}
        id={`st-signout-${uid}`}
        actions={[
          { label: t('common.cancel'), preferred: true, onSelect: () => setConfirm(null) },
          { label: t('settingsScreen.profile.signOut'), onSelect: signOut },
        ]}
      />
      <Dialog
        open={confirm() === 'reset'}
        title={t('settingsScreen.reset.title')}
        message={t('settingsScreen.reset.body')}
        onClose={() => setConfirm(null)}
        id={`st-reset-${uid}`}
        actions={[
          { label: t('common.cancel'), preferred: true, onSelect: () => setConfirm(null) },
          {
            label: t('settingsScreen.reset.confirm'),
            onSelect: () => {
              batch(() => {
                setConfirm(null);
                settings.reset();
              });
            },
          },
        ]}
      />
    </div>
  );
}

function AsideText(props: { title: string; description?: string }): JSX.Element {
  return (
    <>
      <h2 class="st-aside__title">{props.title}</h2>
      <Show when={props.description}>
        <p class="st-aside__text">{props.description}</p>
      </Show>
    </>
  );
}
