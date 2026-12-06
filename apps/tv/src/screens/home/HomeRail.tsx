import type { ImageHost, MediaItem } from '@cleanfin/core';
import { LandscapeCard, PosterCard, Rail } from '@cleanfin/ui';
import type { Accessor, JSX } from 'solid-js';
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
  );
}
