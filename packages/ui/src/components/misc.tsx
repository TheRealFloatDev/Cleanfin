import { splitProps, type JSX, type ParentProps } from 'solid-js';
import { radius as radii, tile, type RadiusName } from '../tokens/tokens';
import { useUiLabels } from '../labels';
import { cx } from '../util/cx';
import './misc.css';

// ---- Badge -----------------------------------------------------------------

export interface BadgeProps extends ParentProps {
  /**
   * `outline`: hairline frame (technical: 4K, HDR, Dolby Vision, Atmos).
   * `filled`: soft glass fill (age rating: FSK 12).
   * `text`: no frame, just quiet caps (e.g. "CC").
   */
  variant?: 'outline' | 'filled' | 'text';
  class?: string;
  title?: string;
}

/** Quiet text badge for media facts. */
export function Badge(props: BadgeProps): JSX.Element {
  return (
    <span
      class={cx('cf-badge', `cf-badge--${props.variant ?? 'outline'}`, props.class)}
      title={props.title}
    >
      {props.children}
    </span>
  );
}

// ---- Skeleton --------------------------------------------------------------

export interface SkeletonProps {
  /** Tile preset or custom size. */
  shape?: 'poster' | 'landscape' | 'line';
  width?: number;
  height?: number;
  radius?: RadiusName | number;
  /** Stagger the pulse (ms) so a row of skeletons breathes in a wave. */
  delay?: number;
  class?: string;
  style?: JSX.CSSProperties;
}

function skeletonSize(opts: SkeletonProps): [number, number] {
  switch (opts.shape) {
    case 'landscape':
      return [opts.width ?? tile.landscapeWidth, opts.height ?? tile.landscapeHeight];
    case 'line':
      return [opts.width ?? 240, opts.height ?? 24];
    default:
      return [opts.width ?? tile.posterWidth, opts.height ?? tile.posterHeight];
  }
}

/** Placeholder block with a slow opacity pulse (static with reduced motion). */
export function Skeleton(props: SkeletonProps): JSX.Element {
  const size = (): [number, number] => skeletonSize(props);
  const r = (): number =>
    typeof props.radius === 'number'
      ? props.radius
      : radii[props.radius ?? (props.shape === 'line' ? 'xs' : 'm')];
  return (
    <div
      class={cx('cf-skeleton', props.class)}
      aria-hidden="true"
      style={{
        width: `${String(size()[0])}px`,
        height: `${String(size()[1])}px`,
        'border-radius': `${String(r())}px`,
        'animation-delay': props.delay ? `${String(props.delay)}ms` : undefined,
        ...props.style,
      }}
    />
  );
}

// ---- Spinner ---------------------------------------------------------------

export interface SpinnerProps {
  /** px, default 48. */
  size?: number;
  /** Accessible label (default: `UiLabelsProvider`, else "Loading"). */
  label?: string;
  class?: string;
}

/** Calm activity indicator: a short arc rotating on the compositor. */
export function Spinner(props: SpinnerProps): JSX.Element {
  const labels = useUiLabels();
  const size = (): number => props.size ?? 48;
  return (
    <div
      class={cx('cf-spinner', props.class)}
      role="status"
      aria-label={props.label ?? labels().loading}
      style={{ width: `${String(size())}px`, height: `${String(size())}px` }}
    >
      <svg class="cf-spinner__svg" width={size()} height={size()} viewBox="0 0 48 48">
        <circle cx="24" cy="24" r="20" fill="none" stroke-width="4" class="cf-spinner__track" />
        <circle
          cx="24"
          cy="24"
          r="20"
          fill="none"
          stroke-width="4"
          stroke-linecap="round"
          stroke-dasharray="34 126"
          class="cf-spinner__arc"
        />
      </svg>
    </div>
  );
}

// ---- GlassSurface ----------------------------------------------------------

export interface GlassSurfaceProps extends Omit<JSX.HTMLAttributes<HTMLDivElement>, 'style'> {
  /** `thin`: light veil; `regular`: panels; `thick`: dialogs over busy artwork. */
  tone?: 'thin' | 'regular' | 'thick';
  /**
   * Real `backdrop-filter` blur. Expensive on the LG α7: only for small,
   * static surfaces (top bar, player panel). Default off: gradient + alpha.
   */
  blur?: boolean;
  radius?: RadiusName | number;
  style?: JSX.CSSProperties;
  ref?: (el: HTMLDivElement) => void;
}

/** Translucent surface. */
export function GlassSurface(props: GlassSurfaceProps): JSX.Element {
  const [local, rest] = splitProps(props, ['tone', 'blur', 'radius', 'class', 'style', 'children']);
  const r = (): number =>
    typeof local.radius === 'number' ? local.radius : radii[local.radius ?? 'xl'];
  return (
    <div
      {...rest}
      class={cx(
        'cf-glass',
        `cf-glass--${local.tone ?? 'regular'}`,
        local.blur && 'cf-glass--blur',
        local.class,
      )}
      style={{ 'border-radius': `${String(r())}px`, ...local.style }}
    >
      {local.children}
    </div>
  );
}
