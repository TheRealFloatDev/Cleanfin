import { FocusGroup } from '@cleanfin/focus';
import { IconArrowDown, IconArrowUp, MenuItem, MenuList, Pill, Sheet } from '@cleanfin/ui';
import { createMemo, For, Show, type JSX } from 'solid-js';
import { useI18n, type I18n } from '../../i18n';
import {
  clearFilters,
  DEFAULT_SORT,
  decadesOf,
  hasActiveFilters,
  selectSort,
  sortFields,
  sortLabelKey,
  type LibraryFilters,
  type LibraryKind,
} from './model';

/** Id of the filter row's focus group. */
export const LIBRARY_FILTERS_ID = 'library-filters';
/** Rows a long choice list (genres, decades) shows before it scrolls. */
/** Rows of the Genre/Year sheets: the panel stays clear of the pill row above. */
const MENU_ROWS = 6;

export type FilterMenuKind = 'sort' | 'genre' | 'year';

function decadeLabel(t: I18n['t'], decade: number): string {
  return t('library.decade', { decade: String(decade) });
}

export interface FilterBarProps {
  filters: LibraryFilters;
  onChange: (filters: LibraryFilters) => void;
  /** Sort, Genre or Year was chosen: open its menu. */
  onOpen: (menu: FilterMenuKind) => void;
  /** Right-aligned quiet count ("1,204 Movies"); empty while unknown. */
  count: string;
  /** Hidden (slid up, faded, not reachable by pointer) while the grid is scrolled. */
  visible: boolean;
  /** Show the pills (not for an empty library or a load error). */
  pills: boolean;
  /**
   * Offer the Reset pill while filters narrow the list. Off while the
   * no-match state shows its own "Reset Filters" button: one reset at a time.
   */
  reset: boolean;
}

/**
 * The discreet pill row above the grid: Sort · Genre · Year · Unwatched ·
 * My List · (Reset). Pills show the active choice in their label and turn
 * to soft glass when they narrow the list. Sort, Genre and Year open a small
 * sheet ({@link FilterMenu}); Unwatched and My List toggle directly.
 */
export function FilterBar(props: FilterBarProps): JSX.Element {
  const { t } = useI18n();
  const sortLabel = (): string => t(`library.sortLabel.${sortLabelKey(props.filters.sort)}`);
  const sortChanged = (): boolean =>
    props.filters.sort.field !== DEFAULT_SORT.field ||
    props.filters.sort.direction !== DEFAULT_SORT.direction;

  return (
    <div
      class="library-filters"
      classList={{ 'is-hidden': !props.visible }}
      data-testid="library-filters"
    >
      <Show when={props.pills}>
        <FocusGroup
          id={LIBRARY_FILTERS_ID}
          orientation="horizontal"
          class="library-filters__pills"
          preferredChild={0}
        >
          <Pill
            id="library-sort"
            label={sortLabel()}
            selected={sortChanged()}
            class="library-pill"
            onSelect={() => {
              props.onOpen('sort');
            }}
          />
          <Pill
            id="library-genre"
            label={props.filters.genre ?? t('library.genre')}
            selected={props.filters.genre !== null}
            class="library-pill"
            onSelect={() => {
              props.onOpen('genre');
            }}
          />
          <Pill
            id="library-year"
            label={
              props.filters.decade !== null
                ? decadeLabel(t, props.filters.decade)
                : t('library.year')
            }
            selected={props.filters.decade !== null}
            class="library-pill"
            onSelect={() => {
              props.onOpen('year');
            }}
          />
          <Pill
            id="library-unwatched"
            label={t('library.unwatched')}
            selected={props.filters.unwatched}
            class="library-pill"
            onSelect={() => {
              props.onChange({ ...props.filters, unwatched: !props.filters.unwatched });
            }}
          />
          <Pill
            id="library-favorites"
            label={t('library.myList')}
            selected={props.filters.favorites}
            class="library-pill"
            onSelect={() => {
              props.onChange({ ...props.filters, favorites: !props.filters.favorites });
            }}
          />
          <Show when={props.reset && hasActiveFilters(props.filters)}>
            <Pill
              id="library-reset"
              label={t('library.reset')}
              class="library-pill library-pill--reset"
              onSelect={() => {
                props.onChange(clearFilters(props.filters));
              }}
            />
          </Show>
        </FocusGroup>
      </Show>
      <div class="library-filters__count" data-testid="library-count">
        {props.count}
      </div>
    </div>
  );
}

