import { FocusGroup, FocusProvider, useFocusManager, type InputAction } from '@cleanfin/focus';
import { createMemo, createSignal, Match, onMount, Switch, type JSX, For } from 'solid-js';
import { Spinner } from '../../components/misc';
import {
  IconCheck,
  IconInfo,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSettings,
  IconUser,
} from '../../icons/icons';
import { MenuItem, MenuList } from '../../overlays/Menu';
import { Dialog, Sheet } from '../../overlays/Sheet';
import { EmptyState, ErrorState } from '../../overlays/States';
import { createToaster, Toast } from '../../overlays/Toast';
import { TopBar, type TopBarItem } from '../../navigation/TopBar';
import type { DemoItem } from './data';
import { HomeDemo } from './HomeDemo';
import { LibraryDemo } from './LibraryDemo';
import { SearchDemo } from './SearchDemo';
import './demo.css';

type Tab = 'home' | 'movies' | 'series' | 'search' | 'profile';

const NAV: TopBarItem[] = [
  { key: 'home', label: 'Home' },
  { key: 'movies', label: 'Filme' },
  { key: 'series', label: 'Serien' },
  { key: 'search', label: 'Suche', icon: IconSearch, iconOnly: true },
  { key: 'profile', label: 'Profil', icon: IconUser, iconOnly: true },
];

const KEYS: Record<string, InputAction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'select',
  Escape: 'back',
  Backspace: 'back',
};

/** Minimal key map for the preview (the app uses the platform adapter's). */
export function previewMapKey(e: KeyboardEvent): InputAction | null {
  return KEYS[e.key] ?? null;
}

function initialTab(): Tab {
  const m = /tab=(\w+)/.exec(location.hash);
  const t = m?.[1];
  return t === 'movies' || t === 'series' || t === 'search' ? t : 'home';
}

/** The interactive demo: a small Cleanfin built only from @cleanfin/ui components. */
export function AppDemo(): JSX.Element {
  const [exitOpen, setExitOpen] = createSignal(false);
  return (
    <FocusProvider
      mapKey={previewMapKey}
      input={{
        onUnhandledBack: () => {
          setExitOpen(true);
        },
      }}
    >
      <DemoShell exitOpen={exitOpen()} setExitOpen={setExitOpen} />
    </FocusProvider>
  );
}

