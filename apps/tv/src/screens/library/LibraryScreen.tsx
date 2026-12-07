import type { MediaItem } from '@cleanfin/core';
import { FocusGroup, useFocusManager, type FocusNode, type FocusReason } from '@cleanfin/focus';
import {
  animate,
  cardArtElement,
  motionDuration,
  createSettler,
  EmptyState,
  ErrorState,
  Grid,
  IconInfo,
  IconPlay,
  PosterCard,
  safeArea,
  timing,
  type GridApi,
  type MotionHandle,
} from '@cleanfin/ui';
import { useQueryClient } from '@tanstack/solid-query';
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  untrack,
  type JSX,
} from 'solid-js';
import { posterImage } from '../../data/images';
import { isPlayed } from '../../data/media';
import { useUserDataActions } from '../../data/mutations';
import { useDetailPrefetcher } from '../../data/prefetch';
import { useRefreshOnReturn } from '../../data/refresh';
import { useI18n } from '../../i18n';
import { usePlatform } from '../../platform/context';
import { onScreenDeactivate, useRouter, useScreen, type ScreenProps } from '../../router';
import { useActiveSession } from '../../session';
import { TopNav, useSectionBack } from '../../shell/TopNav';
import { ItemMenu } from '../detail/ItemMenu';
import { useMediaNavigation } from '../detail/navigation';
import type { ScreenParams } from '../params';
import {
  libraryKeys,
  libraryPageQuery,
  useLibraryGenres,
  useLibraryList,
  useLibraryYears,
} from './data';
import { FilterBar, FilterMenu, LIBRARY_FILTERS_ID, type FilterMenuKind } from './FilterBar';
import {
  clearFilters,
  hasActiveFilters,
  sameFilters,
  type LibraryFilters,
  type LibraryKind,
} from './model';
import { loadFilters, saveFilters } from './persistence';
import './library.css';

/** Focus id of the grid. */
export const LIBRARY_GRID_ID = 'library-grid';
/** Focus id of the group around the grid (or its empty / error state). */
const LIBRARY_BODY_ID = 'library-body';

/**
 * Grid geometry on the 1920×1080 stage: six 248×372 posters (the tile size
 * of the home rails, so their images are shared) from the 90 px safe margin,
 * 50 px apart; rows 480 px apart (poster + the title area of the focused
 * tile + 24 px). The first row starts below the top bar and the pill row;
 * the second one runs off the bottom edge – there is more.
 */
export const LIBRARY_GRID = {
  columns: 6,
  gapX: 50,
  gapY: 24,
  top: 240,
} as const;
/** One page: ten rows. */
export const LIBRARY_PAGE_SIZE = LIBRARY_GRID.columns * 10;
/** Loaded ahead of the rendered rows: four more rows. */
export const LIBRARY_PREFETCH = LIBRARY_GRID.columns * 4;
/** Skeleton tiles before the first page (and its total) arrived: two rows. */
const SKELETON_COUNT = LIBRARY_GRID.columns * 2;
/** The new selection's first page may take this long before the grid fades back in anyway. */
const SWAP_WAIT_MS = 600;
const FADE_OUT_MS = 140;

interface BodyInfo {
  readonly total: number | undefined;
  readonly state: 'loading' | 'grid' | 'empty' | 'noMatches' | 'error';
}

/**
 * Movies / TV Shows: every movie (or show) of the user's libraries in one
 * poster grid, with a discreet sort/filter row above it. The grid is
 * virtualized and pages by position (see `PagedList`); the selection is
 * remembered per profile and kind.
 */
