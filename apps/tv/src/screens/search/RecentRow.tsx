import { createFocusGroup, getElement, type FocusNode, type FocusReason } from '@cleanfin/focus';
import { Pill } from '@cleanfin/ui';
import { createSignal, For, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';

export interface RecentRowProps {
  terms: readonly string[];
  /** Width of the visible row (px); pills beyond it scroll in when focused. */
  width: number;
  /** Left inset of the first pill (aligned with the rails' tiles). */
  inset: number;
  onSelect: (term: string) => void;
  onRemove: (term: string) => void;
  onClear: () => void;
}

/** Height of the recent-searches section (title, pills, spacing to the next rail). */
export const RECENT_SECTION_HEIGHT = 40 + 20 + 56 + 56;

/**
 * "Recent searches": one calm line of pills (OK searches again, long OK
 * removes one), "Clear All" at the end. The line scrolls horizontally when a
 * pill outside the view gets the focus (transform only; one layout read per
 * move, from the focused pill).
 */
export function RecentRow(props: RecentRowProps): JSX.Element {
  const { t } = useI18n();
  const [offset, setOffset] = createSignal(0);

  const reveal = (child: FocusNode, reason: FocusReason): void => {
    if (reason === 'pointer') return; // never slide the row away under the pointer
    const el = getElement(child) as HTMLElement | undefined;
    if (!el) return;
    const left = el.offsetLeft;
    const right = left + el.offsetWidth;
    const view = props.width - props.inset * 2;
    const x = offset();
    if (left - x < 0) setOffset(Math.max(0, left));
    else if (right - x > view) setOffset(right - view);
  };

  const group = createFocusGroup({
    orientation: 'horizontal',
    onChildFocus: (_index, child, reason) => {
      reveal(child, reason);
    },
  });

  return (
    <div class="search-recent">
      <div class="search-recent__head" style={{ 'padding-left': `${String(props.inset)}px` }}>
        <h2 class="search-recent__title">{t('search.recent')}</h2>
        <span class="search-recent__hint">{t('search.recentHint')}</span>
      </div>
      <div class="search-recent__viewport" style={{ 'padding-left': `${String(props.inset)}px` }}>
        <div
          ref={group.ref}
          class="search-recent__track"
          style={{ transform: `translate3d(${String(-offset())}px, 0, 0)` }}
        >
          <group.Provider>
            <For each={props.terms}>
              {(term) => (
                <Pill
                  class="search-recent__pill"
                  label={term}
                  onSelect={() => {
                    props.onSelect(term);
                  }}
                  onLongSelect={() => {
                    props.onRemove(term);
                  }}
                />
              )}
            </For>
            <Pill
              id="search-recent-clear"
              class="search-recent__pill search-recent__clear"
              label={t('search.clearRecent')}
              onSelect={() => {
                props.onClear();
              }}
            />
          </group.Provider>
        </div>
      </div>
    </div>
  );
}
