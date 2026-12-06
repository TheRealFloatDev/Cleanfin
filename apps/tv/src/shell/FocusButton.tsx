import { createFocusable } from '@cleanfin/focus';
import { ButtonView, type IconComponent } from '@cleanfin/ui';
import type { JSX } from 'solid-js';

export interface FocusButtonProps {
  label?: string;
  icon?: IconComponent;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  /** Global focus id (`manager.focus(id)`, neighbours). */
  id?: string;
  /** `data-testid` for tests and the browser check. */
  testId?: string;
  ariaLabel?: string;
  onSelect?: () => void;
  ref?: (el: HTMLDivElement) => void;
}

/**
 * Minimal focusable button for the shell (error screen, placeholders, exit
 * prompt): `ButtonView` from `@cleanfin/ui` driven by `createFocusable`.
 * Screens should switch to the ui package's `Button` once it exists.
 */
export function FocusButton(props: FocusButtonProps): JSX.Element {
  const focusable = createFocusable({
    // eslint-disable-next-line solid/reactivity -- ids are static
    id: props.id,
    disabled: () => props.disabled === true,
    onSelect: () => {
      props.onSelect?.();
    },
  });
  return (
    <ButtonView
      ref={(el) => {
        focusable.ref(el);
        props.ref?.(el);
      }}
      label={props.label}
      icon={props.icon}
      variant={props.variant}
      disabled={props.disabled}
      ariaLabel={props.ariaLabel}
      focused={focusable.focused()}
      data-testid={props.testId}
    />
  );
}
