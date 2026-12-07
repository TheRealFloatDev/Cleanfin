import {
  BACK_SWALLOWED,
  compareDomOrder,
  createFocusManager,
  FocusProvider,
  type FocusManager,
} from '@cleanfin/focus';
import type { UiSoundController, UiSoundEngine } from '@cleanfin/ui';
import { createEffect, ErrorBoundary, on, onCleanup, type JSX } from 'solid-js';
import type { AppServices } from './bootstrap';
import { DebugOverlay } from './dev/DebugOverlay';
import { DevPlayerStart } from './dev/DevPlayerStart';
import { I18nProvider, resolveLocale } from './i18n';
import { fromSubscribable, PlatformProvider } from './platform/context';
import {
  createRouter,
  defaultTransitionDriver,
  isScreenScope,
  RouterProvider,
  RouterView,
  type RouterInternals,
  type TransitionDriver,
} from './router';
import type { ScreenParams } from './screens/params';
import { handleUnauthorized } from './screens/profiles/session-expiry';
import { screens } from './screens/registry';
import {
  bindQueryFocusToVisibility,
  decideStartScreen,
  rootScreenForChange,
  SessionProvider,
  takeRestartResume,
  useProfiles,
} from './session';
import { SettingsProvider } from './settings';
import { ErrorScreen } from './shell/ErrorScreen';
import { ExitPrompt } from './shell/ExitPrompt';
import { createLayers, LayerHost, LayersProvider, type LayersApi } from './shell/layers';
import { UiTexts } from './shell/UiTexts';
import { Stage } from './Stage';
import { bindUiSounds, isPlayerScreen, uiSounds } from './ui-sounds/ui-sounds';

export interface AppProps {
  services: AppServices;
  /**
   * Back on the root screen. Default: a modal "Exit Cleanfin?" prompt whose
   * "Exit" calls `platform.exit()`.
   */
  onExitRequest?: () => void;
  /** Router tuning (tests): transitions, frame scheduling, stack depth. */
  routerOptions?: {
    driver?: TransitionDriver;
    schedule?: (cb: () => void) => void;
    maxDepth?: number;
    /** See `RouterOptions.selectGuardMs`. */
    selectGuardMs?: number;
  };
  /**
   * Created by the app if not given (tests may pass their own; a manager
   * passed in reports no navigation sounds).
   */
  focusManager?: FocusManager;
  /** Navigation sounds. Default: the app-wide engine (tests pass a fake). */
  uiSounds?: UiSoundEngine;
}

/**
 * Root component: providers (platform → settings → i18n → focus → session →
 * router → layers), the 1920×1080 stage with the screen stack, the global
 * layer stack above it and (development only) the debug overlay.
 */
