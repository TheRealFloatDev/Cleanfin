import { createFocusable, FocusGroup, type FocusReason } from '@cleanfin/focus';
import { Show, type JSX } from 'solid-js';
import { IconCheck, type IconComponent } from '../icons/icons';
import { cx } from '../util/cx';
import './menu.css';

export interface MenuListProps {
  /**
   * Item entered first (position among the items). Typically the checked one,
   * so an audio/subtitle menu opens on the current track.
   */
  preferred?: number;
  /** Reserve the check column even if nothing is checked (aligned labels). Default true. */
  checkColumn?: boolean;
  class?: string;
  children?: JSX.Element;
}

/** Vertical option list (context menu, audio/subtitle selection, sort order). */
export function MenuList(props: MenuListProps): JSX.Element {
  return (
    <FocusGroup
      orientation="vertical"
      role="menu"
      preferredChild={props.preferred}
      class={cx('cf-menu', props.checkColumn !== false && 'cf-menu--checks', props.class)}
    >
      {props.children}
    </FocusGroup>
  );
}

export interface MenuItemProps {
  label: string;
  /** Secondary text on the right (e.g. "Dolby Digital 5.1", "Default"). */
  detail?: string;
  icon?: IconComponent;
  /** Active choice: check mark. */
  checked?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  onFocus?: (reason: FocusReason) => void;
  id?: string;
}

/**
 * One row of a `MenuList`. Focus fades in a white fill carrying an inverse
 * copy of the content (opacity only, no colour transitions).
 */
export function MenuItem(props: MenuItemProps): JSX.Element {
  const focusable = createFocusable({
    get id() {
      return props.id;
    },
    disabled: () => props.disabled,
    onFocus: (reason) => props.onFocus?.(reason),
    get onSelect() {
      const handler = props.onSelect;
      return handler
        ? () => {
            handler();
          }
        : undefined;
    },
  });
  const content = (): JSX.Element => (
    <>
      <span class="cf-menu__check" aria-hidden="true">
        <Show when={props.checked}>
          <IconCheck size={28} />
        </Show>
      </span>
      <Show when={props.icon}>
        {(Icon) => {
          const I = Icon();
          return <I size={30} class="cf-menu__icon" />;
        }}
      </Show>
      <span class="cf-menu__label cf-truncate">{props.label}</span>
      <Show when={props.detail}>
        <span class="cf-menu__detail cf-truncate">{props.detail}</span>
      </Show>
    </>
  );
  return (
    <div
      ref={focusable.ref}
      role="menuitemradio"
      aria-checked={props.checked ? 'true' : 'false'}
      aria-disabled={props.disabled ? 'true' : undefined}
      class={cx('cf-menu__item', props.disabled && 'is-disabled')}
    >
      <div class="cf-menu__row">{content()}</div>
      <div class="cf-menu__fill" aria-hidden="true">
        <div class="cf-menu__row">{content()}</div>
      </div>
    </div>
  );
}
