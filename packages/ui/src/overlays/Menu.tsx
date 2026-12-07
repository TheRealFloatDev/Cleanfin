import { createFocusable, FocusGroup, useFocusManager, type FocusReason } from '@cleanfin/focus';
import { createSignal, onCleanup, Show, type JSX } from 'solid-js';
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
  /**
   * Show at most this many rows; longer lists scroll (translateY) to keep the
   * focused row in view, with soft fades at the edges where more rows follow.
   * The wheel moves the focus. Default: no limit.
   */
  maxRows?: number;
  class?: string;
  children?: JSX.Element;
}

/** Height of one menu row plus the gap to the next (`.cf-menu__item`). */
export const MENU_ROW_PITCH = 76;
const MENU_ROW_HEIGHT = 72;

/**
 * First visible row of a scrolling menu after focus moved to `focused`: the
 * view moves as little as possible while the focused row keeps one row of
 * context above and below it (where there is one).
 */
export function menuScrollFirst(
  current: number,
  focused: number,
  count: number,
  rows: number,
): number {
  const max = Math.max(0, count - rows);
  const lo = focused + 2 - rows;
  const hi = focused - 1;
  const wanted = lo > hi ? focused - Math.floor(rows / 2) : Math.min(Math.max(current, lo), hi);
  return Math.min(Math.max(wanted, 0), max);
}

/** Vertical option list (context menu, audio/subtitle selection, sort order). */
export function MenuList(props: MenuListProps): JSX.Element {
  const className = (): string =>
    cx('cf-menu', props.checkColumn !== false && 'cf-menu--checks', props.class);
  return (
    <Show
      when={props.maxRows}
      fallback={
        <FocusGroup
          orientation="vertical"
          role="menu"
          preferredChild={props.preferred}
          class={className()}
        >
          {props.children}
        </FocusGroup>
      }
    >
      {(rows) => <ScrollingMenu rows={rows()} props={props} class={className()} />}
    </Show>
  );
}

function ScrollingMenu(local: { rows: number; props: MenuListProps; class: string }): JSX.Element {
  const manager = useFocusManager();
  const [count, setCount] = createSignal(0);
  const [first, setFirst] = createSignal(0);
  let group: HTMLElement | undefined;
  let lastWheel = -Infinity;
  let observer: MutationObserver | undefined;
  const measure = (): number => {
    const n = group ? group.children.length : 0;
    if (n !== count()) {
      setCount(n);
      // Rows can arrive (or go) while the menu is open, e.g. genres that load
      // after the sheet opened: keep the window inside the list.
      setFirst((current) => Math.max(0, Math.min(current, n - local.rows)));
    }
    return n;
  };
  onCleanup(() => observer?.disconnect());
  const visible = (): number => Math.min(local.rows, Math.max(count(), 1));
  return (
    <div
      class="cf-menu-scroll"
      classList={{
        'has-above': first() > 0,
        'has-below': first() + local.rows < count(),
      }}
      style={{
        height: `${String(visible() * MENU_ROW_PITCH - (MENU_ROW_PITCH - MENU_ROW_HEIGHT))}px`,
      }}
    >
      <div
        class="cf-menu-scroll__track"
        style={{ transform: `translate3d(0, ${String(-first() * MENU_ROW_PITCH)}px, 0)` }}
      >
        <FocusGroup
          ref={(el: HTMLElement) => {
            group = el;
            queueMicrotask(measure);
            observer?.disconnect();
            observer = new MutationObserver(() => measure());
            observer.observe(el, { childList: true });
          }}
          orientation="vertical"
          role="menu"
          preferredChild={local.props.preferred}
          class={local.class}
          onChildFocus={(index: number) => {
            setFirst((current) => menuScrollFirst(current, index, measure(), local.rows));
          }}
          onWheel={(input: { deltaY: number }) => {
            if (input.deltaY === 0) return false;
            const now = performance.now();
            if (now - lastWheel < 120) return true;
            lastWheel = now;
            return manager.move(input.deltaY > 0 ? 'down' : 'up') || true;
          }}
        >
          {local.props.children}
        </FocusGroup>
      </div>
      <div class="cf-menu-scroll__fade cf-menu-scroll__fade--top" aria-hidden="true" />
      <div class="cf-menu-scroll__fade cf-menu-scroll__fade--bottom" aria-hidden="true" />
    </div>
  );
}

export interface MenuItemProps {
  label: string;
  /** Secondary text on the right (e.g. "Dolby Digital 5.1", "Default"). */
  detail?: string;
  /** Small icon after the detail (e.g. the direction of the current sort). */
  detailIcon?: IconComponent;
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
      <Show when={props.detailIcon}>
        {(Icon) => {
          const I = Icon();
          return <I size={26} class="cf-menu__detail-icon" />;
        }}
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
