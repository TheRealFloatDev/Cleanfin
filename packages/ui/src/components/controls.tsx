import { Show, splitProps, type JSX } from 'solid-js';
import type { IconComponent } from '../icons/icons';
import { cx } from '../util/cx';
import './controls.css';

type DivAttributes = Omit<JSX.HTMLAttributes<HTMLDivElement>, 'children'>;

export interface ButtonViewProps extends DivAttributes {
  /** Text label. Without a label the button is a round icon button. */
  label?: string;
  icon?: IconComponent;
  /**
   * `primary`: glass at rest, solid white with dark text when focused (tvOS).
   * `secondary`: glass at rest, brighter glass when focused.
   */
  variant?: 'primary' | 'secondary';
  focused?: boolean;
  disabled?: boolean;
  /** Accessible name for icon-only buttons. */
  ariaLabel?: string;
  ref?: (el: HTMLDivElement) => void;
}

/**
 * Presentational button. Focus fades in a fill layer that carries its own
 * inverse-coloured copy of the content, so the colour change is a pure
 * opacity crossfade instead of a background/colour transition.
 */
export function ButtonView(props: ButtonViewProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    'label',
    'icon',
    'variant',
    'focused',
    'disabled',
    'ariaLabel',
    'class',
    'ref',
  ]);
  const variant = (): 'primary' | 'secondary' => local.variant ?? 'primary';
  const content = (): JSX.Element => (
    <>
      <Show when={local.icon}>
        {(Icon) => {
          const I = Icon();
          return <I size={local.label ? 30 : 34} class="cf-control__icon" />;
        }}
      </Show>
      <Show when={local.label}>
        <span class="cf-control__label">{local.label}</span>
      </Show>
    </>
  );
  return (
    <div
      {...rest}
      ref={local.ref}
      role="button"
      aria-label={local.ariaLabel}
      aria-disabled={local.disabled ? 'true' : undefined}
      class={cx(
        'cf-control',
        'cf-button',
        `cf-button--${variant()}`,
        !local.label && 'cf-button--icon',
        local.focused && 'is-focused',
        local.disabled && 'is-disabled',
        local.class,
      )}
    >
      <div class="cf-control__shadow" />
      <div class="cf-control__content">{content()}</div>
      <div class="cf-control__fill" aria-hidden="true">
        <Show when={variant() === 'primary'}>
          <div class="cf-control__content cf-control__content--inverse">{content()}</div>
        </Show>
      </div>
    </div>
  );
}

export interface PillViewProps extends DivAttributes {
  /** Text; for `iconOnly` pills the accessible name. */
  label: string;
  icon?: IconComponent;
  /** Round image instead of the icon (profile avatar). */
  image?: string;
  /**
   * Custom artwork instead of icon or image (e.g. a profile avatar with
   * initials). Called once per content layer (normal and inverse copy).
   */
  art?: () => JSX.Element;
  /** Round pill showing only the icon/image (search, profile). */
  iconOnly?: boolean;
  /** Current section / active filter. */
  selected?: boolean;
  focused?: boolean;
  ref?: (el: HTMLDivElement) => void;
}

/**
 * Pill for the top bar and filter chips. Rest: quiet text. Selected: soft
 * glass. Focused: white fill with dark text.
 */
export function PillView(props: PillViewProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    'label',
    'icon',
    'image',
    'art',
    'iconOnly',
    'selected',
    'focused',
    'class',
    'ref',
  ]);
  const content = (): JSX.Element => (
    <>
      <Show when={!local.art} fallback={<span class="cf-pill__art">{local.art?.()}</span>}>
        <Show
          when={local.image}
          fallback={
            <Show when={local.icon}>
              {(Icon) => {
                const I = Icon();
                return <I size={local.iconOnly ? 30 : 28} class="cf-control__icon" />;
              }}
            </Show>
          }
        >
          {(src) => <img class="cf-pill__image" src={src()} alt="" draggable={false} />}
        </Show>
      </Show>
      <Show when={!local.iconOnly}>
        <span class="cf-control__label">{local.label}</span>
      </Show>
    </>
  );
  return (
    <div
      {...rest}
      ref={local.ref}
      role="tab"
      aria-selected={local.selected ? 'true' : 'false'}
      aria-label={local.iconOnly ? local.label : undefined}
      class={cx(
        'cf-control',
        'cf-pill',
        local.iconOnly && 'cf-pill--icon',
        local.selected && 'is-selected',
        local.focused && 'is-focused',
        local.class,
      )}
    >
      <div class="cf-pill__selection" />
      <div class="cf-control__content">{content()}</div>
      <div class="cf-control__fill" aria-hidden="true">
        <div class="cf-control__content cf-control__content--inverse">{content()}</div>
      </div>
    </div>
  );
}
