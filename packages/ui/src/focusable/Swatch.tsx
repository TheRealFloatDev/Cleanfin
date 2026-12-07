import { createFocusable, type FocusReason } from '@cleanfin/focus';
import { Show, type JSX } from 'solid-js';
import { IconCheck } from '../icons/icons';
import { cx } from '../util/cx';
import './swatch.css';

export interface SwatchProps {
  /** Accessible name (the swatch itself shows no text). */
  label: string;
  /** CSS background of the circle (colour or gradient). */
  background?: string;
  /** Round image filling the circle (drawn over `background`). */
  image?: string;
  /** Drawn as an outlined placeholder circle (e.g. "default"). */
  outlined?: boolean;
  /** The current choice: a check mark on the circle. */
  selected?: boolean;
  /** Diameter in px (default 64). */
  size?: number;
  id?: string;
  testId?: string;
  class?: string;
  onSelect?: () => void;
  onFocus?: (reason: FocusReason) => void;
  /** Content inside the circle (e.g. a glyph); the check mark replaces it when selected. */
  children?: JSX.Element;
}

/**
 * Small round focusable colour choice. Focus lifts it (focus scale, spring)
 * and fades in a white rim; the selected swatch carries a check mark.
 * Opacity and transform only.
 */
export function Swatch(props: SwatchProps): JSX.Element {
  const focusable = createFocusable({
    get id() {
      return props.id;
    },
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
  const px = (): string => `${String(props.size ?? 64)}px`;
  return (
    <div
      ref={focusable.ref}
      role="radio"
      aria-checked={props.selected ? 'true' : 'false'}
      aria-label={props.label}
      class={cx(
        'cf-swatch',
        props.selected && 'is-selected',
        props.outlined && 'is-outlined',
        props.class,
      )}
      style={{ width: px(), height: px() }}
      data-testid={props.testId}
    >
      <div class="cf-swatch__circle" style={{ background: props.background }}>
        <Show when={props.image}>
          {(src) => <img class="cf-swatch__image" src={src()} alt="" draggable={false} />}
        </Show>
        <Show when={props.children}>
          <div class="cf-swatch__content">{props.children}</div>
        </Show>
      </div>
      <div class="cf-swatch__check" aria-hidden="true">
        <IconCheck size={Math.round((props.size ?? 64) * 0.5)} />
      </div>
      <div class="cf-swatch__ring" aria-hidden="true" />
    </div>
  );
}
