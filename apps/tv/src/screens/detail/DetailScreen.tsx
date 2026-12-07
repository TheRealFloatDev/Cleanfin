import type { MediaItem } from '@cleanfin/core';
import { createFocusable, FocusGroup, useFocusManager } from '@cleanfin/focus';
import {
  Badge,
  Button,
  ButtonRow,
  cardArtElement,
  ErrorState,
  IconCheck,
  IconInfo,
  IconPlay,
  IconPlus,
  PosterCard,
  Rail,
  RailList,
  railHeight,
  railSectionHeight,
  Skeleton,
  tile,
  type RailListApi,
  type RailListSection,
} from '@cleanfin/ui';
import { useQuery } from '@tanstack/solid-query';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  type Accessor,
  type JSX,
} from 'solid-js';
import { backdropUrl, logoUrl, personImage, posterImage } from '../../data/images';
import {
  fileInfo,
  isFavorite,
  isPlayed,
  itemProgress,
  qualityBadges,
  remainingSeconds,
} from '../../data/media';
import { applyOverlay, useUserDataActions, type UserDataOverlay } from '../../data/mutations';
import {
  queryKeys,
  useCollectionItems,
  useItemDetails,
  useLocalTrailers,
  useNextEpisode,
  useSeasons,
  useSimilarItems,
} from '../../data/queries';
import { useRefreshOnReturn } from '../../data/refresh';
import { useI18n } from '../../i18n';
import { languageName } from '../../player/format';
import {
  onScreenDeactivate,
  useRouter,
  useScreen,
  useSharedElementTarget,
  type ScreenProps,
} from '../../router';
import { useActiveSession } from '../../session';
import { useToast } from '../../shell/layers';
import { useThemeMusic } from '../../theme-music/useThemeMusic';
import type { ScreenParams } from '../params';
import { collectionPlayTarget, collectionYears } from './collection';
import { DetailBackdrop } from './DetailBackdrop';
import { ItemMenu } from './ItemMenu';
import { DETAIL_SHARED, useMediaNavigation } from './navigation';
import { PERSON_SIZE, PersonCard } from './PersonCard';
import { seriesMainAction } from './series';
import { EPISODES_SECTION_HEIGHT, SeriesEpisodes } from './SeriesEpisodes';
import './detail.css';

/**
 * Height of the header section: the full stage, so the next section starts
 * below the fold (no heading peeking in at the bottom edge). The header's
 * content sits at its bottom (detail.css `.detail-header`).
 */
export const DETAIL_HEADER_HEIGHT = 1080;
/** y where a focused lower section is held. */
const DETAIL_ANCHOR = 150;
const CAST_LIMIT = 24;
const FILE_INFO_HEIGHT = 380;

type SectionKey = 'header' | 'episodes' | 'cast' | 'similar' | 'collection' | 'file';

/**
 * Detail page of a movie, show or collection. Renders at once from the list
 * item it was opened with (details are usually prefetched while the tile had
 * focus) and fills in what arrives later. Sections: header (logo, meta,
 * badges, overview, actions) · episodes (shows) · cast · similar titles ·
 * collection items · file info. Scrolling down dims the backdrop and slides
 * the header away (RailList: transform + opacity only).
 */
