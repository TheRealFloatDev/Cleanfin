import { createMemo, type JSX } from 'solid-js';
import { cx } from '../util/cx';
import { encodeQr, qrPath, QR_QUIET_ZONE } from './encode';
import './qr.css';

export interface QrCodeProps {
  /** Text to encode (UTF-8, byte mode, error correction M). */
  value: string;
  /**
   * Largest edge length in px. The rendered tile snaps down to a whole number
   * of pixels per module, so every module is equally sharp on the TV.
   */
  size?: number;
  /** Accessible name (the code is `role="img"`). */
  label?: string;
  class?: string;
  testId?: string;
}

const DEFAULT_SIZE = 300;

/** Modules per side including the quiet zone. */
function totalModules(value: string): number {
  return encodeQr(value).size + QR_QUIET_ZONE * 2;
}

/**
 * Edge length in px that {@link QrCode} renders `value` at: the largest whole
 * number of pixels per module that fits into `size`. Lets a placeholder take
 * exactly the tile's size before the real value is known (same length → same
 * version → same size).
 */
export function qrTileSize(value: string, size = DEFAULT_SIZE): number {
  const modules = totalModules(value);
  return Math.max(1, Math.floor(size / modules)) * modules;
}

/**
 * Standard dark-on-light QR code on a white rounded tile, with the 4-module
 * quiet zone inside the tile. Rendered as one SVG path (cheap, crisp at any
 * resolution); re-encodes only when `value` changes.
 */
export function QrCode(props: QrCodeProps): JSX.Element {
  const matrix = createMemo(() => encodeQr(props.value));
  const modules = (): number => matrix().size + QR_QUIET_ZONE * 2;
  const px = (): number =>
    Math.max(1, Math.floor((props.size ?? DEFAULT_SIZE) / modules())) * modules();
  return (
    <div
      class={cx('cf-qr', props.class)}
      style={{ width: `${px()}px`, height: `${px()}px` }}
      role="img"
      aria-label={props.label}
      data-testid={props.testId}
      data-value={props.value}
    >
      <svg
        class="cf-qr__svg"
        width={px()}
        height={px()}
        viewBox={`0 0 ${modules()} ${modules()}`}
        shape-rendering="crispEdges"
        aria-hidden="true"
      >
        <path d={qrPath(matrix())} />
      </svg>
    </div>
  );
}