export interface FilterMenuProps {
  kind: LibraryKind;
  /** The open menu, `null` = closed. */
  menu: FilterMenuKind | null;
  filters: LibraryFilters;
  /** Genre names (the menu shows what is known so far). */
  genres: readonly string[];
  /** Production years (decade menu). */
  years: readonly number[];
  onClose: () => void;
  /** A choice was made (the menu closes first). */
  onChange: (filters: LibraryFilters) => void;
}

/**
 * The small sheet behind the Sort, Genre and Year pills. Render it at screen
 * level (a sheet covers its positioned parent). The checked row is entered
 * first; choosing the current sort again flips its direction.
 */
export function FilterMenu(props: FilterMenuProps): JSX.Element {
  const { t } = useI18n();
  // Keep the last menu's content while the sheet animates out.
  const shown = createMemo<FilterMenuKind>((prev) => props.menu ?? prev, 'sort');
  const apply = (next: LibraryFilters): void => {
    props.onClose();
    props.onChange(next);
  };
  const decades = (): number[] => {
    const list = decadesOf(props.years);
    // A stored decade the library no longer has stays visible (and can be unset).
    const current = props.filters.decade;
    if (current !== null && !list.includes(current)) list.unshift(current);
    return list;
  };
  const genres = (): readonly string[] => {
    const current = props.filters.genre;
    return current !== null && !props.genres.includes(current)
      ? [current, ...props.genres]
      : props.genres;
  };
  const title = (): string => {
    switch (shown()) {
      case 'sort':
        return t('library.sortTitle');
      case 'genre':
        return t('library.genre');
      case 'year':
        return t('library.year');
    }
  };

  return (
    <Sheet
      open={props.menu !== null}
      onClose={() => {
        props.onClose();
      }}
      title={title()}
      subtitle={shown() === 'sort' ? t('library.sortHint') : undefined}
      width={600}
      id="library-menu"
    >
      <Show when={shown() === 'sort'}>
        <MenuList preferred={Math.max(0, sortFields(props.kind).indexOf(props.filters.sort.field))}>
          <For each={sortFields(props.kind)}>
            {(field) => (
              <MenuItem
                id={`library-sort-${field}`}
                label={t(`library.sortField.${field}`)}
                detail={
                  props.filters.sort.field === field
                    ? t(`library.sortDirection.${sortLabelKey(props.filters.sort)}`)
                    : undefined
                }
                detailIcon={
                  props.filters.sort.field === field
                    ? props.filters.sort.direction === 'asc'
                      ? IconArrowUp
                      : IconArrowDown
                    : undefined
                }
                checked={props.filters.sort.field === field}
                onSelect={() => {
                  apply({ ...props.filters, sort: selectSort(props.filters.sort, field) });
                }}
              />
            )}
          </For>
        </MenuList>
      </Show>
      <Show when={shown() === 'genre'}>
        <MenuList
          maxRows={MENU_ROWS}
          preferred={props.filters.genre === null ? 0 : genres().indexOf(props.filters.genre) + 1}
        >
          <MenuItem
            label={t('library.allGenres')}
            checked={props.filters.genre === null}
            onSelect={() => {
              apply({ ...props.filters, genre: null });
            }}
          />
          <For each={genres()}>
            {(genre) => (
              <MenuItem
                label={genre}
                checked={props.filters.genre === genre}
                onSelect={() => {
                  apply({ ...props.filters, genre });
                }}
              />
            )}
          </For>
        </MenuList>
      </Show>
      <Show when={shown() === 'year'}>
        <MenuList
          maxRows={MENU_ROWS}
          preferred={
            props.filters.decade === null ? 0 : decades().indexOf(props.filters.decade) + 1
          }
        >
          <MenuItem
            label={t('library.allYears')}
            checked={props.filters.decade === null}
            onSelect={() => {
              apply({ ...props.filters, decade: null });
            }}
          />
          <For each={decades()}>
            {(decade) => (
              <MenuItem
                label={decadeLabel(t, decade)}
                checked={props.filters.decade === decade}
                onSelect={() => {
                  apply({ ...props.filters, decade });
                }}
              />
            )}
          </For>
        </MenuList>
      </Show>
    </Sheet>
  );
}
