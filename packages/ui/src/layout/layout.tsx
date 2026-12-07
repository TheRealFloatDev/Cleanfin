import { Show, splitProps, type JSX, type ParentProps } from 'solid-js';
import type { SpaceStep } from '../tokens/tokens';
import { cx } from '../util/cx';
import './layout.css';

export type Align = 'start' | 'center' | 'end' | 'baseline' | 'stretch';
export type Justify = 'start' | 'center' | 'end' | 'between';

interface FlexProps extends ParentProps {
  /** Space step from the token scale (`space`), applied as margins between children. */
  gap?: SpaceStep;
  align?: Align;
  justify?: Justify;
  class?: string;
  style?: JSX.CSSProperties;
  ref?: (el: HTMLDivElement) => void;
}

function flexClasses(
  base: string,
  props: Pick<FlexProps, 'gap' | 'align' | 'justify' | 'class'>,
): string {
  return cx(
    base,
    props.gap !== undefined && props.gap !== 0 && `${base}--gap-${String(props.gap)}`,
    props.align && `cf-align-${props.align}`,
    props.justify && `cf-justify-${props.justify}`,
    props.class,
  );
}

/**
 * Vertical flex column with token spacing between children.
 * Replaces `display:flex; gap` (flex gap is missing in Chromium 79).
 */
export function Stack(props: FlexProps): JSX.Element {
  const [local, rest] = splitProps(props, ['gap', 'align', 'justify', 'class', 'children']);
  return (
    <div {...rest} class={flexClasses('cf-stack', local)}>
      {local.children}
    </div>
  );
}

export interface InlineProps extends FlexProps {
  /** Allow wrapping onto several lines (gap applies on both axes). */
  wrap?: boolean;
}

/** Horizontal flex row with token spacing between children. */
export function Inline(props: InlineProps): JSX.Element {
  const [local, rest] = splitProps(props, ['gap', 'align', 'justify', 'class', 'children', 'wrap']);
  const classes = (): string =>
    cx(flexClasses('cf-inline', local), local.wrap && 'cf-inline--wrap');
  return (
    <Show
      when={local.wrap}
      fallback={
        <div {...rest} class={classes()}>
          {local.children}
        </div>
      }
    >
      <div class="cf-inline-wrap-outer">
        <div {...rest} class={classes()}>
          {local.children}
        </div>
      </div>
    </Show>
  );
}

export interface AspectBoxProps extends ParentProps {
  /** width / height, e.g. `2 / 3` for posters or `16 / 9`. */
  ratio: number;
  /**
   * Fixed width in px. If given, the height is computed (no padding trick);
   * otherwise the box fills its container's width.
   */
  width?: number;
  class?: string;
  style?: JSX.CSSProperties;
  ref?: (el: HTMLDivElement) => void;
}

/** Height of a box with the given width and aspect ratio, rounded to whole px. */
export function aspectHeight(width: number, ratio: number): number {
  return Math.round(width / ratio);
}

/**
 * Aspect-ratio box without CSS `aspect-ratio` (missing in Chromium 79):
 * fixed px size if `width` is set, otherwise the `padding-top` trick.
 * Children are laid out in an absolutely positioned content box.
 */
export function AspectBox(props: AspectBoxProps): JSX.Element {
  const sizeStyle = (): JSX.CSSProperties =>
    props.width !== undefined
      ? {
          width: `${props.width}px`,
          height: `${aspectHeight(props.width, props.ratio)}px`,
        }
      : { 'padding-top': `${(100 / props.ratio).toFixed(4)}%` };
  return (
    <div
      ref={props.ref}
      class={cx(props.width !== undefined ? 'cf-aspect--fixed' : 'cf-aspect', props.class)}
      style={{ ...sizeStyle(), ...props.style }}
    >
      <div class="cf-aspect__content">{props.children}</div>
    </div>
  );
}
