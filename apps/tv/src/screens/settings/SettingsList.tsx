import {
  createFocusable,
  FocusGroup,
  useFocusManager,
  type FocusReason,
  type WheelInput,
} from '@cleanfin/focus';
import { IconCheck, IconChevronRight } from '@cleanfin/ui';
import { createSignal, For, Show, type JSX } from 'solid-js';
import type { SettingsPage, SettingsRow } from './types';

/** Height of the list viewport (stage px) and the margin kept around the focused row. */
const VIEWPORT_HEIGHT = 820;
const REVEAL_MARGIN = 150;

export interface SettingsListProps {
  page: SettingsPage;
  /** Only the top page is focusable. */
  active: boolean;
  /** Group id (`manager.focus(id)` enters it on its remembered/checked row). */
  id: string;
  onRowFocus: (row: SettingsRow) => void;
}

/**
 * One page of the settings screen: an optional heading and a calm list of
 * rows (label left, value right). Long lists scroll by translating the track
 * so the focused row keeps some context around it (D-pad only – rows under
 * a pointer never slide away). The wheel (mouse, Magic Remote) moves the
 * focus row by row like the D-pad, so pointer users reach every row.
 */
export function SettingsList(props: SettingsListProps): JSX.Element {
  const manager = useFocusManager();
  const [offset, setOffset] = createSignal(0);
  let track: HTMLDivElement | undefined;
  let lastWheel = -Infinity;

  const onWheel = (input: WheelInput): boolean => {
    if (input.deltaY === 0) return false;
    const now = performance.now();
    if (now - lastWheel < 120) return true;
    lastWheel = now;
    return manager.move(input.deltaY > 0 ? 'down' : 'up') || true;
  };

  const reveal = (el: HTMLElement, reason: FocusReason): void => {
    if (reason === 'pointer' || !track) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    const max = Math.max(0, track.offsetHeight - VIEWPORT_HEIGHT);
    let next = offset();
    if (bottom - next > VIEWPORT_HEIGHT - REVEAL_MARGIN)
      next = bottom - VIEWPORT_HEIGHT + REVEAL_MARGIN;
    if (top - next < REVEAL_MARGIN) next = top - REVEAL_MARGIN;
    setOffset(Math.round(Math.min(max, Math.max(0, next))));
  };

  const preferred = (): number | undefined => {
    if (!props.page.choice) return undefined;
    const visible = props.page.rows.filter((row) => row.hidden?.() !== true && row.info !== true);
    const index = visible.findIndex((row) => row.checked?.() === true);
    return index >= 0 ? index : undefined;
  };

  return (
    <div class="st-list" data-testid={`settings-page-${props.page.key}`}>
      <div class="st-list__viewport">
        <FocusGroup
          id={props.id}
          ref={(el: HTMLDivElement) => {
            track = el;
          }}
          orientation="vertical"
          disabled={!props.active}
          preferredChild={preferred()}
          onWheel={onWheel}
          class="st-list__track"
          classList={{ 'st-list__track--checks': props.page.choice === true }}
          style={{ transform: `translate3d(0, ${String(-offset())}px, 0)` }}
        >
          <For each={props.page.rows}>
            {(row) => (
              <Show when={row.hidden?.() !== true}>
                <Show when={row.section?.()}>
                  {(section) => <div class="st-list__section">{section()}</div>}
                </Show>
                <Show
                  when={row.info !== true}
                  fallback={
                    <div class="st-row st-row--info" data-testid={`settings-row-${row.key}`}>
                      <div class="st-row__content">
                        <RowContent row={row} checks={false} />
                      </div>
                    </div>
                  }
                >
                  <Row
                    row={row}
                    checks={props.page.choice === true}
                    onFocus={(el, reason) => {
                      reveal(el, reason);
                      props.onRowFocus(row);
                    }}
                  />
                </Show>
              </Show>
            )}
          </For>
        </FocusGroup>
      </div>
    </div>
  );
}

function Row(props: {
  row: SettingsRow;
  checks: boolean;
  onFocus: (el: HTMLElement, reason: FocusReason) => void;
}): JSX.Element {
  let el: HTMLDivElement | undefined;
  const focusable = createFocusable({
    disabled: () => props.row.disabled?.() === true,
    onFocus: (reason) => {
      if (el) props.onFocus(el, reason);
    },
    get onSelect() {
      const handler = props.row.onSelect;
      return handler
        ? () => {
            handler();
          }
        : undefined;
    },
  });
  const content = (): JSX.Element => <RowContent row={props.row} checks={props.checks} />;
  return (
    <div
      ref={(element) => {
        el = element;
        focusable.ref(element);
      }}
      class="st-row"
      classList={{
        'st-row--spaced': props.row.spaced === true,
        'st-row--note': props.row.note !== undefined,
        'st-row--disabled': props.row.disabled?.() === true,
      }}
      role={props.checks ? 'menuitemradio' : 'button'}
      aria-checked={props.checks ? (props.row.checked?.() ? 'true' : 'false') : undefined}
      aria-disabled={props.row.disabled?.() === true ? 'true' : undefined}
      data-testid={`settings-row-${props.row.key}`}
    >
      <div class="st-row__content">{content()}</div>
      <div class="st-row__fill" aria-hidden="true">
        <div class="st-row__plate" />
        <div class="st-row__content">{content()}</div>
      </div>
    </div>
  );
}

/** Label, value and markers of a row (rendered twice by focusable rows: plain and on the plate). */
function RowContent(props: { row: SettingsRow; checks: boolean }): JSX.Element {
  return (
    <>
      <Show when={props.checks}>
        <span class="st-row__check" aria-hidden="true">
          <Show when={props.row.checked?.()}>
            <IconCheck size={28} />
          </Show>
        </span>
      </Show>
      <Show
        when={props.row.note}
        fallback={<span class="st-row__label cf-truncate">{props.row.label()}</span>}
      >
        {(note) => (
          <span class="st-row__text">
            <span class="st-row__label cf-truncate">{props.row.label()}</span>
            <span class="st-row__note cf-truncate">{note()()}</span>
          </span>
        )}
      </Show>
      <Show when={props.row.value?.()}>
        {(value) => (
          <span class="st-row__value">
            <Show when={props.row.valueIcon?.()}>
              {(Icon) => {
                const I = Icon();
                return <I size={26} class="st-row__value-icon" />;
              }}
            </Show>
            <span class="cf-truncate">{value()}</span>
          </span>
        )}
      </Show>
      <Show when={props.row.opens}>
        <IconChevronRight size={28} class="st-row__chevron" />
      </Show>
    </>
  );
}
