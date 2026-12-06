# @cleanfin/tv

App shell of the Cleanfin TV client (SolidJS, fixed 1920×1080 stage). Targets
LG webOS 6 (Chromium 79, loaded from `file://`) and desktop browsers. The build
is a single classic script: no dynamic imports, no code splitting.

```sh
pnpm --filter @cleanfin/tv dev        # Vite dev server
pnpm --filter @cleanfin/tv build      # dist/ + bundle verification
pnpm --filter @cleanfin/tv test       # Vitest (jsdom)
```

## Architecture

```
main.tsx          bootstrap() → render(<App services={…} />)
bootstrap.ts      platform, settings store, profile store, device info, QueryClient
App.tsx           provider tree + Shell (start screen, RouterView, layers, error boundary)
platform/         PlatformProvider, usePlatform()
platform-contract.ts  compile-time checks: @cleanfin/platform ⇄ @cleanfin/core types
router/           stack router, RouterView, transitions, shared elements, lifecycle hooks
i18n/             typed dictionaries (en, de), translator, formatters, I18nProvider
settings/         versioned settings model + persisted Solid store
session/          profiles/session hooks, solid-query client, start-screen logic
screens/          screen params + registry (placeholder screens for now)
shell/            FocusButton, layers (sheet/modal/toast), ErrorScreen, ExitPrompt
dev/              DebugOverlay (DEV only, not in the production bundle)
```

Provider order: `Platform → Settings → I18n → Focus → Session → Router → Layers → Stage`.

Start screen: no saved profiles → `onboarding`; profiles but none active
(always the case on cold start) → `profiles`; active profile → `home`. When the
active profile changes at runtime the shell closes all layers and resets the
stack to the matching root.

## Registering a screen

1. Add its params to `src/screens/params.ts`:
   ```ts
   export interface ScreenParams {
     details: { readonly itemId: string };
   }
   ```
2. Add the component to `src/screens/registry.ts` (`ScreenRegistry<ScreenParams>`
   is checked, so a missing entry is a type error):
   ```ts
   details: DetailsScreen, // (props: ScreenProps<{ itemId: string }>) => JSX.Element
   ```
3. Navigate: `useRouter<ScreenParams>().push('details', { itemId })`.

Every screen gets its own non-trapping `FocusScope`; Back inside a screen calls
`router.back()` unless a focusable/scope handles it first.

## Router API

```ts
const router = useRouter<ScreenParams>();
router.push(name, params?, options?)     // NavigateOptions { sharedElement?, transition?: 'default' | 'none' }
router.replace(name, params?, options?)
router.pop(): boolean                    // false at root
router.back()                            // pop, or onExitRequest() at root
router.reset(name, params?)              // new root, no animation
router.current(); router.stack(); router.transitioning(); router.canGoBack();

const screen = useScreen<'home'>();      // { id, screen, params, phase(), presence(), isActive() }
onScreenActivate(() => …);               // on mount (if active) and on every return to top
onScreenDeactivate(() => …);             // when covered or leaving
```

Shared element: the source passes an element (or rect / getter) under a name,
the target registers the matching element.

```ts
router.push('home', undefined, {
  sharedElement: { name: 'hero', source: tileEl, radius: radius.m, mode: 'stretch' },
});
// target screen
const ref = useSharedElementTarget('hero', { radius: 0 });
<div ref={ref} />
```

Without a target (or with reduced motion) the push falls back to the plain fade.

Rules for input during transitions:

- `push`/`replace` while a forward transition runs are ignored (double OK).
- Back during a push reverses it from its current visual state.
- Back during a pop finishes that pop and starts the next one.
- `reset` always wins and completes any running transition.
- Back at the root while a pop is still animating is swallowed (no exit prompt).

Keep-alive: every stack entry stays mounted. The top screen is shown, the one
below is `visibility: hidden` (instant reveal on pop), deeper ones are
`display: none`. All use `contain: strict`. `maxDepth` (default 8) drops the
oldest entries above the root.

## i18n

```ts
const {
  t,
  locale,
  formatNumber,
  formatDuration,
  formatRemaining,
  formatEndsAt,
  formatClock,
  formatTime,
  formatDate,
} = useI18n();
t('nav.home');
t('home.rows.continueWatching');
locale(); // Accessor<'en' | 'de'>
formatDuration(8280); // seconds → "2 h 18 min" / "2 Std. 18 Min."
t('time.remaining', { duration: formatDuration(seconds) });
t('details.seasonCount', { count: 3 }); // plural keys require `count`
```

Keys and placeholders are typed from `en.ts`; `de.ts` must satisfy `Translation`.
Missing keys fall back to English, then to the key. Locale follows
`settings.language` (`'auto'` resolves from `navigator.languages`) and switches live.

## Settings

```ts
const settings = useSettings();
settings.settings.subtitleMode; // reactive
settings.set('themeMusic', true);
settings.update({ advanced: { dts: true } });
settings.reset();
settings.status(); // 'ok' | 'repaired' | 'migrated' | 'newerVersion'
```

Stored as `{ version, settings }` under `cleanfin.settings`. Invalid fields are
repaired individually; data from a newer app version is read but never
overwritten. Add migrations to `SETTINGS_MIGRATIONS` and bump `SETTINGS_VERSION`.
Capability overrides (DTS, passthrough, Dolby Vision) are applied at bootstrap
and need an app restart.

## Session

```ts
const profiles = useProfiles();
profiles.profiles();
profiles.activeProfile();
profiles.select(id);
profiles.deactivate();
profiles.save(profile, { activate: true });
profiles.remove(id);
profiles.signOut(id);

const session = useSession(); // Accessor<AppSession | null>
const active = useActiveSession(); // AppSession (core UserSession + profile); throws without one
active.api;
active.profileId;
active.key('latest', libraryId); // ['profile', id, 'latest', libraryId]
```

`QueryClientProvider` uses TV defaults (5 min stale, 10 min gc, 1 retry,
`networkMode: 'always'`); window focus follows the platform's visibility
signal. Switching the active profile clears the query cache synchronously.

## Layers

```ts
const layers = useLayers();
const handle = layers.open((close) => <MySheet onDone={close} />, { kind: 'modal', onBack, onClose });
handle.close(); layers.close(handle.id); layers.closeAll();
```

Modal kinds trap focus; Back closes the top layer by default.

## Debug overlay

DEV builds only: `Ctrl+Shift+D` or `F9` toggles FPS, input mode, focused node
and the router stack. The home placeholder also has a DEV-only "Simulate error"
button for the error boundary.