function DemoShell(props: {
  exitOpen: boolean;
  setExitOpen: (open: boolean) => void;
}): JSX.Element {
  const manager = useFocusManager();
  const [tab, setTab] = createSignal<Tab>(initialTab());
  const [atTop, setAtTop] = createSignal(true);
  const [menuFor, setMenuFor] = createSignal<DemoItem | null>(null);
  const [profileOpen, setProfileOpen] = createSignal(false);
  const [profile, setProfile] = createSignal('Anna');
  const [watched, setWatched] = createSignal<ReadonlySet<string>>(new Set());
  const [seriesState, setSeriesState] = createSignal<'error' | 'loading' | 'empty'>('error');
  const toaster = createToaster();

  const isWatched = (item: DemoItem): boolean => watched().has(item.id) !== item.watched;
  const lastMenuItem = createMemo<DemoItem | null>((prev) => menuFor() ?? prev, null);
  const menuItemWatched = (): boolean => {
    const item = lastMenuItem();
    return item ? isWatched(item) : false;
  };

  const select = (key: string): void => {
    if (key === 'profile') {
      setProfileOpen(true);
      return;
    }
    setAtTop(true);
    setTab(key as Tab);
  };
  const open = (item: DemoItem): void => {
    toaster.show(`Öffne „${item.name}“`, IconInfo);
  };
  onMount(() => {
    // Start in the content (hero), not in the top bar.
    queueMicrotask(() => {
      if (tab() === 'home') manager.focus('hero-play');
      else if (tab() === 'movies') manager.focus('library-grid');
    });
  });

  const topBarVisible = (): boolean => atTop() || (tab() !== 'home' && tab() !== 'movies');

  /** Back inside a screen: first to the top of the screen, then to the top bar. */
  const onBack = (): boolean => {
    if (tab() === 'home' && !atTop()) return manager.focus('hero-play');
    return manager.focus('topbar');
  };

  return (
    <div class="pv-demo">
      <TopBar id="topbar" items={NAV} active={tab()} visible={topBarVisible()} onSelect={select} />
      <FocusGroup class="pv-demo__screen" onBack={onBack}>
        <Switch>
          <Match when={tab() === 'home'}>
            <HomeDemo
              onAtTopChange={setAtTop}
              onOpen={open}
              onMenu={setMenuFor}
              onAddToList={(item) => {
                toaster.show(`„${item.name}“ zur Liste hinzugefügt`, IconCheck);
              }}
              isWatched={isWatched}
            />
          </Match>
          <Match when={tab() === 'movies'}>
            <LibraryDemo
              onAtTopChange={setAtTop}
              onOpen={open}
              onMenu={setMenuFor}
              isWatched={isWatched}
            />
          </Match>
          <Match when={tab() === 'series'}>
            <div class="pv-demo-state">
              <Switch>
                <Match when={seriesState() === 'error'}>
                  <ErrorState
                    icon={IconSettings}
                    title="Server nicht erreichbar"
                    message="Cleanfin konnte jellyfin.local nicht erreichen. Prüfe, ob der Server läuft."
                    detail="Fehler 503 · Zeitüberschreitung nach 10 s"
                    action={{
                      label: 'Erneut versuchen',
                      onSelect: () => {
                        setSeriesState('loading');
                        setTimeout(() => setSeriesState('empty'), 900);
                      },
                    }}
                  />
                </Match>
                <Match when={seriesState() === 'loading'}>
                  <Spinner size={64} />
                </Match>
                <Match when={seriesState() === 'empty'}>
                  <EmptyState
                    icon={IconPlay}
                    title="Noch keine Serien"
                    message="Füge eine Serienbibliothek in Jellyfin hinzu, dann erscheint sie hier."
                    action={{
                      label: 'Filme durchsuchen',
                      onSelect: () => {
                        select('movies');
                      },
                    }}
                  />
                </Match>
              </Switch>
            </div>
          </Match>
          <Match when={tab() === 'search'}>
            <SearchDemo
              onOpen={open}
              onDone={(field, value) => {
                toaster.show(
                  value ? `${field}: ${value.length} Zeichen` : `${field} ist leer`,
                  IconCheck,
                );
              }}
            />
          </Match>
        </Switch>
      </FocusGroup>

      <Sheet
        open={menuFor() !== null}
        onClose={() => setMenuFor(null)}
        title={lastMenuItem()?.name}
        subtitle={lastMenuItem()?.subtitle}
        width={600}
      >
        <MenuList checkColumn={false}>
          <MenuItem
            label="Abspielen"
            icon={IconPlay}
            onSelect={() => {
              const item = menuFor();
              setMenuFor(null);
              if (item) open(item);
            }}
          />
          <MenuItem
            label={menuItemWatched() ? 'Als ungesehen markieren' : 'Als gesehen markieren'}
            icon={IconCheck}
            onSelect={() => {
              const item = menuFor();
              if (!item) return;
              setWatched((prev) => {
                const next = new Set(prev);
                if (next.has(item.id)) next.delete(item.id);
                else next.add(item.id);
                return next;
              });
              setMenuFor(null);
            }}
          />
          <MenuItem
            label="Zu Meine Liste hinzufügen"
            icon={IconPlus}
            onSelect={() => {
              const item = menuFor();
              setMenuFor(null);
              if (item) toaster.show(`„${item.name}“ zur Liste hinzugefügt`, IconCheck);
            }}
          />
          <MenuItem
            label="Details"
            icon={IconInfo}
            onSelect={() => {
              const item = menuFor();
              setMenuFor(null);
              if (item) open(item);
            }}
          />
        </MenuList>
      </Sheet>

      <Sheet
        open={profileOpen()}
        onClose={() => setProfileOpen(false)}
        placement="right"
        title="Wer schaut?"
        subtitle="Profil wechseln"
      >
        <MenuList preferred={['Anna', 'Ben', 'Kinder'].indexOf(profile())}>
          <For each={['Anna', 'Ben', 'Kinder'] as const}>
            {(name) => (
              <MenuItem
                label={name}
                detail={name === 'Kinder' ? 'FSK 12' : 'jellyfin.local'}
                checked={profile() === name}
                onSelect={() => {
                  setProfile(name);
                  setProfileOpen(false);
                  toaster.show(`Profil: ${name}`, IconUser);
                }}
              />
            )}
          </For>
        </MenuList>
      </Sheet>

      <Dialog
        open={props.exitOpen}
        title="Cleanfin beenden?"
        message="Die Wiedergabeposition ist gespeichert."
        onClose={() => {
          props.setExitOpen(false);
        }}
        actions={[
          {
            label: 'Beenden',
            onSelect: () => {
              props.setExitOpen(false);
              toaster.show('Beenden (Demo)', IconCheck);
            },
          },
          {
            label: 'Abbrechen',
            preferred: true,
            onSelect: () => {
              props.setExitOpen(false);
            },
          },
        ]}
      />

      <Toast message={toaster.current()} />
    </div>
  );
}
