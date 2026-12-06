import type { MediaItem } from '@cleanfin/core';
import {
  IconCheck,
  IconInfo,
  IconPlay,
  IconPlus,
  MenuItem,
  MenuList,
  Sheet,
  type IconComponent,
} from '@cleanfin/ui';
import { createMemo, Show, type JSX } from 'solid-js';
import type { UserDataActions } from '../../data/mutations';
import { episodeNumbers, isFavorite, isPlayed, resumePosition } from '../../data/media';
import { useI18n } from '../../i18n';
import type { MediaNavigation } from './navigation';

export interface ItemMenuProps {
  /** The item the menu is open for; `null` = closed. */
  item: MediaItem | null;
  onClose: () => void;
  actions: UserDataActions;
  navigation: MediaNavigation;
  /** Short feedback after an action. */
  toast: (text: string, icon?: IconComponent) => void;
  /** Offer "Details" (not on the item's own page). Default true. */
  details?: boolean;
  /** Offer "Mark season as watched" for this season (episode lists). */
  season?: MediaItem;
}

/**
 * Long-OK context sheet for a tile: play, watched/unwatched, My List,
 * details; for episodes also "Go to show" (or "Mark season as watched" on a
 * show's page). Every change gives a toast; a failed change is rolled back
 * by the mutation and reported.
 */
export function ItemMenu(props: ItemMenuProps): JSX.Element {
  const { t } = useI18n();
  // Keep the last item while the sheet animates out.
  const shown = createMemo<MediaItem | null>((prev) => props.item ?? prev, null);

  /** Closes the sheet and returns the item it was opened for. */
  const take = (): MediaItem | null => {
    const item = props.item;
    if (item) props.onClose();
    return item;
  };

  /** Toasts `message` once a user-data change succeeded, or a failure notice. */
  const report = (change: Promise<void>, message: string): void => {
    change.then(
      () => {
        props.toast(message, IconCheck);
      },
      () => {
        props.toast(t('details.actionFailed'), IconInfo);
      },
    );
  };

  const subtitle = (): string | undefined => {
    const item = shown();
    if (!item) return undefined;
    const numbers = episodeNumbers(item);
    if (numbers) return t('media.episodeTitle', { ...numbers, title: item.name });
    return item.productionYear ? String(item.productionYear) : undefined;
  };

  return (
    <Sheet
      open={props.item !== null}
      onClose={() => {
        props.onClose();
      }}
      title={shown()?.kind === 'Episode' ? (shown()?.seriesName ?? shown()?.name) : shown()?.name}
      subtitle={subtitle()}
      width={640}
      id="item-menu"
    >
      <Show when={shown()}>
        {(item) => (
          <MenuList checkColumn={false}>
            <Show when={item().kind !== 'Series' && item().kind !== 'BoxSet'}>
              <MenuItem
                id="item-menu-play"
                label={resumePosition(item()) > 0 ? t('details.resume') : t('details.play')}
                icon={IconPlay}
                onSelect={() => {
                  const target = take();
                  if (target) props.navigation.play(target);
                }}
              />
            </Show>
            <MenuItem
              id="item-menu-watched"
              label={isPlayed(item()) ? t('details.markUnwatched') : t('details.markWatched')}
              icon={IconCheck}
              onSelect={() => {
                const target = take();
                if (!target) return;
                const value = !isPlayed(target);
                report(
                  props.actions.setPlayed(target, value),
                  value ? t('details.markedWatched') : t('details.markedUnwatched'),
                );
              }}
            />
            <Show when={props.season}>
              {(season) => (
                <MenuItem
                  id="item-menu-season"
                  label={t('details.markSeasonWatched')}
                  icon={IconCheck}
                  onSelect={() => {
                    const target = season();
                    if (!take()) return;
                    report(props.actions.setPlayed(target, true), t('details.seasonMarkedWatched'));
                  }}
                />
              )}
            </Show>
            <Show when={item().kind !== 'Episode'}>
              <MenuItem
                id="item-menu-list"
                label={
                  isFavorite(item()) ? t('details.removeFromMyList') : t('details.addToMyList')
                }
                icon={isFavorite(item()) ? IconCheck : IconPlus}
                onSelect={() => {
                  const target = take();
                  if (!target) return;
                  const value = !isFavorite(target);
                  report(
                    props.actions.setFavorite(target, value),
                    value ? t('details.addedToList') : t('details.removedFromList'),
                  );
                }}
              />
            </Show>
            <Show when={item().kind === 'Episode' && item().seriesId && !props.season}>
              <MenuItem
                id="item-menu-show"
                label={t('details.goToShow')}
                icon={IconInfo}
                onSelect={() => {
                  const target = take();
                  if (target?.seriesId)
                    props.navigation.openShow(target.seriesId, target.seriesName);
                }}
              />
            </Show>
            <Show when={props.details !== false && item().kind !== 'Episode'}>
              <MenuItem
                id="item-menu-details"
                label={t('details.details')}
                icon={IconInfo}
                onSelect={() => {
                  const target = take();
                  if (target) props.navigation.openDetail(target);
                }}
              />
            </Show>
          </MenuList>
        )}
      </Show>
    </Sheet>
  );
}
