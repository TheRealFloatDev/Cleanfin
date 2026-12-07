import { getChapterImageUrl, type Chapter, type MediaItem, type TrackOption } from '@cleanfin/core';
import { FocusGroup, FocusScope, type FocusReason } from '@cleanfin/focus';
import {
  Badge,
  Button,
  IconInfo,
  LandscapeCard,
  MenuItem,
  MenuList,
  Pill,
  Presence,
  Rail,
  type MotionKeyframe,
} from '@cleanfin/ui';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  type JSX,
} from 'solid-js';
import { useI18n } from '../../i18n';
import { itemTitles, PLAYBACK_RATES, rateLabel, trackLabel } from '../../player/format';
import {
  qualityOptions,
  qualityOptionText,
  qualitySource,
  sameQualityOptions,
} from '../../player/quality';
import type { PlayerState } from '../../player/state';

export type PanelTab = 'info' | 'chapters' | 'audio' | 'subtitles' | 'quality' | 'speed';
export const PANEL_TABS: readonly PanelTab[] = [
  'info',
  'chapters',
  'audio',
  'subtitles',
  'quality',
  'speed',
];

export interface PlayerPanelProps {
  open: boolean;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  state: PlayerState;
  /** Image host (`session.api`). */
  api: { readonly address: string };
  statsVisible: boolean;
  onToggleStats: () => void;
  onSeek: (seconds: number) => void;
  onAudio: (index: number) => void;
  onSubtitle: (index: number) => void;
  onRate: (rate: number) => void;
  /** Quality for this playback: bit/s, `undefined` = automatic. */
  onQuality: (bitsPerSecond: number | undefined) => void;
  /** The global "Max. bitrate" setting (bit/s), `null` = automatic. */
  maxBitrate: number | null;
}