export function LibraryScreen(props: ScreenProps<ScreenParams['library']>): JSX.Element {
  const { t } = useI18n();
  const screen = useScreen<'library'>();
  const session = useActiveSession();
  const platform = usePlatform();
  const router = useRouter();
  const manager = useFocusManager();
  const client = useQueryClient();
  const navigation = useMediaNavigation();
  const actions = useUserDataActions();
  const prefetcher = useDetailPrefetcher();
  const enabled = screen.isActive;
  // eslint-disable-next-line solid/reactivity -- params are fixed per screen instance
  const kind: LibraryKind = props.params.kind;
  // eslint-disable-next-line solid/reactivity -- params are fixed per screen instance
  const focusNav = props.params.focusNav === true;

  // Back from a detail page or the player: refresh what is in view (older than a few seconds).
  useRefreshOnReturn((s) => [libraryKeys.kind(s, kind)]);

  // ---- Selection ------------------------------------------------------------------------
  const [filters, setFilters] = createSignal<LibraryFilters>(
    loadFilters(platform.storage, session.profileId, kind),
  );
  /** What the grid shows: follows `filters` after the cross-fade. */
  const [shown, setShown] = createSignal<LibraryFilters>(untrack(filters));
  const [menu, setMenu] = createSignal<FilterMenuKind | null>(null);
  /** Focus is on the pill row (or nowhere yet). */
  const focusInPills = (): boolean => {
    const pills = manager.getById(LIBRARY_FILTERS_ID);
    for (let node: FocusNode | null = manager.focused.get(); node; node = node.parent) {
      if (node === pills) return true;
    }
    return manager.focused.get() === null;
  };
  /**
   * After the swap, focus moves to the first title – only when the change came
   * from the going grid (no-match "Reset Filters"). A choice from a pill's
   * sheet returns to that pill, which then shows the choice.
   */
  let focusGridAfterSwap = false;
  const change = (next: LibraryFilters): void => {
    if (sameFilters(next, filters())) return;
    focusGridAfterSwap = false;
    setFilters(next);
    saveFilters(platform.storage, session.profileId, kind, next);
  };

  const genres = useLibraryGenres(kind, enabled);
  const years = useLibraryYears(kind, enabled);

  // ---- Cross-fade on a new selection ------------------------------------------------------
  let gridLayer: HTMLDivElement | undefined;
  let swap = 0;
  /**
   * A new selection is on its way: the current grid fades out and takes no
   * input (focus, OK, pointer) – nothing may act on content that is going.
   */
  const [swapping, setSwapping] = createSignal(false);
  let fade: MotionHandle | undefined;
  /** Fades the grid layer from wherever it is now (never jumps back to 1 or 0 first). */
  const fadeTo = (target: number, fullMs: number): Promise<unknown> => {
    const el = gridLayer;
    if (!el) return Promise.resolve();
    fade?.cancel(true);
    fade = undefined;
    const from = currentOpacity(el);
    const duration = Math.round(fullMs * Math.abs(target - from));
    if (duration < 16) {
      el.style.opacity = target === 1 ? '' : String(target);
      return Promise.resolve();
    }
    const handle = animate(el, [{ opacity: from }, { opacity: target }], 'fade', { duration });
    fade = handle;
    return handle.then((result) => {
      if (result === 'finished' && target === 1 && fade === handle) el.style.opacity = '';
      return result;
    });
  };
  const focusIn = (id: string): boolean => {
    const group = manager.getById(id);
    for (let node: FocusNode | null = manager.focused.get(); node; node = node.parent) {
      if (node === group) return true;
    }
    return false;
  };
  createEffect(
    on(
      filters,
      (next) => {
        const token = ++swap;
        if (sameFilters(next, untrack(shown))) {
          // Changed and changed back before the swap finished: keep what is shown.
          focusGridAfterSwap = false;
          setSwapping(false);
          void fadeTo(1, motionDuration('fade'));
          return;
        }
        // Input on the going grid (e.g. "Reset Filters" of the no-match state)
        // waits on the pills; the new grid takes focus once it is visible.
        if (focusIn(LIBRARY_BODY_ID)) {
          const pills = manager.getById(LIBRARY_FILTERS_ID);
          if (pills) manager.focus(pills);
          focusGridAfterSwap = true;
        }
        setSwapping(true);
        // Start the new first page now; the old grid fades out meanwhile.
        const first = client
          .query(libraryPageQuery(session, kind, next, LIBRARY_PAGE_SIZE, 0))
          .catch(() => undefined);
        const wait = new Promise((resolve) => setTimeout(resolve, SWAP_WAIT_MS));
        void Promise.all([fadeTo(0, FADE_OUT_MS), Promise.race([first, wait])]).then(() => {
          if (token !== swap) return;
          batch(() => {
            setShown(next);
            setSwapping(false);
          });
          void fadeTo(1, motionDuration('fade'));
          if (focusGridAfterSwap) {
            focusGridAfterSwap = false;
            // Only from the pills (or nothing): never pull focus away from elsewhere.
            const grid = manager.getById(LIBRARY_GRID_ID);
            if (grid && screen.isActive() && focusInPills()) manager.focus(grid);
          }
        });
      },
      { defer: true },
    ),
  );
  onCleanup(() => {
    fade?.cancel(true);
  });

  // ---- Body state (from the keyed grid) ---------------------------------------------------
  const [info, setInfo] = createSignal<BodyInfo>({ total: undefined, state: 'loading' });
  const [atTop, setAtTop] = createSignal(true);
  let gridApi: GridApi | undefined;

  const count = (): string => {
    // The count belongs to the grid on screen: none while it is being replaced.
    if (swapping()) return '';
    const total = info().total;
    // Nothing to count: the empty / no-match message says it already.
    if (!total || info().state === 'error') return '';
    return kind === 'movies'
      ? t('library.movieCount', { count: total })
      : t('library.showCount', { count: total });
  };
  /** Pills are pointless for an empty library or when nothing loads. */
  const showPills = (): boolean => {
    const state = info().state;
    if (state === 'error') return false;
    if (state === 'empty') return hasActiveFilters(filters());
    return true;
  };

  // ---- Focus report → detail prefetch --------------------------------------------------------
  const settler = createSettler<MediaItem | undefined>(timing.settle, (item) => {
    prefetcher.focus(
      item ? { itemId: item.id, isSeries: item.kind === 'Series' } : undefined,
      item,
    );
  });
  onCleanup(() => {
    settler.cancel();
  });
  onScreenDeactivate(() => {
    settler.cancel();
    // Deferred: the detail page OK just opened subscribes to its prefetched data first.
    prefetcher.cancel({ defer: 300 });
  });

  const [menuItem, setMenuItem] = createSignal<MediaItem | null>(null);

  // ---- Back -------------------------------------------------------------------------------------
  // Grid scrolled → back to its first row; then the top bar; on the top bar → Home.
  const onBack = useSectionBack(() => gridApi?.scrollToTop() ?? false);

  return (
    <div
      class="library"
      classList={{ 'is-scrolled': !atTop() }}
      data-testid={`screen-library-${kind}`}
    >
      <FocusGroup
        orientation="vertical"
        class="library__focus"
        preferredChild={focusNav ? 0 : 2}
        onBack={onBack}
      >
        <TopNav
          active={kind}
          visible={atTop()}
          onReveal={() => {
            gridApi?.scrollToTop();
          }}
        />
        <FilterBar
          filters={filters()}
          onChange={change}
          onOpen={setMenu}
          count={count()}
          visible={atTop()}
          pills={showPills()}
          reset={info().state !== 'noMatches'}
        />
        <FocusGroup
          id={LIBRARY_BODY_ID}
          ref={(el) => {
            gridLayer = el;
          }}
          class="library__body"
          classList={{ 'is-swapping': swapping() }}
          disabled={swapping()}
        >
          <Show when={shown()} keyed>
            {(selection) => (
              <LibraryBody
                kind={kind}
                filters={selection}
                enabled={enabled}
                onInfo={setInfo}
                onAtTopChange={setAtTop}
                apiRef={(api) => {
                  gridApi = api;
                }}
                onFocusItem={(item, reason) => {
                  if (reason !== 'restore') settler.push(item);
                }}
                onOpen={(item, card) => {
                  navigation.openDetail(item, card ? cardArtElement(card) : undefined);
                }}
                onMenu={setMenuItem}
                onResetFilters={() => {
                  change(clearFilters(filters()));
                }}
                onHome={() => {
                  router.reset('home', { focusNav: true });
                }}
              />
            )}
          </Show>
        </FocusGroup>
      </FocusGroup>
      <FilterMenu
        kind={kind}
        menu={menu()}
        filters={filters()}
        genres={genres.data ?? []}
        years={years.data ?? []}
        onClose={() => setMenu(null)}
        onChange={(next) => {
          change(next);
        }}
      />
      <ItemMenu
        item={menuItem()}
        onClose={() => setMenuItem(null)}
        actions={actions}
        navigation={navigation}
      />
    </div>
  );
}

