import type { Library, MediaItem } from '@cleanfin/core';
import { FocusGroup, useFocusManager, type FocusContainer } from '@cleanfin/focus';
import {
  Button,
  ButtonRow,
  cardArtElement,
  EmptyState,
  ErrorState,
  HeroBackdrop,
  HeroInfo,
  IconInfo,
  IconPlay,
  IconUser,
  RailList,
  railSectionHeight,
  Toast,
  createToaster,
  type RailListFocus,
  type RailListSection,
} from '@cleanfin/ui';
import { useQuery, useQueryClient } from '@tanstack/solid-query';
import {
  createEffect,
  createMemo,
  createSignal,
  mapArray,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  type Accessor,
  type JSX,
} from 'solid-js';
import { useUserDataActions } from '../../data/mutations';
import { useDetailPrefetcher } from '../../data/prefetch';
import {
  latestQueryOptions,
  queryKeys,
  useCollections,
  useFavorites,
  useLibraries,
  useNextUp,
  useResumeItems,
} from '../../data/queries';
import { useI18n } from '../../i18n';
import { onScreenDeactivate, useScreen, type ScreenProps } from '../../router';
import { useActiveSession, useProfiles } from '../../session';
import { TopNav } from '../../shell/TopNav';
import { ItemMenu } from '../detail/ItemMenu';
import { useMediaNavigation } from '../detail/navigation';
import type { ScreenParams } from '../params';
import { heroFromItem, type HeroData } from './hero';
import { HomeRail } from './HomeRail';
import {
  buildHomeRows,
  cardAction,
  homeState,
  latestLibraries,
  refocusRowIndex,
  type HomeRow,
  type HomeRowSource,
  type RowQueryState,
} from './rows';
import './home.css';

/** Focus id of the row list. */
export const HOME_ROWS_ID = 'home-rows';
/** y of the first row (room for the hero text above; a poster row still fits below). */
export const HOME_ROWS_TOP = 548;
/** The top bar becomes reachable at the latest after this long, even if no row has loaded. */
const NAV_READY_TIMEOUT_MS = 1500;