export function DetailScreen(props: ScreenProps<ScreenParams['detail']>): JSX.Element {
  const i18n = useI18n();
  const { t, formatDuration } = i18n;
  const screen = useScreen<'detail'>();
  const session = useActiveSession();
  const router = useRouter();
  const navigation = useMediaNavigation();
  const actions = useUserDataActions();
  const toast = useToast();
  const active = screen.isActive;
  /**
   * Network work runs while the page is on top – and from mount until the
   * details answered once: a page covered at once (OK on "Play" while it still
   * flew in) loads behind the player, so Back does not reveal a bare page.
   */
  const [answered, setAnswered] = createSignal(false);
  const enabled = (): boolean => active() || !answered();
  const sharedTarget = useSharedElementTarget(DETAIL_SHARED, { radius: 0 });

  // eslint-disable-next-line solid/reactivity -- params are fixed per screen instance
  const params = props.params;
  const details = useItemDetails(
    () => params.itemId,
    () => params.item,
    { enabled },
  );
  // Optimistic favourite/watched state while only the list item is shown (see mutations.ts).
  const overlay = useQuery<UserDataOverlay | null>(() => ({
    queryKey: queryKeys.userDataOverlay(session, params.itemId),
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
  }));
  /** Best data so far: details, else the list item (with a pending favourite/watched change). */
  const item = (): MediaItem | undefined =>
    applyOverlay(
      details.data ?? params.item,
      overlay.data,
      details.data && !details.isPlaceholderData ? details.dataUpdatedAt : 0,
    );
  createEffect(() => {
    if (details.isFetched) setAnswered(true);
  });
  /** The details failed and only the list item (or nothing) is shown. */
  const detailsFailed = (): boolean => details.isError && !details.data;
  const ofItem = <R,>(fn: (value: MediaItem) => R): R | undefined => {
    const value = item();
    return value ? fn(value) : undefined;
  };
  const badges = (): readonly string[] => ofItem(qualityBadges) ?? [];
  const loaded = (): boolean => details.isSuccess && !details.isPlaceholderData;
  const kind = (): MediaItem['kind'] | undefined => item()?.kind;
  const isCollection = (): boolean => kind() === 'BoxSet';

  /** Known from the route (`kind`) or the data: a show's queries start without waiting for its details. */
  const isSeries = (): boolean => kind() === 'Series' || (!item() && params.kind === 'Series');
  const nextEpisode = useNextEpisode(() => (isSeries() ? params.itemId : undefined), {
    enabled,
  });
  // Shared with the episodes section; started here so it runs in parallel with the details.
  useSeasons(() => (isSeries() ? params.itemId : undefined), { enabled });
  const nextEpisodeValue = (): MediaItem | null | undefined =>
    isSeries() ? nextEpisode.data : undefined;
  const trailers = useLocalTrailers(
    () => ((item()?.localTrailerCount ?? 0) > 0 ? params.itemId : undefined),
    { enabled },
  );
  const trailer = (): MediaItem | undefined => trailers.data?.[0];
  // Back from the player or another page: refresh what may have changed meanwhile.
  useRefreshOnReturn((s) => [
    queryKeys.item(s, params.itemId),
    queryKeys.series(s, params.itemId),
    ...(params.item?.seriesId ? [queryKeys.series(s, params.item.seriesId)] : []),
  ]);
  const similar = useSimilarItems(() => params.itemId, {
    enabled: () => enabled() && kind() !== undefined && kind() !== 'BoxSet',
  });
  const collection = useCollectionItems(() => (isCollection() ? params.itemId : undefined), {
    enabled,
  });
  /** A collection's first unwatched title (release order); undefined elsewhere or while loading. */
  const collectionTarget = createMemo(() =>
    isCollection() ? collectionPlayTarget(collection.data) : undefined,
  );
  // Collections rarely have artwork of their own: borrow the first title's backdrop.
  const backdrop = (): string | undefined =>
    ofItem((value) => backdropUrl(session.api, value)) ??
    (isCollection()
      ? (collection.data ?? []).map((m) => backdropUrl(session.api, m)).find(Boolean)
      : undefined);

  const manager = useFocusManager();
  const [scrolled, setScrolled] = createSignal(false);
  let listApi: RailListApi | undefined;
  /**
   * Back (the app's model, as on Home): scrolled down → first back to the top
   * with the focus on the main action; a second Back leaves the page. A page
   * opened at an episode (search hit) starts there: Back from the episodes
   * leaves at once.
   */
  const onBack = (): boolean => {
    if (!scrolled() || !listApi) return false;
    if (params.episode !== undefined && listApi.focusedKey() === 'episodes') return false;
    listApi.scrollToTop();
    manager.focus('detail-play');
    return true;
  };
  const [menu, setMenu] = createSignal<{ item: MediaItem; season?: MediaItem } | null>(null);

  onScreenDeactivate(() => {
    toast.hide();
  });
  useThemeMusic(() => params.itemId);

  // ---- Sections (structure follows the data; content follows the key) --------------------
  const people = createMemo(() =>
    (item()?.people ?? [])
      .filter((p) => p.type === 'Actor' || p.type === 'Director')
      .slice(0, CAST_LIMIT),
  );
  const info = createMemo(() => {
    const current = item();
    return current ? fileInfo(current, (code) => languageName(code, i18n)) : undefined;
  });
  const sectionKeys = createMemo<SectionKey[]>(
    () => {
      const keys: SectionKey[] = ['header'];
      if (isSeries()) keys.push('episodes');
      if (kind() === 'BoxSet' && (collection.data?.length ?? 0) > 0) keys.push('collection');
      if (people().length > 0) keys.push('cast');
      if ((similar.data?.length ?? 0) > 0) keys.push('similar');
      if (info() && kind() !== 'Series') keys.push('file');
      return keys;
    },
    ['header'],
    { equals: (a, b) => a.length === b.length && a.every((k, i) => k === b[i]) },
  );

  const heightOf = (key: SectionKey): number => {
    switch (key) {
      case 'header':
        return DETAIL_HEADER_HEIGHT;
      case 'episodes':
        return EPISODES_SECTION_HEIGHT;
      case 'cast':
        return railHeight('poster', true, PERSON_SIZE) + tile.rowGap;
      case 'similar':
      case 'collection':
        return railSectionHeight('poster');
      case 'file':
        return FILE_INFO_HEIGHT;
    }
  };

  // The RailList mounts each section once per key and keeps it while sections
  // above it appear (cast and similar titles arrive after the list item):
  // the content must follow the key, never the position.
  const sections = createMemo<RailListSection[]>(() =>
    sectionKeys().map((key) => ({
      key,
      height: heightOf(key),
      render: () => renderSection(key),
    })),
  );

  // Opened for one episode (search hit): once its rail is there, the episode gets the
  // focus – unless the user already moved on this page.
  let episodeFocused = params.episode === undefined;
  if (!episodeFocused) {
    const USER_INPUT = ['keydown', 'pointerdown', 'wheel'] as const;
    const moved = (): void => {
      episodeFocused = true;
      stopWatching();
    };
    const stopWatching = (): void => {
      for (const type of USER_INPUT) window.removeEventListener(type, moved, true);
    };
    for (const type of USER_INPUT) window.addEventListener(type, moved, true);
    onCleanup(stopWatching);
  }
  const focusEpisode = (railId: string): void => {
    if (episodeFocused) return;
    episodeFocused = true;
    manager.focus(railId);
  };

  const openMenu = (target: MediaItem, season?: MediaItem): void => {
    setMenu({ item: target, season });
  };

  const renderSection = (key: SectionKey): JSX.Element => {
    switch (key) {
      case 'header':
        return <Header />;
      case 'episodes':
        return (
          <SeriesEpisodes
            seriesId={params.itemId}
            host={session.api}
            nextEpisode={() => params.episode ?? nextEpisodeValue()}
            onRailReady={focusEpisode}
            enabled={enabled}
            onPlay={(episode) => {
              navigation.play(episode);
            }}
            onMenu={openMenu}
          />
        );
      case 'cast':
        return (
          <Rail
            title={t('details.cast')}
            items={people()}
            itemWidth={PERSON_SIZE}
            itemHeight={PERSON_SIZE}
            imageUrl={(p) => personImage(session.api, p).src}
            renderItem={(person, index) => (
              <PersonCard
                index={index()}
                name={person().name}
                role={person().type === 'Director' ? t('details.director') : person().role}
                image={personImage(session.api, person()).src}
                blurhash={person().blurHash}
              />
            )}
          />
        );
      case 'similar':
      case 'collection':
        return (
          <PosterRail
            title={key === 'similar' ? t('details.similar') : t('details.inCollection')}
            items={() => (key === 'similar' ? similar.data : collection.data) ?? []}
            // The collection rail starts on the title the main button plays.
            initialIndex={
              key === 'collection'
                ? Math.max(
                    0,
                    (collection.data ?? []).findIndex((m) => m.id === collectionTarget()?.item.id),
                  )
                : undefined
            }
          />
        );
      case 'file':
        return <FileInfoSection />;
    }
  };

  function PosterRail(rail: {
    title: string;
    items: Accessor<readonly MediaItem[]>;
    initialIndex?: number;
  }): JSX.Element {
    return (
      <Rail<MediaItem>
        title={rail.title}
        initialIndex={rail.initialIndex}
        kind="poster"
        items={rail.items()}
        imageUrl={(m) => posterImage(session.api, m).src}
        onSelect={(m, _i, card) => {
          if (m.kind === 'Episode') navigation.play(m);
          else navigation.openDetail(m, card ? cardArtElement(card) : undefined);
        }}
        onLongSelect={(m) => {
          openMenu(m);
        }}
        renderItem={(m, index) => {
          const image = () => posterImage(session.api, m());
          return (
            <PosterCard
              index={index()}
              title={m().name}
              subtitle={m().productionYear?.toString()}
              image={image().src}
              blurhash={image().blurhash}
              watched={isPlayed(m())}
            />
          );
        }}
      />
    );
  }

  // ---- Header --------------------------------------------------------------------------------
  const meta = createMemo<string[]>(() => {
    const current = item();
    if (!current) return [];
    const parts: string[] = [];
    if (current.kind === 'BoxSet') {
      const years = collectionYears(collection.data);
      if (years) parts.push(years);
      const count = collection.data?.length ?? current.childCount;
      if (count) parts.push(t('library.collectionCount', { count }));
      if (current.genres.length > 0) parts.push(current.genres.slice(0, 2).join(', '));
      return parts;
    }
    if (current.productionYear) {
      const end =
        current.kind === 'Series' && current.endDate && current.status === 'Ended'
          ? new Date(current.endDate).getFullYear()
          : undefined;
      parts.push(
        end && end !== current.productionYear
          ? `${String(current.productionYear)}–${String(end)}`
          : String(current.productionYear),
      );
    }
    if (current.kind === 'Series') {
      if (current.childCount) parts.push(t('details.seasonCount', { count: current.childCount }));
    } else if (current.durationSeconds) {
      parts.push(formatDuration(current.durationSeconds));
    }
    if (current.genres.length > 0) parts.push(current.genres.slice(0, 2).join(', '));
    return parts;
  });

  function Header(): JSX.Element {
    const logo = (): string | undefined => {
      const current = item();
      return current ? logoUrl(session.api, current) : undefined;
    };
    const [logoFailed, setLogoFailed] = createSignal(false);
    const title = (): string => item()?.name ?? params.title ?? '';
    return (
      <div class="detail-header">
        <div class="detail-header__brand">
          <Show
            when={logo() && !logoFailed()}
            fallback={
              <Show when={title()} fallback={<Skeleton shape="line" width={520} height={72} />}>
                <h1 class="detail-header__title">{title()}</h1>
              </Show>
            }
          >
            <img
              class="detail-header__logo"
              src={logo()}
              alt={title()}
              draggable={false}
              onError={() => setLogoFailed(true)}
            />
          </Show>
        </div>
        <div class="detail-header__meta">
          <span class="detail-header__facts">{meta().join(' · ')}</span>
          <Show when={item()?.officialRating}>
            {(rating) => <Badge class="detail-header__badge">{rating()}</Badge>}
          </Show>
          <For each={badges()}>
            {(badge) => <Badge class="detail-header__badge">{badge}</Badge>}
          </For>
        </div>
        <Show
          when={item()?.overview}
          fallback={
            <Show
              when={!loaded() && !detailsFailed()}
              fallback={<p class="detail-header__overview is-empty">{t('details.noOverview')}</p>}
            >
              <div class="detail-header__overview-skeleton">
                <Skeleton shape="line" width={820} height={26} />
                <Skeleton shape="line" width={760} height={26} />
              </div>
            </Show>
          }
        >
          <p class="detail-header__overview">{item()?.overview}</p>
        </Show>
        <Show when={detailsFailed()}>
          <div class="detail-header__error" data-testid="detail-inline-error">
            <IconInfo size={28} />
            <span>{t('recovery.detailsFailed')}</span>
          </div>
        </Show>
        <Actions />
        <Show when={collectionTarget()}>
          {(next) => (
            <p class="detail-header__target" data-testid="detail-collection-target">
              {t(next().resume ? 'library.resumeFrom' : 'library.playFrom', {
                title: next().item.name,
              })}
            </p>
          )}
        </Show>
      </div>
    );
  }

  function Actions(): JSX.Element {
    const target = (): MediaItem | undefined => {
      const current = item();
      if (!current) return undefined;
      if (isSeries()) return nextEpisodeValue() ?? undefined;
      if (isCollection()) return collectionTarget()?.item;
      return current;
    };
    const progress = (): number | undefined => {
      const current = target();
      return current ? itemProgress(current) : undefined;
    };
    /** A show whose episode to play is not known yet (the button says "Loading…"). */
    const waiting = (): boolean =>
      (isSeries() && nextEpisodeValue() === undefined && !nextEpisode.isError) ||
      (isCollection() && collection.isPending && !collection.isError);
    /** Plays a title; a show inside a collection opens its page instead. */
    const start = (current: MediaItem): void => {
      if (current.kind === 'Series') navigation.openDetail(current);
      else navigation.play(current);
    };
    const [playWhenReady, setPlayWhenReady] = createSignal(false);
    // OK pressed while loading: play as soon as the episode is known (if still on this page).
    createEffect(() => {
      if (!playWhenReady() || waiting()) return;
      setPlayWhenReady(false);
      const current = target();
      if (current && active()) start(current);
    });
    const mainLabel = (): string => {
      const current = item();
      if (isCollection()) {
        if (collection.isError && !collection.data) return t('common.retry');
        if (waiting()) return t('common.loading');
        // A generic label: the title it plays is named below the buttons.
        return collectionTarget()?.resume ? t('details.resume') : t('details.play');
      }
      if (isSeries()) {
        if (nextEpisode.isError && nextEpisodeValue() === undefined) return t('common.retry');
        if (waiting()) return t('common.loading');
        const action = seriesMainAction(nextEpisodeValue());
        if (
          action.kind === 'resume' &&
          action.season !== undefined &&
          action.episode !== undefined
        ) {
          return t('details.resumeEpisode', { season: action.season, episode: action.episode });
        }
        if (action.kind === 'play' && action.season !== undefined && action.episode !== undefined) {
          return t('details.playEpisodeShort', { season: action.season, episode: action.episode });
        }
        return action.kind === 'resume' ? t('details.resume') : t('details.play');
      }
      const left = current ? remainingSeconds(current) : undefined;
      if (left !== undefined)
        return t('details.resumeRemaining', { duration: formatDuration(left) });
      return t('details.play');
    };
    // A plain getter, not an inline condition: the compiler would wrap that in a
    // memo created outside any owner when the focus manager reads it on OK.
    const nothingToPlay = (): boolean =>
      (isSeries() && seriesMainAction(nextEpisodeValue()).kind === 'none') ||
      (isCollection() && !waiting() && !collection.isError && collectionTarget() === undefined);
    const favorite = (): boolean => {
      const current = item();
      return current ? isFavorite(current) : false;
    };
    const played = (): boolean => {
      const current = item();
      return current ? isPlayed(current) : false;
    };
    const toggle = (change: (current: MediaItem) => Promise<string>): void => {
      const current = item();
      if (!current) return;
      change(current).then(
        (message) => {
          toast.show(message, { icon: IconCheck });
        },
        () => {
          toast.show(t('details.actionFailed'), { icon: IconInfo });
        },
      );
    };
    return (
      <ButtonRow class="detail-header__actions" preferred={0}>
        <Button
          id="detail-play"
          label={mainLabel()}
          icon={IconPlay}
          // Stays focusable while loading (start focus); disabled only when nothing is playable.
          disabled={nothingToPlay()}
          onSelect={() => {
            if (isSeries() && nextEpisode.isError && nextEpisodeValue() === undefined) {
              void nextEpisode.refetch();
              return;
            }
            if (isCollection() && collection.isError && !collection.data) {
              void collection.refetch();
              return;
            }
            if (waiting()) {
              setPlayWhenReady(true);
              return;
            }
            const current = target();
            if (current) start(current);
          }}
        />
        <Show when={detailsFailed()}>
          <Button
            id="detail-retry"
            label={t('common.retry')}
            variant="secondary"
            onSelect={() => {
              void details.refetch();
            }}
          />
        </Show>
        <Show when={progress() !== undefined}>
          <Button
            id="detail-restart"
            label={t('details.startOver')}
            variant="secondary"
            onSelect={() => {
              const current = target();
              if (current) navigation.play(current, { fromStart: true });
            }}
          />
        </Show>
        <Button
          id="detail-list"
          label={favorite() ? t('details.inList') : t('details.addToList')}
          icon={favorite() ? IconCheck : IconPlus}
          variant="secondary"
          disabled={!item()}
          onSelect={() => {
            toggle(async (current) => {
              const value = !isFavorite(current);
              await actions.setFavorite(current, value);
              return value ? t('details.addedToList') : t('details.removedFromList');
            });
          }}
        />
        <Show when={kind() !== 'BoxSet'}>
          <Button
            id="detail-watched"
            label={played() ? t('details.watched') : t('details.markWatched')}
            icon={played() ? IconCheck : undefined}
            variant="secondary"
            disabled={!item()}
            onSelect={() => {
              toggle(async (current) => {
                const value = !isPlayed(current);
                await actions.setPlayed(current, value);
                return value ? t('details.markedWatched') : t('details.markedUnwatched');
              });
            }}
          />
        </Show>
        <Show when={trailer()}>
          {(first) => (
            <Button
              id="detail-trailer"
              label={t('details.trailer')}
              variant="secondary"
              onSelect={() => {
                navigation.playTrailer(first());
              }}
            />
          )}
        </Show>
      </ButtonRow>
    );
  }

  function FileInfoSection(): JSX.Element {
    const focusable = createFocusable({});
    const rows = (): [string, string][] => {
      const current = info();
      if (!current) return [];
      const out: [string, string][] = [];
      if (current.resolution) out.push([t('details.resolution'), current.resolution]);
      if (current.video) out.push([t('details.video'), current.video]);
      if (current.audio.length > 0)
        out.push([t('details.audioTracks'), current.audio.slice(0, 4).join('\n')]);
      if (current.subtitles.length > 0) {
        out.push([t('details.subtitles'), current.subtitles.join(', ')]);
      }
      if (current.container) out.push([t('details.container'), current.container]);
      return out;
    };
    return (
      <div class="file-info">
        <h2 class="file-info__title">{t('details.fileInfo')}</h2>
        <div ref={focusable.ref} class="file-info__table">
          <For each={rows()}>
            {([label, value]) => (
              <div class="file-info__row">
                <div class="file-info__label">{label}</div>
                <div class="file-info__value">{value}</div>
              </div>
            )}
          </For>
        </div>
      </div>
    );
  }

  return (
    <div class="detail" data-testid="screen-detail">
      <DetailBackdrop ref={sharedTarget} src={backdrop()} dimmed={scrolled()} />
      <Switch
        fallback={
          <FocusGroup orientation="vertical" class="detail__focus" onBack={onBack}>
            <RailList
              id="detail-sections"
              class="detail__sections"
              sections={sections()}
              anchor={DETAIL_ANCHOR}
              overscan={600}
              onFocusChange={(focus) => setScrolled(focus.sectionIndex > 0)}
              apiRef={(api) => {
                listApi = api;
              }}
            />
          </FocusGroup>
        }
      >
        <Match when={details.isError && !item()}>
          <div class="detail__state" data-testid="detail-error">
            <ErrorState
              icon={IconInfo}
              title={t('errors.networkTitle')}
              message={t('errors.networkBody')}
            />
            <ButtonRow class="detail__state-actions" align="center">
              <Button
                label={t('common.retry')}
                onSelect={() => {
                  void details.refetch();
                }}
              />
              <Button
                label={t('common.back')}
                variant="secondary"
                onSelect={() => {
                  router.back();
                }}
              />
            </ButtonRow>
          </div>
        </Match>
      </Switch>
      <ItemMenu
        item={menu()?.item ?? null}
        season={menu()?.season}
        onClose={() => setMenu(null)}
        actions={actions}
        navigation={navigation}
      />
    </div>
  );
}