interface LibraryBodyProps {
  kind: LibraryKind;
  filters: LibraryFilters;
  enabled: () => boolean;
  onInfo: (info: BodyInfo) => void;
  onAtTopChange: (atTop: boolean) => void;
  apiRef: (api: GridApi | undefined) => void;
  onFocusItem: (item: MediaItem | undefined, reason: FocusReason) => void;
  onOpen: (item: MediaItem, card: HTMLElement | undefined) => void;
  onMenu: (item: MediaItem) => void;
  onResetFilters: () => void;
  onHome: () => void;
}

/** The grid of one selection, or its empty / no-match / error state. */
function LibraryBody(props: LibraryBodyProps): JSX.Element {
  const { t } = useI18n();
  const session = useActiveSession();
  const list = useLibraryList({
    // eslint-disable-next-line solid/reactivity -- one body per kind and selection (keyed)
    kind: props.kind,
    // eslint-disable-next-line solid/reactivity -- one body per kind and selection (keyed)
    filters: props.filters,
    pageSize: LIBRARY_PAGE_SIZE,
    prefetch: LIBRARY_PREFETCH,
    // eslint-disable-next-line solid/reactivity -- an accessor, read by the list
    enabled: props.enabled,
  });

  const state = (): BodyInfo['state'] => {
    if (list.status() === 'error') return 'error';
    const total = list.total();
    if (total === undefined) return 'loading';
    if (total === 0) return hasActiveFilters(props.filters) ? 'noMatches' : 'empty';
    return 'grid';
  };
  createEffect(() => {
    props.onInfo({ total: list.total(), state: state() });
  });
  onCleanup(() => {
    props.apiRef(undefined);
  });

  const count = (): number => list.total() ?? SKELETON_COUNT;
  const art = (item: MediaItem) => posterImage(session.api, item);

  return (
    <Switch>
      <Match when={state() === 'loading' || state() === 'grid'}>
        <Grid<MediaItem>
          id={LIBRARY_GRID_ID}
          class="library__grid"
          items={list.items()}
          count={count()}
          columns={LIBRARY_GRID.columns}
          gapX={LIBRARY_GRID.gapX}
          gapY={LIBRARY_GRID.gapY}
          inset={safeArea.x}
          paddingTop={LIBRARY_GRID.top}
          imageUrl={(item) => art(item).src}
          onWindowChange={(window) => {
            list.setWindow(window);
          }}
          onAtTopChange={(top) => {
            props.onAtTopChange(top);
          }}
          apiRef={(api) => {
            props.apiRef(api);
          }}
          onItemFocus={(item, _index, reason) => {
            props.onFocusItem(item, reason);
          }}
          onSelect={(item, _index, card) => {
            props.onOpen(item, card);
          }}
          onLongSelect={(item) => {
            props.onMenu(item);
          }}
          renderItem={(item, index) => {
            const image = createMemo(() => {
              const current = item();
              return current ? art(current) : undefined;
            });
            return (
              <PosterCard
                index={index()}
                loading={!item()}
                title={item()?.name ?? ''}
                subtitle={item()?.productionYear?.toString()}
                image={image()?.src}
                blurhash={image()?.blurhash}
                watched={(() => {
                  const current = item();
                  return current ? isPlayed(current) : false;
                })()}
              />
            );
          }}
        />
      </Match>
      <Match when={state() === 'error'}>
        <div class="library__state" data-testid="library-error">
          <ErrorState
            icon={IconInfo}
            title={
              props.kind === 'movies' ? t('library.errorMoviesTitle') : t('library.errorShowsTitle')
            }
            message={t('library.errorBody')}
            action={{
              label: t('common.retry'),
              onSelect: () => {
                list.retry();
              },
            }}
          />
        </div>
      </Match>
      <Match when={state() === 'noMatches'}>
        <div class="library__state" data-testid="library-no-matches">
          <EmptyState
            title={t('library.noMatchesTitle')}
            message={t('library.noMatchesBody')}
            action={{
              label: t('library.resetFilters'),
              onSelect: () => {
                props.onResetFilters();
              },
            }}
          />
        </div>
      </Match>
      <Match when={state() === 'empty'}>
        <div class="library__state" data-testid="library-empty">
          <EmptyState
            icon={IconPlay}
            title={
              props.kind === 'movies' ? t('library.emptyMoviesTitle') : t('library.emptyShowsTitle')
            }
            message={t('library.emptyBody')}
            action={{
              label: t('library.goHome'),
              onSelect: () => {
                props.onHome();
              },
            }}
          />
        </div>
      </Match>
    </Switch>
  );
}

/** The element's on-screen opacity (inline value of a held animation, else computed). */
function currentOpacity(el: HTMLElement): number {
  const value = parseFloat(el.style.opacity || getComputedStyle(el).opacity);
  return Number.isFinite(value) ? value : 1;
}
