import type { ImageHost, MediaItem } from '@cleanfin/core';
import { FocusGroup } from '@cleanfin/focus';
import {
  Button,
  createSettler,
  IconInfo,
  LandscapeCard,
  Pill,
  Rail,
  SectionContext,
  useSection,
  type SectionMemory,
} from '@cleanfin/ui';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  untrack,
  type Accessor,
  type JSX,
} from 'solid-js';
import { landscapeImage } from '../../data/images';
import { episodeNumbers, isPlayed, itemProgress } from '../../data/media';
import { useEpisodes, useSeasons } from '../../data/queries';
import { useI18n } from '../../i18n';
import { initialEpisodeIndex, initialSeasonId, seasonTitle } from './series';

/** Height of the episodes section (pills, rail, overview, gap). */
export const EPISODES_SECTION_HEIGHT = 600;
/** y of the episode rail inside the section (pill row 64 + gap 32; see detail.css). */
export const EPISODES_RAIL_TOP = 96;
/** Season switch on focus after this rest (no request per pill while moving across). */
const SEASON_SETTLE_MS = 250;

export interface SeriesEpisodesProps {
  seriesId: string;
  host: ImageHost;
  /** The show's next episode (`undefined` while unknown). */
  nextEpisode: Accessor<MediaItem | null | undefined>;
  enabled: Accessor<boolean>;
  onPlay: (episode: MediaItem) => void;
  onMenu: (episode: MediaItem, season: MediaItem | undefined) => void;
  /** The episode rail of the selected season is there (with its tiles); `railId` is its focus id. */
  onRailReady?: (railId: string) => void;
}

/**
 * Season pills and the episode rail of a show, with the focused episode's
 * description below. Opens on the next episode's season with that episode
 * pre-focused (entering the section from above lands on it). Focusing a pill
 * switches the season after a short rest; OK switches at once.
 */