export function App(props: AppProps): JSX.Element {
  // eslint-disable-next-line solid/reactivity -- services are created once
  const services = props.services;
  const { platform, settings, profileStore } = services;
  /** Set once the router exists (sounds need the active screen). */
  const sounds: { controller?: UiSoundController } = {};
  const manager =
    // eslint-disable-next-line solid/reactivity -- read once
    props.focusManager ??
    createFocusManager({
      compareOrder: compareDomOrder,
      onNavigate: (event) => sounds.controller?.handle(event),
    });
  const layers = createLayers();
  // eslint-disable-next-line solid/reactivity -- read once
  const tuning = props.routerOptions ?? {};

  let exitPromptOpen = false;
  const openExitPrompt = (): void => {
    if (exitPromptOpen) return;
    exitPromptOpen = true;
    layers.open(
      (close) => (
        <ExitPrompt
          onStay={close}
          onExit={() => {
            close();
            platform.exit();
          }}
        />
      ),
      {
        kind: 'modal',
        onClose: () => {
          exitPromptOpen = false;
        },
      },
    );
  };

  // Restarted from Settings (codec changes): back to that profile and page.
  const resume = takeRestartResume(
    platform.storage,
    profileStore.get().profiles.map((p) => p.id),
  );
  if (resume) profileStore.setActiveProfile(resume.profileId);
  const snapshot = profileStore.get();
  const router = createRouter<ScreenParams>({
    initial: resume
      ? { screen: 'settings', params: { page: resume.page } }
      : {
          screen: decideStartScreen({
            profileCount: snapshot.profiles.length,
            activeProfileId: snapshot.activeProfileId,
          }),
        },
    maxDepth: tuning.maxDepth,
    driver: tuning.driver ?? defaultTransitionDriver,
    schedule: tuning.schedule,
    selectGuardMs: tuning.selectGuardMs,
    onExitRequest: () => {
      if (props.onExitRequest) props.onExitRequest();
      else openExitPrompt();
    },
  });

  const visibility = fromSubscribable(platform.visibility);
  sounds.controller = bindUiSounds({
    // eslint-disable-next-line solid/reactivity -- read once
    engine: props.uiSounds ?? uiSounds(),
    settings,
    isPlayerActive: () => isPlayerScreen(router),
    isHidden: () => visibility() === 'hidden',
    platformId: platform.id,
  });

  /** Back that nothing in the focus tree handled (focus outside screens, or none). */
  const onUnhandledBack = (): boolean | typeof BACK_SWALLOWED => {
    const scope = manager.activeScope();
    // A modal layer without its own back handling: swallow, never pop the screen behind it.
    if (scope !== manager.root && !isScreenScope(scope)) return BACK_SWALLOWED;
    return router.back();
  };

  onCleanup(bindQueryFocusToVisibility(platform.visibility));
  onCleanup(() => {
    router.settle();
  });

  return (
    <PlatformProvider
      services={{
        platform,
        device: services.device,
        capabilityOverrides: services.capabilityOverrides,
      }}
    >
      <SettingsProvider store={settings}>
        <I18nProvider locale={() => resolveLocale(settings.settings.language)}>
          <FocusProvider
            manager={manager}
            mapKey={(e) => platform.mapKey(e)}
            input={{ onUnhandledBack }}
          >
            <SessionProvider
              store={profileStore}
              device={services.device}
              client={services.client}
              queryClient={services.queryClient}
              profileStorage={platform.storage}
              onUnauthorized={(profile) => {
                handleUnauthorized({ store: profileStore, storage: platform.storage }, profile.id);
              }}
            >
              <RouterProvider router={router}>
                <LayersProvider layers={layers}>
                  <UiTexts>
                    <Stage>
                      <ErrorBoundary
                        fallback={(error: unknown, reset) => (
                          <ErrorScreen error={error} onRetry={reset} />
                        )}
                      >
                        <Shell router={router} layers={layers} />
                      </ErrorBoundary>
                      {renderDevTools()}
                    </Stage>
                  </UiTexts>
                </LayersProvider>
              </RouterProvider>
            </SessionProvider>
          </FocusProvider>
        </I18nProvider>
      </SettingsProvider>
    </PlatformProvider>
  );
}

/**
 * Development only. Decided outside JSX so the minifier folds the condition
 * and drops the overlay module from production bundles (`{DEV && <X />}`
 * inside JSX would survive as a memo).
 */
const renderDevTools: () => JSX.Element = import.meta.env.DEV
  ? () => (
      <>
        <DebugOverlay />
        <DevPlayerStart />
      </>
    )
  : () => null;

/** Screens + layers, and the root-screen switch on profile changes. */
function Shell(props: { router: RouterInternals<ScreenParams>; layers: LayersApi }): JSX.Element {
  const profiles = useProfiles();
  createEffect(
    on(
      () => {
        const s = profiles.snapshot();
        return { profileCount: s.profiles.length, activeProfileId: s.activeProfileId };
      },
      (next, previous) => {
        if (!previous) return;
        const target = rootScreenForChange(previous, next);
        if (target) {
          props.layers.closeAll();
          props.router.reset(target);
        }
      },
    ),
  );

  return (
    <>
      <RouterView
        router={props.router}
        screens={screens}
        renderError={(error, reset) => (
          <ErrorScreen
            error={error}
            onRetry={reset}
            onHome={
              profiles.activeProfile()
                ? () => {
                    props.router.reset('home');
                  }
                : undefined
            }
          />
        )}
      />
      <div class="cf-layers">
        <LayerHost />
      </div>
    </>
  );
}
