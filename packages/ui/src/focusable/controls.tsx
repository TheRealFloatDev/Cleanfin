import { createFocusable, FocusGroup, type FocusReason, type NodeRef } from '@cleanfin/focus';
import type { JSX } from 'solid-js';
import { ButtonView, PillView } from '../components/controls';
import type { IconComponent } from '../icons/icons';
import { Inline } from '../layout/layout';
import type { SpaceStep } from '../tokens/tokens';

interface FocusableControlProps {
  id?: string;
  disabled?: boolean;
  onSelect?: () => void;
  onLongSelect?: () => void;
  onFocus?: (reason: FocusReason) => void;
  class?: string;
  style?: JSX.CSSProperties;
}

function useControlFocus(props: FocusableControlProps): (el: HTMLDivElement) => void {
  const focusable = createFocusable({
    get id() {
      return props.id;
    },
    disabled: () => props.disabled,
    onFocus: (reason) => props.onFocus?.(reason),
    get onSelect() {
      const handler = props.onSelect;
      return handler && !props.disabled
        ? () => {
            handler();
          }
        : undefined;
    },
    get onLongSelect() {
      const handler = props.onLongSelect;
      return handler && !props.disabled
        ? () => {
            handler();
          }
        : undefined;
    },
  });
  return focusable.ref;
}

export interface ButtonProps extends FocusableControlProps {
  label: string;
  icon?: IconComponent;
  /** `primary` turns solid white when focused, `secondary` brightens its glass. */
  variant?: 'primary' | 'secondary';
}

/** Focusable text button (optionally with a leading icon). */
export function Button(props: ButtonProps): JSX.Element {
  const ref = useControlFocus(props);
  return (
    <ButtonView
      ref={ref}
      label={props.label}
      icon={props.icon}
      variant={props.variant}
      disabled={props.disabled}
      class={props.class}
      style={props.style}
    />
  );
}

export interface IconButtonProps extends FocusableControlProps {
  icon: IconComponent;
  /** Accessible name (required: there is no visible text). */
  label: string;
  variant?: 'primary' | 'secondary';
}

/** Focusable round icon button. */
export function IconButton(props: IconButtonProps): JSX.Element {
  const ref = useControlFocus(props);
  return (
    <ButtonView
      ref={ref}
      icon={props.icon}
      ariaLabel={props.label}
      variant={props.variant ?? 'secondary'}
      disabled={props.disabled}
      class={props.class}
      style={props.style}
    />
  );
}

export interface PillProps extends FocusableControlProps {
  label: string;
  icon?: IconComponent;
  image?: string;
  /** Custom artwork instead of icon/image, see `PillViewProps.art`. */
  art?: () => JSX.Element;
  iconOnly?: boolean;
  /** Current section / active filter (not the focus). */
  selected?: boolean;
}

/** Focusable pill (top bar entries, filter chips). */
export function Pill(props: PillProps): JSX.Element {
  const ref = useControlFocus(props);
  return (
    <PillView
      ref={ref}
      label={props.label}
      icon={props.icon}
      image={props.image}
      art={props.art}
      iconOnly={props.iconOnly}
      selected={props.selected}
      class={props.class}
      style={props.style}
    />
  );
}

export interface ButtonRowProps {
  /** Spacing between the buttons (token step, default 4 = 16 px). */
  gap?: SpaceStep;
  /** Child to enter first (index or node/id); default: the first, then the remembered one. */
  preferred?: NodeRef | number | null;
  /** Restore the last focused button on re-entry (default true). */
  rememberLast?: boolean;
  align?: 'start' | 'center' | 'end';
  class?: string;
  style?: JSX.CSSProperties;
  children?: JSX.Element;
}

/** Horizontal focus group of buttons (hero actions, dialog actions). */
export function ButtonRow(props: ButtonRowProps): JSX.Element {
  return (
    <FocusGroup
      orientation="horizontal"
      class={props.class}
      style={props.style}
      preferredChild={props.preferred}
      rememberLast={props.rememberLast ?? true}
    >
      <Inline gap={props.gap ?? 4} align="center" justify={props.align}>
        {props.children}
      </Inline>
    </FocusGroup>
  );
}
