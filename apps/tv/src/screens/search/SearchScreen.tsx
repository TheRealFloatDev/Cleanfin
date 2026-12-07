import type { MediaItem } from '@cleanfin/core';
import {
  FocusGroup,
  getElement,
  useFocusManager,
  useTextInput,
  type FocusContainer,
  type FocusLeaf,
  type TextEdit,
} from '@cleanfin/focus';
import {
  Button,
  cardArtElement,
  IconCheck,
  IconInfo,
  KEY_SIZE,
  LandscapeCard,
  OnScreenKeyboard,
  PosterCard,
  Rail,
  RAIL_TITLE_HEIGHT,
  RailList,
  railSectionHeight,
  safeArea,
  stage,
  type RailListApi,
  type RailListSection,
} from '@cleanfin/ui';
import { batch, createMemo, createSignal, onCleanup, Show, untrack, type JSX } from 'solid-js';
import { landscapeImage, posterImage } from '../../data/images';
import { episodeNumbers, isPlayed, itemProgress } from '../../data/media';
import { useUserDataActions } from '../../data/mutations';
import { useDetailPrefetcher } from '../../data/prefetch';
import { useI18n } from '../../i18n';
import { usePlatform } from '../../platform/context';
import { onScreenDeactivate, useScreen } from '../../router';
import { useActiveSession } from '../../session';
import { useToast } from '../../shell/layers';
import { TopNav, useSectionBack } from '../../shell/TopNav';
import { ItemMenu } from '../detail/ItemMenu';
import { useMediaNavigation } from '../detail/navigation';
import { createSearchController, type SearchSnapshot } from './controller';
import { runSearch, useSearchSuggestions, type SearchResult } from './data';
import { createRecentSearches } from './recent';
import { RECENT_SECTION_HEIGHT, RecentRow } from './RecentRow';
import {
  focusAfterUpdate,
  groupKind,
  type FocusAfterUpdate,
  hitAction,
  normalizeQuery,
  type SearchGroup,
  type SearchGroupKey,
} from './results';
import './search.css';

/** Focus ids. */
export const SEARCH_KEYBOARD_ID = 'search-keyboard';
export const SEARCH_RESULTS_ID = 'search-results';
export const searchRailId = (group: SearchGroupKey | 'suggested'): string => `search-rail-${group}`;

/** Geometry on the 1920×1080 stage (see search.css). */
const KEYBOARD_WIDTH = 6 * (KEY_SIZE.width + KEY_SIZE.gap) - KEY_SIZE.gap;
/** Top of the query line (search.css: .search__left). */
export const SEARCH_QUERY_TOP = 176;
/** Top of the keyboard: query line 64 + 20 + hairline 1, then 48 of air (search.css). */
export const SEARCH_KEYBOARD_TOP = SEARCH_QUERY_TOP + 85 + 48;
/** The first rail's tiles line up with the keyboard's first row. */
export const SEARCH_RESULTS_TOP = SEARCH_KEYBOARD_TOP - RAIL_TITLE_HEIGHT;
/** Space between the keyboard and the first result tile. */
const COLUMN_GAP = 112;
/** Room left of the first tile inside the clipped results column (focus scale and glow). */
const CLIP_PAD = 56;
const RESULTS_LEFT = safeArea.x + KEYBOARD_WIDTH + COLUMN_GAP - CLIP_PAD;
const RESULTS_WIDTH = stage.width - RESULTS_LEFT;
const MAX_QUERY_LENGTH = 60;

const MESSAGE_SECTION_HEIGHT = 196;
const ERROR_SECTION_HEIGHT = 300;

type SectionKey = SearchGroupKey | 'recent' | 'suggested' | 'none' | 'error';

/** The focused tile of a result rail (group and item), read from the focus engine. */
interface FocusedHit {
  readonly group: SearchGroupKey;
  readonly itemId: string;
}

/**
 * Search: a compact on-screen keyboard on the left with the query above it,
 * live results on the right as one rail per kind (best group first). Typing
 * on a physical keyboard works from anywhere on the screen (text-input mode
 * of the focus engine: Backspace edits, Escape / Back still leaves). Before
 * typing: recent searches and a quiet "Recently added" rail.
 *
 * The screen stays mounted under a detail page (router keep-alive): query,
 * results, scroll and focus are exactly as they were on return.
 */
