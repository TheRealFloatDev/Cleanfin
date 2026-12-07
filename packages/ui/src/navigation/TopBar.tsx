import { createFocusGroup } from '@cleanfin/focus';
import { For, type JSX } from 'solid-js';
import { GlassSurface } from '../components/misc';
import { Pill } from '../focusable/controls';
import type { IconComponent } from '../icons/icons';
import { cx } from '../util/cx';
import './top-bar.css';

export interface TopBarItem {
  key: string;
  /** Visible text; for `iconOnly` entries the accessible name. */
  label: string;
  icon?: IconComponent;
  /** Round image instead of an icon (profile avatar). */
  image?: string;
  /** Custom round artwork instead of icon/image (e.g. an avatar with initials). */
  art?: () => JSX.Element;
  /** Show only the icon/image (search, profile). */
  iconOnly?: boolean;
}

export interface TopBarProps {
  items: readonly TopBarItem[];
  /** Key of the current section (marked; focus enters here first). */
  active?: string;
  /** OK on an entry. Moving focus across entries does nothing – no screen loads while browsing. */
  onSelect: (key: string) => void;
  /** Show or hide (transform/opacity); a hidden bar is not focusable. Default true. */
  visible?: boolean;
  /**
   * Real backdrop blur (default false). The bar sits over the crossfading,
   * slowly zooming hero, so a blur would be re-rendered on every frame there;
   * the default is a cheap translucent gradient. Opt in only over static content.
   */
  blur?: boolean;
  id?: string;
  class?: string;
}

/**
 * Centred tvOS-style pill bar on a small glass surface. Entries are chosen
 * with OK (not on focus). Hiding slides it up and fades it out.
 */
export function TopBar(props: TopBarProps): JSX.Element {
  const activeIndex = (): number => {
    const i = props.items.findIndex((item) => item.key === props.active);
    return i < 0 ? 0 : i;
  };
  const hidden = (): boolean => props.visible === false;
  const group = createFocusGroup({
    get id() {
      return props.id;
    },
    orientation: 'horizontal',
    disabled: hidden,
    // Entering the bar from below lands on the current section, never on a
    // remembered entry the user only passed by.
    rememberLast: false,
    preferredChild: activeIndex,
  });
  return (
    <nav
      ref={group.ref}
      class={cx('cf-topbar', hidden() && 'is-hidden', props.class)}
      aria-hidden={hidden() ? 'true' : undefined}
    >
      <GlassSurface
        blur={props.blur === true}
        tone="regular"
        radius="pill"
        class="cf-topbar__glass"
      >
        <group.Provider>
          <For each={props.items}>
            {(item) => (
              <Pill
                class="cf-topbar__pill"
                label={item.label}
                icon={item.icon}
                image={item.image}
                art={item.art}
                iconOnly={item.iconOnly}
                selected={item.key === props.active}
                onSelect={() => {
                  props.onSelect(item.key);
                }}
              />
            )}
          </For>
        </group.Provider>
      </GlassSurface>
    </nav>
  );
}