const ENTER: MotionKeyframe[] = [
  { opacity: 0, transform: 'translate3d(0, 48px, 0)' },
  { opacity: 1, transform: 'translate3d(0, 0, 0)' },
];
const EXIT: MotionKeyframe[] = [
  { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  { opacity: 0, transform: 'translate3d(0, 32px, 0)' },
];

/**
 * Height of one menu row incl. gap (MenuItem 72 + 4). A full menu
 * (VISIBLE_ROWS × ROW + MENU_PADDING = 320) is the fixed `.panel__content`
 * height in player.css: keep both in step.
 */
const ROW = 76;
const VISIBLE_ROWS = 4;
/** Vertical padding of the menu box (top + bottom). */
const MENU_PADDING = 16;

/**
 * Panel from below (Down in the player): tabs Info · Chapters · Audio ·
 * Subtitles · Quality · Speed. Tabs switch on focus; a choice applies at once and the
 * panel stays open. Up on the tab row or Back closes it. A glass look from
 * alpha and a gradient only – no backdrop blur over running video.
 */
export function PlayerPanel(props: PlayerPanelProps): JSX.Element {
  const i18n = useI18n();
  // eslint-disable-next-line solid/reactivity -- the state object never changes; its accessors are reactive
  const s = props.state;
  const tabLabel = (tab: PanelTab): string => i18n.t(`player.tabs.${tab}`);

  // Wall clock for "Ends at" (Info tab): ticks only while that tab is open.
  const [now, setNow] = createSignal(Date.now());
  createEffect(() => {
    if (!props.open || props.tab !== 'info') return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    onCleanup(() => {
      window.clearInterval(id);
    });
  });
  const endsAt = (): string | undefined => {
    const duration = s.durationSeconds();
    if (duration === undefined || !Number.isFinite(duration) || !(duration > 0)) return undefined;
    const left = Math.max(0, duration - s.positionSeconds());
    return i18n.t('player.endsAt', {
      time: i18n.formatTime(now() + (left / (s.rate() || 1)) * 1000),
    });
  };

  return (
    <Presence when={props.open} enter={ENTER} exit={EXIT} token="screen" exitToken="fade">
      <div class="panel" data-testid="player-panel">
        <FocusScope
          class="panel__sheet"
          active={props.open}
          onBack={() => {
            props.onClose();
            return true;
          }}
        >
          <FocusGroup
            orientation="horizontal"
            class="panel__tabs"
            preferredChild={PANEL_TABS.indexOf(props.tab)}
            onDirection={(dir) => {
              if (dir !== 'up') return false;
              props.onClose();
              return true;
            }}
          >
            <For each={PANEL_TABS}>
              {(tab) => (
                <Pill
                  class="panel__tab"
                  label={tabLabel(tab)}
                  selected={props.tab === tab}
                  onFocus={() => {
                    props.onTab(tab);
                  }}
                />
              )}
            </For>
          </FocusGroup>
          <div class="panel__content" data-tab={props.tab}>
            <Switch>
              <Match when={props.tab === 'info'}>
                <InfoTab
                  item={s.item()}
                  endsAt={endsAt}
                  statsVisible={props.statsVisible}
                  onToggleStats={props.onToggleStats}
                />
              </Match>
              <Match when={props.tab === 'chapters'}>
                <ChaptersTab
                  item={s.item()}
                  api={props.api}
                  position={s.positionSeconds}
                  onSeek={props.onSeek}
                />
              </Match>
              <Match when={props.tab === 'audio'}>
                <TrackMenu
                  tracks={s.audioTracks()}
                  selected={s.audioStreamIndex()}
                  label={(track, position) => trackLabel(track, i18n, position)}
                  onSelect={props.onAudio}
                  testId="player-audio-menu"
                />
              </Match>
              <Match when={props.tab === 'subtitles'}>
                <TrackMenu
                  tracks={s.subtitleTracks()}
                  selected={s.subtitle().index}
                  offLabel={i18n.t('player.subtitlesOff')}
                  label={(track, position) => trackLabel(track, i18n, position)}
                  onSelect={props.onSubtitle}
                  testId="player-subtitle-menu"
                />
              </Match>
              <Match when={props.tab === 'quality'}>
                <QualityMenu state={s} maxBitrate={props.maxBitrate} onSelect={props.onQuality} />
              </Match>
              <Match when={props.tab === 'speed'}>
                <ScrollMenu
                  count={PLAYBACK_RATES.length}
                  preferred={Math.max(0, PLAYBACK_RATES.indexOf(s.rate() as 1))}
                  testId="player-speed-menu"
                >
                  {(onFocus) => (
                    <For each={PLAYBACK_RATES}>
                      {(rate, i) => (
                        <MenuItem
                          label={rateLabel(rate, i18n)}
                          checked={s.rate() === rate}
                          onFocus={() => {
                            onFocus(i());
                          }}
                          onSelect={() => {
                            props.onRate(rate);
                          }}
                        />
                      )}
                    </For>
                  )}
                </ScrollMenu>
              </Match>
            </Switch>
          </div>
        </FocusScope>
      </div>
    </Presence>
  );
}

/**
 * Quality for this playback: "Automatic" (the global setting) with the
 * source as detail, then fixed steps below the source. The rows stay the
 * same objects while the stream restarts, so focus and scroll stay put.
 */
function QualityMenu(props: {
  state: PlayerState;
  maxBitrate: number | null;
  onSelect: (bitsPerSecond: number | undefined) => void;
}): JSX.Element {
  const i18n = useI18n();
  // The item's own media source objects: stable across restarts (a new plan
  // carries a new copy of the same source).
  const mediaSource = createMemo(() => {
    const item = props.state.item();
    const id = props.state.plan()?.mediaSource.id;
    return item?.mediaSources.find((m) => m.id === id) ?? item?.mediaSources[0];
  });
  const source = createMemo(() => qualitySource(mediaSource()));
  const options = createMemo(
    () => qualityOptions(source(), props.maxBitrate, props.state.maxBitrateOverride()),
    undefined,
    { equals: sameQualityOptions },
  );
  const selected = (): number => {
    const override = props.state.maxBitrateOverride();
    return Math.max(
      0,
      options().findIndex((o) => o.bitrate === override),
    );
  };
  return (
    <ScrollMenu count={options().length} preferred={selected()} testId="player-quality-menu">
      {(onFocus) => (
        <For each={options()}>
          {(option, i) => {
            const text = (): { label: string; detail: string | undefined } =>
              qualityOptionText(option, source(), props.maxBitrate, i18n);
            return (
              <MenuItem
                label={text().label}
                detail={text().detail}
                checked={props.state.maxBitrateOverride() === option.bitrate}
                onFocus={() => {
                  onFocus(i());
                }}
                onSelect={() => {
                  props.onSelect(option.bitrate);
                }}
              />
            );
          }}
        </For>
      )}
    </ScrollMenu>
  );
}

function InfoTab(props: {
  item: MediaItem | undefined;
  endsAt: () => string | undefined;
  statsVisible: boolean;
  onToggleStats: () => void;
}): JSX.Element {
  const i18n = useI18n();
  const titles = createMemo(() => (props.item ? itemTitles(props.item, i18n) : undefined));
  const meta = (): string[] => {
    const item = props.item;
    if (!item) return [];
    const parts: string[] = [];
    if (item.productionYear) parts.push(String(item.productionYear));
    if (item.durationSeconds) parts.push(i18n.formatDuration(item.durationSeconds));
    return parts;
  };
  const badges = (): string[] => {
    const stream = props.item?.mediaSources[0]?.streams.find((st) => st.type === 'video');
    const result: string[] = [];
    if (stream?.width && stream.width >= 3200) result.push('4K');
    const range = stream?.videoRangeType;
    if (range?.startsWith('DOVI')) result.push('Dolby Vision');
    else if (range === 'HDR10' || range === 'HDR10Plus')
      result.push(range === 'HDR10' ? 'HDR10' : 'HDR10+');
    else if (range === 'HLG') result.push('HLG');
    if (props.item?.officialRating) result.push(props.item.officialRating);
    return result;
  };
  return (
    <div class="panel-info">
      <div class="panel-info__text">
        <Show when={titles()?.eyebrow}>
          <div class="panel-info__eyebrow">{titles()?.eyebrow}</div>
        </Show>
        <div class="panel-info__title cf-truncate">{titles()?.title}</div>
        <div class="panel-info__meta">
          <span>{meta().join(' · ')}</span>
          <Show when={props.endsAt()}>
            {(text) => (
              <span class="panel-info__ends" data-testid="player-ends-at">
                {text()}
              </span>
            )}
          </Show>
          <For each={badges()}>{(badge) => <Badge class="panel-info__badge">{badge}</Badge>}</For>
        </div>
        <Show when={props.item?.overview}>
          <p class="panel-info__overview cf-clamp-3">{props.item?.overview}</p>
        </Show>
      </div>
      <FocusGroup orientation="vertical" class="panel-info__actions">
        <Button
          label={props.statsVisible ? i18n.t('player.hideStats') : i18n.t('player.showStats')}
          icon={IconInfo}
          variant="secondary"
          onSelect={() => {
            props.onToggleStats();
          }}
          onLongSelect={() => {
            props.onToggleStats();
          }}
        />
      </FocusGroup>
    </div>
  );
}

function ChaptersTab(props: {
  item: MediaItem | undefined;
  api: { readonly address: string };
  position: () => number;
  onSeek: (seconds: number) => void;
}): JSX.Element {
  const i18n = useI18n();
  const chapters = (): readonly Chapter[] => props.item?.chapters ?? [];
  // Start on the chapter that is playing.
  const current = (): number => {
    const list = chapters();
    const position = props.position();
    let index = 0;
    for (let i = 0; i < list.length; i++) if ((list[i]?.startSeconds ?? 0) <= position) index = i;
    return index;
  };
  return (
    <Show
      when={chapters().length > 0}
      fallback={<p class="panel__empty">{i18n.t('player.noChapters')}</p>}
    >
      <Rail
        items={chapters()}
        kind="landscape"
        itemWidth={320}
        itemHeight={180}
        inset={48}
        viewportWidth={1824}
        initialIndex={current()}
        id="player-chapters"
        imageUrl={(chapter) => chapterImage(props, chapter)}
        onSelect={(chapter) => {
          props.onSeek(chapter.startSeconds);
        }}
        renderItem={(chapter, index) => (
          <LandscapeCard
            index={index()}
            width={320}
            title={chapter().name ?? i18n.t('player.chapterNumber', { number: index() + 1 })}
            subtitle={i18n.formatClock(chapter().startSeconds)}
            image={chapterImage(props, chapter())}
            meta="always"
          />
        )}
      />
    </Show>
  );
}

function chapterImage(
  props: { item: MediaItem | undefined; api: { readonly address: string } },
  chapter: Chapter,
): string | undefined {
  const item = props.item;
  return item ? getChapterImageUrl(props.api, item.id, chapter, { maxWidth: 480 }) : undefined;
}

function TrackMenu(props: {
  tracks: readonly TrackOption[];
  selected: number | undefined;
  offLabel?: string;
  /** `position`: 1-based number of the track in the menu (for "Track N"). */
  label: (track: TrackOption, position: number) => string;
  onSelect: (index: number) => void;
  testId: string;
}): JSX.Element {
  const i18n = useI18n();
  const hasOff = (): boolean => props.offLabel !== undefined;
  const count = (): number => props.tracks.length + (hasOff() ? 1 : 0);
  const preferred = (): number => {
    const at = props.tracks.findIndex((t) => t.index === props.selected);
    if (at >= 0) return at + (hasOff() ? 1 : 0);
    return 0;
  };
  return (
    <Show when={count() > 0} fallback={<p class="panel__empty">{i18n.t('player.noTracks')}</p>}>
      <ScrollMenu count={count()} preferred={preferred()} testId={props.testId}>
        {(onFocus) => (
          <>
            <Show when={props.offLabel}>
              {(label) => (
                <MenuItem
                  label={label()}
                  checked={props.selected === undefined || props.selected < 0}
                  onFocus={() => {
                    onFocus(0);
                  }}
                  onSelect={() => {
                    props.onSelect(-1);
                  }}
                />
              )}
            </Show>
            <For each={props.tracks}>
              {(track, i) => (
                <MenuItem
                  label={props.label(track, i() + 1)}
                  checked={track.index === props.selected}
                  detail={track.isDefault ? i18n.t('player.defaultTrack') : undefined}
                  onFocus={() => {
                    onFocus(i() + (hasOff() ? 1 : 0));
                  }}
                  onSelect={() => {
                    props.onSelect(track.index);
                  }}
                />
              )}
            </For>
          </>
        )}
      </ScrollMenu>
    </Show>
  );
}

/**
 * A `MenuList` as high as its rows (at most `VISIBLE_ROWS`) that scrolls
 * (translateY) to keep the focused row in view; fades at the top/bottom edge
 * show that more rows follow.
 */
function ScrollMenu(props: {
  count: number;
  preferred: number;
  testId: string;
  children: (onFocus: (index: number, reason?: FocusReason) => void) => JSX.Element;
}): JSX.Element {
  const [focused, setFocused] = createSignal(0);
  const max = (): number => Math.max(0, props.count - VISIBLE_ROWS);
  const first = (): number => Math.min(Math.max(focused() - 1, 0), max());
  return (
    <div
      class="panel-menu"
      classList={{ 'has-above': first() > 0, 'has-below': first() < max() }}
      style={{ height: `${String(Math.min(props.count, VISIBLE_ROWS) * ROW + MENU_PADDING)}px` }}
      data-testid={props.testId}
    >
      <div
        class="panel-menu__track"
        style={{ transform: `translate3d(0, ${String(-first() * ROW)}px, 0)` }}
      >
        <MenuList preferred={props.preferred}>{props.children(setFocused)}</MenuList>
      </div>
      <div class="panel-menu__fade panel-menu__fade--top" />
      <div class="panel-menu__fade panel-menu__fade--bottom" />
    </div>
  );
}
