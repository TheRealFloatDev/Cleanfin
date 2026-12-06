import type { JSX } from 'solid-js';
import { cx } from '../util/cx';
import './progress.css';

export interface ProgressBarProps {
  /** 0…1; clamped. */
  value: number;
  /** Track height in px (default 6). */
  height?: number;
  /** Accessible label, e.g. "42 % watched". */
  label?: string;
  class?: string;
  style?: JSX.CSSProperties;
}

export function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Thin playback progress. The fill is scaled with `transform: scaleX`, so
 * value changes animate on the compositor without layout.
 */
export function ProgressBar(props: ProgressBarProps): JSX.Element {
  const height = (): number => props.height ?? 6;
  return (
    <div
      class={cx('cf-progress', props.class)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clampProgress(props.value) * 100)}
      aria-label={props.label}
      style={{
        height: `${String(height())}px`,
        'border-radius': `${String(height() / 2)}px`,
        ...props.style,
      }}
    >
      <div
        class="cf-progress__fill"
        style={{ transform: `scaleX(${String(clampProgress(props.value))})` }}
      />
    </div>
  );
}
