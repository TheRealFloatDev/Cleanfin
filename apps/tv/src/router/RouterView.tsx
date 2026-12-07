import { createFocusScope } from '@cleanfin/focus';
import { ErrorBoundary, For, onCleanup, type Component, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { registerScreenScope, ScreenContextProvider } from './context';
import type { InternalEntry, RouterInternals } from './router';
import type { ScreenParamsMap } from './types';
import './router.css';

/** Props every screen component receives. */
export interface ScreenProps<Params> {
  readonly params: Params;
}

/** Screen name → component taking that screen's params. */
export type ScreenRegistry<P extends ScreenParamsMap> = {
  readonly [K in keyof P]: Component<ScreenProps<P[K]>>;
};

export interface RouterViewProps<P extends ScreenParamsMap> {
  router: RouterInternals<P>;
  screens: ScreenRegistry<P>;
  /** Rendered instead of a screen that threw; `reset` re-renders the screen. */
  renderError?: (error: unknown, reset: () => void) => JSX.Element;
}

/**
 * Renders the stack. Every mounted screen sits in a non-trapping focus scope
 * that is active only while the screen is on top; screens below stay mounted
 * (`visibility: hidden` / `display: none`, see `ScreenPresence`) and keep their
 * DOM, images, scroll and focus position.
 */
export function RouterView<P extends ScreenParamsMap>(props: RouterViewProps<P>): JSX.Element {
  return (
    <div class="cf-router">
      <For each={props.router.rendered()}>
        {(entry) => (
          <ScreenHost
            router={props.router}
            entry={entry}
            screens={props.screens}
            renderError={props.renderError}
          />
        )}
      </For>
      <div
        ref={(el) => {
          props.router.attachLayer(el);
        }}
        class="cf-transition-layer"
      />
    </div>
  );
}

function ScreenHost<P extends ScreenParamsMap>(props: {
  router: RouterInternals<P>;
  entry: InternalEntry<P>;
  screens: ScreenRegistry<P>;
  renderError?: (error: unknown, reset: () => void) => JSX.Element;
}): JSX.Element {
  // eslint-disable-next-line solid/reactivity -- one entry per host (keyed <For>)
  const { entry, router } = props;
  const scope = createFocusScope({
    trap: false,
    active: () => entry.phase() === 'active',
    onBack: () => router.back(),
    // A screen that has only just appeared ignores OK/click (double-OK guard).
    canSelect: () => router.canSelect(entry),
  });
  onCleanup(registerScreenScope(scope.node));
  // eslint-disable-next-line solid/reactivity -- the registry is static
  const component = props.screens[entry.screen] as Component<ScreenProps<unknown>>;

  return (
    <div
      ref={(el) => {
        scope.ref(el);
        router.attachElement(entry, el);
      }}
      class="cf-screen"
      classList={{
        'cf-screen--hidden': entry.presence() === 'hidden',
        'cf-screen--parked': entry.presence() === 'parked',
        'cf-screen--inactive': entry.phase() !== 'active',
      }}
      data-screen={String(entry.screen)}
      aria-hidden={entry.phase() === 'active' ? undefined : 'true'}
    >
      <scope.Provider>
        <ScreenContextProvider
          value={{
            router: router as unknown as RouterInternals<ScreenParamsMap>,
            entry: entry as unknown as InternalEntry,
          }}
        >
          <ErrorBoundary
            fallback={(error: unknown, reset) =>
              props.renderError ? props.renderError(error, reset) : null
            }
          >
            <Dynamic component={component} params={entry.params} />
          </ErrorBoundary>
        </ScreenContextProvider>
      </scope.Provider>
    </div>
  );
}
