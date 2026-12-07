import type { JSX } from 'solid-js';
import { cx } from '../util/cx';
import './icons.css';

/**
 * The Cleanfin mark (the fin), flat and in `currentColor`: the in-app form of
 * `assets/brand/mark-mono-white.svg`. The relief version (gradient, filter)
 * stays out of the app: costly on the TV and muddy at UI sizes (BRAND.md).
 *
 * Construction on the 512 grid: base (120, 400) → (392, 400), leading edge an
 * arc of r 304 up to the tip (352, 112), trailing edge an inward arc of r 344.
 * The viewBox is the tight 272 × 288 bounding box; keep a quarter of the
 * height clear around it (BRAND.md, "Schutzzone"). Never tint, rotate,
 * mirror or distort it.
 */
export const LOGO_MARK_PATH = 'M120 400A304 304 0 0 1 352 112A344 344 0 0 0 392 400Z';

export interface LogoMarkProps {
  /** Height in px (width follows, 272:288); default 48. Minimum 16 (BRAND.md). */
  size?: number;
  /** Accessible name; default "Cleanfin". Pass `null` for a decorative mark (`aria-hidden`). */
  title?: string | null;
  class?: string;
  style?: JSX.CSSProperties;
}

export function LogoMark(props: LogoMarkProps): JSX.Element {
  const height = (): number => props.size ?? 48;
  const label = (): string | undefined =>
    props.title === null ? undefined : (props.title ?? 'Cleanfin');
  return (
    <svg
      class={cx('cf-logo-mark', props.class)}
      style={props.style}
      width={Math.round(((height() * 272) / 288) * 100) / 100}
      height={height()}
      viewBox="120 112 272 288"
      role={label() ? 'img' : undefined}
      aria-label={label()}
      aria-hidden={label() ? undefined : 'true'}
    >
      <path d={LOGO_MARK_PATH} fill="currentColor" />
    </svg>
  );
}
