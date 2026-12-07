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
  { key: 'movies', label: 'Movies' },
  { key: 'series', label: 'Shows' },
  { key: 'search', label: 'Search', icon: IconSearch, iconOnly: true },
  { key: 'profile', label: 'Profile', icon: IconUser, iconOnly: true },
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
  const [profile, setProfile] = createSignal('Demo');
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
    toaster.show(`Opening “${item.name}”`, IconInfo);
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
                toaster.show(`Added “${item.name}” to My List`, IconCheck);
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
                    title="Server unreachable"
                    message="Cleanfin could not reach jellyfin.example.com. Check that the server is running."
                    detail="Error 503 · timed out after 10 s"
                    action={{
                      label: 'Try again',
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
                    title="No shows yet"
                    message="Add a TV show library in Jellyfin and it will appear here."
                    action={{
                      label: 'Browse movies',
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
                  value ? `${field}: ${value.length} characters` : `${field} is empty`,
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
            label="Play"
            icon={IconPlay}
            onSelect={() => {
              const item = menuFor();
              setMenuFor(null);
              if (item) open(item);
            }}
          />
          <MenuItem
            label={menuItemWatched() ? 'Mark as unwatched' : 'Mark as watched'}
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
            label="Add to My List"
            icon={IconPlus}
            onSelect={() => {
              const item = menuFor();
              setMenuFor(null);
              if (item) toaster.show(`Added “${item.name}” to My List`, IconCheck);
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
        title="Who's watching?"
        subtitle="Switch profile"
      >
        <MenuList preferred={['Demo', 'Guest', 'Kids'].indexOf(profile())}>
          <For each={['Demo', 'Guest', 'Kids'] as const}>
            {(name) => (
              <MenuItem
                label={name}
                detail={name === 'Kids' ? 'PG-13' : 'jellyfin.example.com'}
                checked={profile() === name}
                onSelect={() => {
                  setProfile(name);
                  setProfileOpen(false);
                  toaster.show(`Profile: ${name}`, IconUser);
                }}
              />
            )}
          </For>
        </MenuList>
      </Sheet>

      <Dialog
        open={props.exitOpen}
        title="Exit Cleanfin?"
        message="Your playback position is saved."
        onClose={() => {
          props.setExitOpen(false);
        }}
        actions={[
          {
            label: 'Exit',
            onSelect: () => {
              props.setExitOpen(false);
              toaster.show('Exit (demo)', IconCheck);
            },
          },
          {
            label: 'Cancel',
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