export function SearchScreen(): JSX.Element {
  const { t, locale } = useI18n();
  const screen = useScreen<'search'>();
  const session = useActiveSession();
  const platform = usePlatform();
  const manager = useFocusManager();
  const navigation = useMediaNavigation();
  const actions = useUserDataActions();
  const prefetcher = useDetailPrefetcher();
  const toast = useToast();
  const enabled = screen.isActive;

  // ---- Query and results ----------------------------------------------------------
  const [text, setText] = createSignal('');
  /** Results on screen (kept, dimmed, while the next ones load); `null` = before typing. */
  const [shown, setShown] = createSignal<SearchResult | null>(null);
  const [failed, setFailed] = createSignal(false);
  const [loading, setLoading] = createSignal(false);

  const recentStore = createRecentSearches(platform.storage, session.profileId);
  const [recent, setRecent] = createSignal<readonly string[]>(recentStore.list());
  const suggestions = useSearchSuggestions(enabled);

  /** A query whose results should take the focus when they arrive (✓, Enter, a recent search). */
  let enterOnResult: string | null = null;

  const controller = createSearchController<SearchResult>({
    fetch: (query, signal) => runSearch(session, query, signal),
    onChange: (snapshot) => {
      apply(snapshot);
    },
  });
  onCleanup(() => {
    controller.dispose();
  });

  const edit = (value: string): void => {
    setText(value);
    controller.setQuery(value);
  };

  // ---- Keyboard focus memory ----------------------------------------------------------
  let keyboardEl: HTMLDivElement | undefined;
  let columnEl: HTMLDivElement | undefined;
  let lastKey: FocusLeaf | null = null;
  let inKeyboard = false;
  let listApi: RailListApi | undefined;
  const listNode = (): FocusContainer | undefined =>
    manager.getById(SEARCH_RESULTS_ID) as FocusContainer | undefined;

  const elementOf = (leaf: FocusLeaf | null): Element | undefined =>
    leaf ? getElement(leaf) : undefined;

  onCleanup(
    manager.focused.subscribe((leaf) => {
      const el = elementOf(leaf);
      const nowInKeyboard = !!el && !!keyboardEl?.contains(el);
      if (nowInKeyboard) lastKey = leaf;
      // Back on the keyboard: Right enters the results at the first rail again.
      if (nowInKeyboard && !inKeyboard) listNode()?.update({ rememberedIndex: 0 });
      inKeyboard = nowInKeyboard;
    }),
  );

  /** Focus the keyboard key used last (or the keyboard's first key). */
  const focusKeyboard = (): boolean => {
    if (lastKey?.alive && manager.focus(lastKey)) return true;
    return manager.focus(SEARCH_KEYBOARD_ID);
  };

  const focusInColumn = (): boolean => {
    const el = elementOf(manager.focused.get());
    return !!el && !!columnEl?.contains(el);
  };

  const focusedHit = (): FocusedHit | null => {
    const leaf = manager.focused.get();
    const host = elementOf(leaf)?.closest<HTMLElement>('[data-search-group]');
    const group = host?.dataset.searchGroup as SearchGroupKey | undefined;
    const index = leaf?.index;
    if (!group || index === undefined) return null;
    const item = untrack(shown)?.groups.find((g) => g.key === group)?.items[index];
    return item ? { group, itemId: item.id } : null;
  };

  // ---- Applying results (focus is never lost, never lands somewhere random) -------
  function apply(snapshot: SearchSnapshot<SearchResult>): void {
    const nextShown = snapshot.status === 'idle' ? null : snapshot.result;
    const nextFailed = snapshot.status === 'error';
    setLoading(snapshot.status === 'loading');
    if (nextShown === untrack(shown) && nextFailed === untrack(failed)) return;

    let plan: FocusAfterUpdate = { kind: 'stay' };
    if (focusInColumn()) {
      // A hit that survives keeps the focus; anything else (a tile that is gone, a
      // recent search, a suggestion, Retry) hands it to the keyboard.
      const hit = focusedHit();
      plan =
        hit && !nextFailed ? focusAfterUpdate(hit, nextShown?.groups ?? []) : { kind: 'keyboard' };
    }
    // Before the rails change: focus never lands on whatever slides into its place.
    if (plan.kind === 'keyboard') focusKeyboard();
    batch(() => {
      setShown(nextShown);
      setFailed(nextFailed);
    });
    if (plan.kind === 'item') {
      const rail = manager.getById(searchRailId(plan.group)) as FocusContainer | undefined;
      rail?.focusIndex(plan.index, 'programmatic');
    } else {
      // A new answer starts at the top: the list must not keep the scroll position of
      // the previous one (it would hide "no results" or the best group above the fold).
      listApi?.scrollToTop({ focus: false, animate: false });
    }

    const wanted = enterOnResult;
    if (wanted !== null && nextShown?.query === wanted && !nextFailed) {
      enterOnResult = null;
      if (nextShown.groups.length > 0) {
        setRecent(recentStore.add(wanted));
        listApi?.scrollToTop({ focus: true });
      }
    }
  }

  /** ✓ on the keyboard, or Enter after typing: keep the search and go to its results. */
  const submit = (): void => {
    const query = normalizeQuery(text());
    if (query === '') return;
    const current = shown();
    if (current?.query === query && !loading() && !failed()) {
      setRecent(recentStore.add(query));
      if (current.groups.length > 0) listApi?.scrollToTop({ focus: true });
    } else {
      enterOnResult = query;
    }
  };

  const searchRecent = (term: string): void => {
    enterOnResult = normalizeQuery(term);
    edit(term);
  };

  // ---- Physical keyboard (anywhere on the screen) -------------------------------------
  let typedPhysically = false;
  useTextInput((change: TextEdit) => {
    // Remotes type digits too (number keys) – that proves no physical keyboard,
    // so the next OK still presses the focused on-screen key.
    if (change.type !== 'insert' || !/^[0-9]$/.test(change.text)) typedPhysically = true;
    if (change.type === 'delete') {
      const parts = Array.from(text());
      if (parts.length === 0) return false;
      parts.pop();
      edit(parts.join(''));
      return true;
    }
    if (Array.from(text()).length >= MAX_QUERY_LENGTH) return false;
    edit(text() + change.text);
    return true;
  });
  // Enter right after typing on a physical keyboard means "search", not "press the
  // focused on-screen key" (a remote's OK is Enter as well; remotes never type).
  {
    let swallowKeyUp = false;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Enter') {
        if (!typedPhysically || !enabled() || !inKeyboard) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        swallowKeyUp = true;
        if (!e.repeat) submit();
      } else if (e.key.startsWith('Arrow') || e.key === 'Escape') {
        typedPhysically = false;
      }
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || !swallowKeyUp) return;
      swallowKeyUp = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    });
  }

  // ---- Recent searches -----------------------------------------------------------------
  const removeRecent = (term: string): void => {
    setRecent(recentStore.remove(term));
    toast.show(t('search.recentRemoved', { query: term }), { icon: IconCheck });
  };
  const clearRecent = (): void => {
    focusKeyboard();
    setRecent(recentStore.clear());
    toast.show(t('search.recentCleared'), { icon: IconCheck });
  };

  // ---- Sections -----------------------------------------------------------------------
  const suggested = (): readonly MediaItem[] => suggestions.data ?? [];
  const sectionKeys = createMemo<SectionKey[]>(
    () => {
      if (failed()) return ['error'];
      const current = shown();
      if (current === null) {
        const keys: SectionKey[] = [];
        if (recent().length > 0) keys.push('recent');
        if (suggested().length > 0) keys.push('suggested');
        return keys;
      }
      if (current.groups.length === 0) {
        return suggested().length > 0 ? ['none', 'suggested'] : ['none'];
      }
      return current.groups.map((g) => g.key);
    },
    [],
    { equals: (a, b) => a.length === b.length && a.every((k, i) => k === b[i]) },
  );

  const heightOf = (key: SectionKey): number => {
    switch (key) {
      case 'recent':
        return RECENT_SECTION_HEIGHT;
      case 'none':
        return MESSAGE_SECTION_HEIGHT;
      case 'error':
        return ERROR_SECTION_HEIGHT;
      case 'suggested':
        return railSectionHeight('poster');
      default:
        return railSectionHeight(groupKind(key));
    }
  };

  // One section per key: rails of a kind are reused from query to query.
  const sections = createMemo<RailListSection[]>(() =>
    sectionKeys().map((key) => ({
      key,
      height: heightOf(key),
      render: () => renderSection(key),
    })),
  );

  const groupTitle = (key: SearchGroupKey): string => {
    switch (key) {
      case 'movies':
        return t('search.groups.movies');
      case 'shows':
        return t('search.groups.shows');
      case 'episodes':
        return t('search.groups.episodes');
      case 'collections':
        return t('search.groups.collections');
    }
  };

  const openHit = (item: MediaItem, card: HTMLElement | undefined): void => {
    const query = shown()?.query;
    if (query) setRecent(recentStore.add(query));
    const art = card ? cardArtElement(card) : undefined;
    if (hitAction(item) === 'show' && item.seriesId) {
      navigation.openShow(item.seriesId, item.seriesName, art, item);
    } else {
      navigation.openDetail(item, art);
    }
  };
  const openSuggestion = (item: MediaItem, card: HTMLElement | undefined): void => {
    navigation.openDetail(item, card ? cardArtElement(card) : undefined);
  };

  const [menuItem, setMenuItem] = createSignal<MediaItem | null>(null);

  const prefetch = (item: MediaItem): void => {
    const target =
      hitAction(item) === 'show' && item.seriesId
        ? { itemId: item.seriesId, isSeries: true }
        : { itemId: item.id, isSeries: item.kind === 'Series' };
    prefetcher.focus(target, item);
  };

  function renderSection(key: SectionKey): JSX.Element {
    switch (key) {
      case 'recent':
        return (
          <RecentRow
            terms={recent()}
            width={RESULTS_WIDTH}
            inset={CLIP_PAD}
            onSelect={searchRecent}
            onRemove={removeRecent}
            onClear={clearRecent}
          />
        );
      case 'suggested':
        return (
          <PosterRail
            id={searchRailId('suggested')}
            title={t('search.suggestions')}
            items={suggested}
            onSelect={openSuggestion}
          />
        );
      case 'none':
        return (
          <div class="search-message" style={{ 'padding-left': `${String(CLIP_PAD)}px` }}>
            <div class="search-message__title" data-testid="search-no-results">
              {t('search.noResults', { query: shown()?.query ?? '' })}
            </div>
            <p class="search-message__body">{t('search.noResultsHint')}</p>
          </div>
        );
      case 'error':
        return (
          <div
            class="search-message search-message--error"
            style={{ 'padding-left': `${String(CLIP_PAD)}px` }}
            data-testid="search-error"
          >
            <div class="search-message__title">
              <IconInfo size={36} />
              <span>{t('search.errorTitle')}</span>
            </div>
            <p class="search-message__body">{t('search.errorBody')}</p>
            <FocusGroup orientation="horizontal" class="search-message__actions">
              <Button
                id="search-retry"
                label={t('common.retry')}
                onSelect={() => {
                  enterOnResult = null;
                  controller.retry();
                }}
              />
            </FocusGroup>
          </div>
        );
      default:
        return <GroupRail group={key} />;
    }
  }

  function GroupRail(props: { group: SearchGroupKey }): JSX.Element {
    const group = createMemo<SearchGroup | undefined>(() =>
      shown()?.groups.find((g) => g.key === props.group),
    );
    const items = (): readonly MediaItem[] => group()?.items ?? [];
    // eslint-disable-next-line solid/reactivity -- a group's kind never changes (sections are keyed by group)
    const kind = groupKind(props.group);
    return (
      <div data-search-group={props.group}>
        <Rail<MediaItem>
          id={searchRailId(props.group)}
          title={groupTitle(props.group)}
          kind={kind}
          items={items()}
          resetKey={shown()?.query}
          inset={CLIP_PAD}
          viewportWidth={RESULTS_WIDTH}
          imageUrl={(item) =>
            (kind === 'landscape'
              ? landscapeImage(session.api, item)
              : posterImage(session.api, item)
            ).src
          }
          onItemFocus={(item, _index, reason) => {
            if (reason !== 'restore') prefetch(item);
          }}
          onSelect={(item, _index, card) => {
            openHit(item, card);
          }}
          onLongSelect={(item) => {
            setMenuItem(item);
          }}
          renderItem={(item, index) => {
            if (kind === 'landscape') {
              const image = () => landscapeImage(session.api, item());
              const subtitle = (): string => {
                const numbers = episodeNumbers(item());
                return numbers
                  ? t('media.episodeTitle', { ...numbers, title: item().name })
                  : item().name;
              };
              return (
                <LandscapeCard
                  index={index()}
                  title={item().seriesName ?? item().name}
                  subtitle={subtitle()}
                  image={image().src}
                  blurhash={image().blurhash}
                  progress={itemProgress(item())}
                  watched={isPlayed(item())}
                  meta="always"
                />
              );
            }
            const poster = () => posterImage(session.api, item());
            return (
              <PosterCard
                index={index()}
                title={item().name}
                subtitle={item().productionYear?.toString()}
                image={poster().src}
                blurhash={poster().blurhash}
                watched={isPlayed(item())}
              />
            );
          }}
        />
      </div>
    );
  }

  function PosterRail(props: {
    id: string;
    title: string;
    items: () => readonly MediaItem[];
    onSelect: (item: MediaItem, card: HTMLElement | undefined) => void;
  }): JSX.Element {
    return (
      <Rail<MediaItem>
        id={props.id}
        title={props.title}
        kind="poster"
        items={props.items()}
        inset={CLIP_PAD}
        viewportWidth={RESULTS_WIDTH}
        imageUrl={(item) => posterImage(session.api, item).src}
        onItemFocus={(item, _index, reason) => {
          if (reason !== 'restore') prefetch(item);
        }}
        onSelect={(item, _index, card) => {
          props.onSelect(item, card);
        }}
        onLongSelect={(item) => {
          setMenuItem(item);
        }}
        renderItem={(item, index) => {
          const poster = () => posterImage(session.api, item());
          return (
            <PosterCard
              index={index()}
              title={item().name}
              subtitle={item().productionYear?.toString()}
              image={poster().src}
              blurhash={poster().blurhash}
              watched={isPlayed(item())}
            />
          );
        }}
      />
    );
  }

  onScreenDeactivate(() => {
    // Deferred: the page OK just opened subscribes to its prefetched data first and keeps it.
    prefetcher.cancel({ defer: 300 });
  });

  /** Left from the first tile/pill of a row goes back to the key used last. */
  const atRowStart = (): boolean => {
    const leaf = manager.focused.get();
    if (!leaf) return false;
    if (leaf.index !== undefined) return leaf.index === 0;
    return leaf.parent?.childAt(0) === leaf;
  };

  const queryEmpty = (): boolean => text() === '';

  // Back: results → keyboard (results group); then the top bar; there → Home.
  const onBack = useSectionBack();

  return (
    <div class="search" data-testid="screen-search">
      <FocusGroup
        orientation="vertical"
        class="search__focus"
        preferredChild={1}
        onBack={onBack}
      >
        <TopNav active="search" />
        <FocusGroup orientation="horizontal" class="search__body">
          <div class="search__left">
            <div
              class="search-query"
              classList={{ 'is-empty': queryEmpty(), 'is-live': enabled() }}
              data-testid="search-query"
            >
              <div class="search-query__scroll">
                <div class="search-query__line">
                  <span class="search-query__text">{text()}</span>
                  <span class="search-query__caret" aria-hidden="true" />
                  <Show when={queryEmpty()}>
                    <span class="search-query__placeholder">{t('search.placeholder')}</span>
                  </Show>
                </div>
              </div>
            </div>
            <div ref={keyboardEl} class="search__keyboard">
              <OnScreenKeyboard
                id={SEARCH_KEYBOARD_ID}
                layout={locale() === 'de' ? 'de' : 'en'}
                value={text()}
                maxLength={MAX_QUERY_LENGTH}
                physicalKeyboard={false}
                onInput={edit}
                onDone={submit}
              />
            </div>
          </div>
          <FocusGroup
            ref={(el) => {
              columnEl = el;
            }}
            orientation="vertical"
            class="search__results"
            classList={{ 'is-stale': loading() }}
            style={{
              top: `${String(SEARCH_RESULTS_TOP)}px`,
              left: `${String(RESULTS_LEFT)}px`,
              width: `${String(RESULTS_WIDTH)}px`,
            }}
            data-testid="search-results"
            onBack={() => focusKeyboard()}
            onDirection={(dir) => {
              if (dir !== 'left' || !atRowStart()) return false;
              return focusKeyboard();
            }}
          >
            <RailList
              id={SEARCH_RESULTS_ID}
              sections={sections()}
              anchor={0}
              viewportHeight={stage.height - SEARCH_RESULTS_TOP}
              overscan={500}
              apiRef={(api) => {
                listApi = api;
              }}
            />
          </FocusGroup>
        </FocusGroup>
      </FocusGroup>
      <ItemMenu
        item={menuItem()}
        onClose={() => setMenuItem(null)}
        actions={actions}
        navigation={navigation}
      />
    </div>
  );
}