function queryState(query: {
  status: 'pending' | 'error' | 'success';
  data: readonly MediaItem[] | undefined;
}): RowQueryState {
  return { status: query.status, items: query.data };
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

/**
 * Home: full-screen hero that follows the focused tile (debounced by the
 * RailList), the top bar over it, and the rows below – Continue Watching, Up
 * Next, My List, New in <library>, Collections. Rows load independently and
 * show skeletons meanwhile; empty rows disappear.
 *
 * While the screen is covered (detail, player) its queries are paused and
 * the row *structure* is frozen; data changes made elsewhere (My List,
 * watched) are applied in place, and on return the focused row is kept even
 * if rows above it appeared or vanished.
 */
export function HomeScreen(props: ScreenProps<ScreenParams['home']>): JSX.Element {
  const { t, formatDuration } = useI18n();
  const screen = useScreen<'home'>();
  const session = useActiveSession();
  const client = useQueryClient();
  const manager = useFocusManager();
  const profiles = useProfiles();
  const navigation = useMediaNavigation();
  const actions = useUserDataActions();
  const prefetcher = useDetailPrefetcher();
  const toaster = createToaster();
  const enabled = screen.isActive;

  // ---- Data ------------------------------------------------------------------------
  const libraries = useLibraries({ enabled });
  const resume = useResumeItems({ enabled });
  const nextUp = useNextUp({ enabled });
  const favorites = useFavorites({ enabled });
  const collections = useCollections({ enabled });

  const latestLibs = createMemo<Library[]>(() => latestLibraries(libraries.data ?? []), [], {
    equals: (a, b) =>
      sameKeys(
        a.map((l) => l.id + l.name),
        b.map((l) => l.id + l.name),
      ),
  });
  const latest = createMemo(
    mapArray(latestLibs, (library) => ({
      library,
      query: useQuery(() => ({ ...latestQueryOptions(session, library), enabled: enabled() })),
    })),
  );

  const sources = createMemo<HomeRowSource[]>(() => [
    {
      key: 'resume',
      type: 'resume',
      title: t('home.rows.continueWatching'),
      query: queryState(resume),
    },
    { key: 'nextUp', type: 'nextUp', title: t('home.rows.nextUp'), query: queryState(nextUp) },
    {
      key: 'favorites',
      type: 'favorites',
      title: t('home.rows.myList'),
      query: queryState(favorites),
    },
    ...latest().map(({ library, query }): HomeRowSource => ({
      key: `latest:${library.id}`,
      type: 'latest',
      title: t('home.rows.latestIn', { library: library.name }),
      query: queryState(query),
      library,
    })),
    {
      key: 'collections',
      type: 'collections',
      title: t('home.rows.collections'),
      query: queryState(collections),
    },
  ]);

  const state = createMemo(() => homeState(libraries.status, sources()));
  const liveRows = createMemo(() => buildHomeRows(sources()));

  // Row structure: frozen while covered; rows that vanished meanwhile keep
  // their last state until the screen is back on top.
  const lastRow = new Map<string, HomeRow>();
  const rowKeys = createMemo<string[]>(
    (previous) => {
      const live = liveRows().map((r) => r.key);
      return enabled() || previous.length === 0 ? live : previous;
    },
    [],
    { equals: sameKeys },
  );
  const rowByKey = (key: string): HomeRow | undefined => {
    const row = liveRows().find((r) => r.key === key);
    if (row) lastRow.set(key, row);
    return row ?? lastRow.get(key);
  };
  const rows = createMemo(() =>
    rowKeys()
      .map(rowByKey)
      .filter((r): r is HomeRow => r !== undefined),
  );

  // ---- Hero -------------------------------------------------------------------------
  const [heroItem, setHeroItem] = createSignal<MediaItem>();
  createEffect(() => {
    if (heroItem()) return;
    const first = rows().find((r) => !r.loading)?.items[0];
    if (first) setHeroItem(first);
  });
  const hero = createMemo<HeroData | undefined>(() => {
    const item = heroItem();
    if (!item) return undefined;
    return heroFromItem(
      session.api,
      item,
      {
        duration: formatDuration,
        episode: (season, episode, title) => t('media.episodeTitle', { season, episode, title }),
      },
      client.getQueryData<MediaItem>(queryKeys.item(session, item.id)),
    );
  });

  // ---- List / top bar ------------------------------------------------------------------
  const [atTop, setAtTop] = createSignal(true);
  // eslint-disable-next-line solid/reactivity -- params are fixed per screen instance
  const focusNav = props.params?.focusNav === true;
  const [navReady, setNavReady] = createSignal(focusNav);
  const readyTimer = setTimeout(() => setNavReady(true), NAV_READY_TIMEOUT_MS);
  onCleanup(() => {
    clearTimeout(readyTimer);
  });
  createEffect(() => {
    if (state() === 'error' || state() === 'empty' || rows().some((r) => !r.loading)) {
      setNavReady(true);
    }
  });

  const listNode = (): FocusContainer | undefined =>
    manager.getById(HOME_ROWS_ID) as FocusContainer | undefined;

  // Until the user moves (key or pointer), the start focus belongs on the first row,
  // even if rows that load later (e.g. "Continue watching") appear above the one
  // focused first, or focus enters the list on a later row.
  let pristine = true;
  const USER_INPUT = ['keydown', 'pointerdown', 'pointermove'] as const;
  const markMoved = (): void => {
    pristine = false;
  };
  for (const type of USER_INPUT) window.addEventListener(type, markMoved, true);
  onCleanup(() => {
    for (const type of USER_INPUT) window.removeEventListener(type, markMoved, true);
  });

  let focusedKey: string | undefined;
  let focusedIndex = 0;
  const onFocusChange = (focus: RailListFocus): void => {
    focusedKey = focus.sectionKey;
    focusedIndex = focus.sectionIndex;
    if (pristine && focus.sectionIndex !== 0) {
      setTimeout(() => {
        if (pristine && enabled()) listNode()?.focusIndex(0, 'restore');
      }, 0);
    }
  };

  // Rows above the focused one appeared/vanished: keep focus (and the view) on the same row.
  createEffect(
    on(
      rowKeys,
      (keys) => {
        const target = pristine ? 0 : refocusRowIndex(keys, focusedKey, focusedIndex);
        if (target < 0 || (target === focusedIndex && keys[target] === focusedKey)) return;
        setTimeout(() => {
          const list = listNode();
          if (list?.hasFocus && enabled()) list.focusIndex(target, 'restore');
        }, 0);
      },
      { defer: true },
    ),
  );

  onScreenDeactivate(() => {
    prefetcher.cancel();
  });

  const sections = createMemo<RailListSection[]>(() =>
    rowKeys().map((key, index) => ({
      key,
      height: railSectionHeight(rowByKey(key)?.kind ?? 'poster'),
      render: () => <RowSlot index={index} />,
    })),
  );

  /** Content of the section at `index`: follows the row structure (re-mounts the rail when the row at this position changes). */
  function RowSlot(slot: { index: number }): JSX.Element {
    const key = createMemo(() => rowKeys()[slot.index]);
    return (
      <Show when={key()} keyed>
        {(k) => {
          const row = createMemo(() => rowByKey(k));
          return (
            <Show when={row()}>
              {(r: Accessor<HomeRow>) => (
                <HomeRail
                  row={r}
                  host={session.api}
                  onSelect={(current, item, card) => {
                    const art = card ? cardArtElement(card) : undefined;
                    const action = cardAction(current.type, item);
                    if (action === 'play') navigation.play(item);
                    else if (action === 'show' && item.seriesId) {
                      navigation.openShow(item.seriesId, item.seriesName, art);
                    } else navigation.openDetail(item, art);
                  }}
                  onLongSelect={(_row, item) => {
                    setMenuItem(item);
                  }}
                />
              )}
            </Show>
          );
        }}
      </Show>
    );
  }

  const scrollToTop = (): boolean => {
    const list = listNode();
    if (!list) return false;
    return list.focusIndex(0, 'programmatic');
  };

  const [menuItem, setMenuItem] = createSignal<MediaItem | null>(null);
  const retry = (): void => {
    void client.invalidateQueries({ queryKey: session.key() });
    void client.refetchQueries({ queryKey: session.key(), type: 'active' });
  };

  return (
    <div class="home" data-testid="screen-home">
      <HeroBackdrop src={hero()?.backdrop ?? null} kenBurns={false} scrim="home" />
      <div class="home__scrim" aria-hidden="true" />
      <div class="home__hero" classList={{ 'is-lifted': !atTop() }} data-testid="home-hero">
        <Show when={state() !== 'error' && state() !== 'empty' ? hero() : undefined}>
          {(h) => (
            <HeroInfo
              contentKey={h().key}
              title={h().title}
              logo={h().logo}
              meta={h().meta}
              badges={h().badges}
              overview={h().overview}
              lines={3}
            />
          )}
        </Show>
      </div>
      <FocusGroup
        orientation="vertical"
        class="home__focus"
        preferredChild={focusNav ? 0 : 1}
        onBack={() => {
          if (atTop() || state() === 'error' || state() === 'empty') return false;
          return scrollToTop();
        }}
      >
        <TopNav active="home" visible={atTop()} focusable={navReady()} />
        <Switch
          fallback={
            <RailList
              id={HOME_ROWS_ID}
              class="home__rows"
              sections={sections()}
              anchor={0}
              viewportHeight={1080 - HOME_ROWS_TOP}
              overscan={600}
              onAtTopChange={setAtTop}
              onFocusChange={onFocusChange}
              onFocusSettled={(focus) => {
                const item = focus.item as MediaItem | undefined;
                if (!item) return;
                setHeroItem(item);
                prefetcher.focus(item);
              }}
            />
          }
        >
          <Match when={state() === 'error'}>
            <div class="home__state" data-testid="home-error">
              <ErrorState
                icon={IconInfo}
                title={t('home.errorTitle')}
                message={t('home.errorBody')}
              />
              <ButtonRow class="home__state-actions" align="center">
                <Button id="home-retry" label={t('common.retry')} onSelect={retry} />
                <Button
                  label={t('home.switchProfile')}
                  icon={IconUser}
                  variant="secondary"
                  onSelect={() => {
                    profiles.deactivate();
                  }}
                />
              </ButtonRow>
            </div>
          </Match>
          <Match when={state() === 'empty'}>
            <div class="home__state" data-testid="home-empty">
              <EmptyState
                icon={IconPlay}
                title={t('home.emptyTitle')}
                message={t('home.emptyBody')}
                action={{
                  label: t('home.switchProfile'),
                  icon: IconUser,
                  onSelect: () => {
                    profiles.deactivate();
                  },
                }}
              />
            </div>
          </Match>
        </Switch>
      </FocusGroup>
      <ItemMenu
        item={menuItem()}
        onClose={() => setMenuItem(null)}
        actions={actions}
        navigation={navigation}
        toast={toaster.show}
      />
      <Toast message={toaster.current()} />
    </div>
  );
}