export function SeriesEpisodes(props: SeriesEpisodesProps): JSX.Element {
  const { t, formatDuration } = useI18n();
  const seasons = useSeasons(() => props.seriesId, {
    // eslint-disable-next-line solid/reactivity -- an accessor, read by the query
    enabled: props.enabled,
  });
  const [chosen, setChosen] = createSignal<string>();
  /**
   * The selected season: the user's choice, else the next episode's season.
   * Fixed once both are known – marking an episode watched moves the show's
   * next episode (possibly into the next season), but must not switch the
   * season (and re-create the rail) under the user. Before the seasons are
   * there, the next episode's season lets the episodes load in parallel.
   */
  const seasonId = createMemo(() => {
    const own = chosen();
    if (own) return own;
    const next = props.nextEpisode();
    if (!seasons.data) return next?.seasonId;
    return initialSeasonId(seasons.data, next);
  });
  createEffect(() => {
    if (untrack(chosen) || !seasons.data || props.nextEpisode() === undefined) return;
    const resolved = untrack(seasonId);
    if (resolved) setChosen(resolved);
  });
  const episodes = useEpisodes(() => props.seriesId, seasonId, {
    // eslint-disable-next-line solid/reactivity -- an accessor, read by the query
    enabled: props.enabled,
  });
  const season = (): MediaItem | undefined => seasons.data?.find((s) => s.id === seasonId());
  /** `error`/`empty`: the rail area shows a message with a focusable Retry instead. */
  const railState = (): 'loading' | 'error' | 'empty' | 'ready' => {
    if (episodes.data && episodes.data.length > 0) return 'ready';
    if (seasons.isError || episodes.isError) return 'error';
    if (seasons.isSuccess && seasons.data.length === 0) return 'empty';
    if (episodes.isSuccess) return 'empty';
    return 'loading';
  };
  const retry = (): void => {
    if (seasons.isError || (seasons.data?.length ?? 0) === 0) void seasons.refetch();
    if (seasonId()) void episodes.refetch();
  };

  const settler = createSettler<string>(SEASON_SETTLE_MS, (id) => setChosen(id));
  onCleanup(() => {
    settler.cancel();
  });

  // The rail sits below the pills, and each season has its own scroll memory:
  // wrap the list's section context (logical rects offset by the pill row).
  const outer = useSection();
  const memory = new Map<string, SectionMemory>();
  const railSection: SectionContext = {
    index: outer?.index ?? 0,
    origin: () => {
      const o = outer?.origin();
      return o ? { ...o, top: o.top + EPISODES_RAIL_TOP * o.scale } : null;
    },
    memory: () => memory.get(seasonId() ?? ''),
    remember: (state) => {
      memory.set(seasonId() ?? '', state);
    },
    report: (item, index) => {
      outer?.report(item, index);
    },
  };

  const [focused, setFocused] = createSignal<MediaItem>();
  // The pre-focused episode's description shows before the rail has focus.
  createEffect(() => {
    const list = episodes.data;
    if (!list || list.length === 0) return;
    const current = untrack(focused);
    if (current && list.some((e) => e.id === current.id)) return;
    setFocused(list[initialEpisodeIndex(list, props.nextEpisode())]);
  });

  const selectedSeasonIndex = (): number =>
    Math.max(
      0,
      (seasons.data ?? []).findIndex((s) => s.id === seasonId()),
    );

  const label = (s: MediaItem): string => {
    const title = seasonTitle(s);
    if (title.kind === 'specials') return t('details.specials');
    if (title.kind === 'number') return t('details.season', { number: title.number });
    return title.name;
  };

  const episodeTitle = (e: MediaItem): string =>
    e.indexNumber !== undefined
      ? t('media.episodeNumber', { number: e.indexNumber, title: e.name })
      : e.name;

  const focusedMeta = (): string => {
    const e = focused();
    if (!e) return '';
    const parts: string[] = [];
    const numbers = episodeNumbers(e);
    if (numbers) parts.push(t('media.episode', numbers));
    if (e.durationSeconds) parts.push(formatDuration(e.durationSeconds));
    if (e.premiereDate) parts.push(new Date(e.premiereDate).getFullYear().toString());
    return parts.join(' · ');
  };

  return (
    <FocusGroup orientation="vertical" class="episodes" preferredChild={1}>
      {/* Entering the pills (from the rail) always lands on the selected season. */}
      <FocusGroup
        orientation="horizontal"
        class="episodes__seasons"
        rememberLast={false}
        preferredChild={selectedSeasonIndex()}
      >
        <For each={seasons.data ?? []}>
          {(s) => (
            <Pill
              class="episodes__pill"
              label={label(s)}
              selected={s.id === seasonId()}
              onFocus={(reason) => {
                if (reason !== 'restore') settler.push(s.id);
              }}
              onSelect={() => {
                settler.cancel();
                setChosen(s.id);
              }}
            />
          )}
        </For>
      </FocusGroup>
      <div class="episodes__rail">
        <SectionContext.Provider value={railSection}>
          <Show
            when={railState() === 'ready' ? seasonId() : undefined}
            keyed
            fallback={
              <Show
                when={railState() === 'error' || railState() === 'empty'}
                fallback={
                  <Rail<MediaItem>
                    kind="landscape"
                    items={undefined}
                    loading
                    skeletonCount={5}
                    renderItem={() => null}
                  />
                }
              >
                <div
                  class="episodes__state"
                  data-testid={railState() === 'error' ? 'episodes-error' : 'episodes-empty'}
                >
                  <div class="episodes__state-message">
                    <Show when={railState() === 'error'}>
                      <IconInfo size={32} />
                    </Show>
                    <span>
                      {railState() === 'error'
                        ? t('recovery.episodesFailed')
                        : t('recovery.noEpisodes')}
                    </span>
                  </div>
                  <Button
                    id="episodes-retry"
                    class="episodes__state-action"
                    label={railState() === 'error' ? t('common.retry') : t('recovery.reload')}
                    variant="secondary"
                    onSelect={retry}
                  />
                </div>
              </Show>
            }
          >
            {(id) => {
              onMount(() => {
                props.onRailReady?.(`episodes-${id}`);
              });
              return (
                <Rail<MediaItem>
                  id={`episodes-${id}`}
                  kind="landscape"
                  items={episodes.data}
                  initialIndex={initialEpisodeIndex(episodes.data ?? [], props.nextEpisode())}
                  imageUrl={(e) => landscapeImage(props.host, e).src}
                  onItemFocus={(e) => setFocused(e)}
                  onSelect={(e) => {
                    props.onPlay(e);
                  }}
                  onLongSelect={(e) => {
                    props.onMenu(e, season());
                  }}
                  renderItem={(item, index) => {
                    const image = () => landscapeImage(props.host, item());
                    const duration = (): number => item().durationSeconds ?? 0;
                    return (
                      <LandscapeCard
                        index={index()}
                        title={episodeTitle(item())}
                        subtitle={duration() > 0 ? formatDuration(duration()) : undefined}
                        image={image().src}
                        blurhash={image().blurhash}
                        progress={itemProgress(item())}
                        watched={isPlayed(item())}
                        meta="always"
                      />
                    );
                  }}
                />
              );
            }}
          </Show>
        </SectionContext.Provider>
      </div>
      <div class="episodes__about">
        <div class="episodes__meta">{focusedMeta()}</div>
        <p class="episodes__overview">{focused()?.overview ?? ''}</p>
      </div>
    </FocusGroup>
  );
}
