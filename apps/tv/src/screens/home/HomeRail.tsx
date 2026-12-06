import type { ImageHost, MediaItem } from '@cleanfin/core';
import { createFocusable } from '@cleanfin/focus';
import { LandscapeCard, PosterCard, Rail, RAIL_TITLE_HEIGHT, safeArea, tile } from '@cleanfin/ui';
import { Show, type Accessor, type JSX } from 'solid-js';
import { landscapeImage, posterImage, tileLogoUrl } from '../../data/images';
import { episodeNumbers, isPlayed, itemProgress, remainingSeconds } from '../../data/media';
import { useI18n } from '../../i18n';
import type { HomeRow } from './rows';

export interface HomeRailProps {
  row: Accessor<HomeRow>;
  host: ImageHost;
  onSelect: (row: HomeRow, item: MediaItem, card: HTMLElement | undefined) => void;
  onLongSelect: (row: HomeRow, item: MediaItem) => void;
}

/** One home row: 16:9 tiles with progress (Continue Watching, Up Next) or posters. */
export function HomeRail(props: HomeRailProps): JSX.Element {
  const { t, formatRemaining } = useI18n();
  // eslint-disable-next-line solid/reactivity -- the kind of a row never changes (rails are keyed by row)
  const kind = props.row().kind;

  const landscapeSubtitle = (item: MediaItem): string | undefined => {
    const numbers = episodeNumbers(item);
    if (numbers) return t('media.episodeTitle', { ...numbers, title: item.name });
    const left = remainingSeconds(item);
    if (left !== undefined) return formatRemaining(left);
    return item.productionYear ? String(item.productionYear) : undefined;
  };

  const art = (item: MediaItem) =>
    kind === 'poster' ? posterImage(props.host, item) : landscapeImage(props.host, item);

  // A plain getter (not an inline conditional, which the compiler would wrap in a memo
  // created outside any owner when the Rail reads it from a focus callback).
  const items = (): readonly MediaItem[] | undefined => {
    const row = props.row();
    return row.loading ? undefined : row.items;
  };

  return (
    <div class="home-rail">
      <Show when={props.row().loading}>
        <LoadingHolder kind={kind} />
      </Show>
      <Rail<MediaItem>
        title={props.row().title}
        kind={kind}
        items={items()}
        loading={props.row().loading}
        skeletonCount={kind === 'poster' ? 7 : 5}
        imageUrl={(item) => art(item).src}
        onSelect={(item, _index, card) => {
          props.onSelect(props.row(), item, card);
        }}
        onLongSelect={(item) => {
          props.onLongSelect(props.row(), item);
        }}
        renderItem={(item, index) => {
          if (kind === 'poster') {
            const poster = () => posterImage(props.host, item());
            return (
              <PosterCard
                index={index()}
                // A single new episode (in "New in <shows>") is shown as its show.
                title={(item().kind === 'Episode' ? item().seriesName : undefined) ?? item().name}
                subtitle={
                  item().kind === 'Episode'
                    ? landscapeSubtitle(item())
                    : item().productionYear?.toString()
                }
                image={poster().src}
                blurhash={poster().blurhash}
                watched={isPlayed(item())}
              />
            );
          }
          const image = () => landscapeImage(props.host, item());
          return (
            <LandscapeCard
              index={index()}
              title={(item().kind === 'Episode' ? item().seriesName : undefined) ?? item().name}
              subtitle={landscapeSubtitle(item())}
              image={image().src}
              blurhash={image().blurhash}
              logo={image().isThumb ? undefined : tileLogoUrl(props.host, item())}
              progress={itemProgress(item())}
              meta="always"
            />
          );
        }}
      />
    </div>
  );
}

/**
 * Focus target over the first skeleton tile of a loading row: something is
 * focusable from the first frame (D-pad works, the top bar is reachable),
 * and focus moves into the row when its tiles arrive.
 */
function LoadingHolder(props: { kind: HomeRow['kind'] }): JSX.Element {
  const focusable = createFocusable({});
  const { t } = useI18n();
  return (
    <div
      ref={focusable.ref}
      class="home-rail__holder"
      role="progressbar"
      aria-label={t('common.loading')}
      style={{
        top: `${String(RAIL_TITLE_HEIGHT)}px`,
        left: `${String(safeArea.x)}px`,
        width: `${String(props.kind === 'poster' ? tile.posterWidth : tile.landscapeWidth)}px`,
        height: `${String(props.kind === 'poster' ? tile.posterHeight : tile.landscapeHeight)}px`,
      }}
    />
  );
}
