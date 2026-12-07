import { createFocusable, createFocusGroup, type FocusReason } from '@cleanfin/focus';
import { createSignal, Show, type JSX } from 'solid-js';
import { IconUnlocked } from '../onboarding/insecure';
import './profiles.css';

export interface ProfileTileProps {
  /** Round artwork: an `Avatar` or a glyph (e.g. "+"). */
  art: JSX.Element;
  /** Diameter of the artwork circle. */
  size: number;
  name: string;
  /** Small line under the name (server name). */
  detail?: string;
  /** Status note under the name instead of nothing (e.g. "Signed out"). */
  note?: string;
  /** Dim the artwork (signed-out profile). */
  dimmed?: boolean;
  /**
   * The server is reached over plain http: a small open lock before the
   * detail line, `insecureLabel` as its accessible name.
   */
  insecureLabel?: string;
  /** Draw the artwork as an outlined placeholder circle (add tile). */
  outlined?: boolean;
  id?: string;
  testId?: string;
  onSelect?: (art: HTMLElement) => void;
  onLongSelect?: () => void;
  onFocus?: (reason: FocusReason) => void;
}

/**
 * Round avatar with the name below ("Who's watching?", user choice). Focus
 * lifts the circle (focus scale, spring), fades in a white rim and a soft
 * shadow, and brightens the text – opacity and transform only; nothing moves
 * or changes size.
 */
export function ProfileTile(props: ProfileTileProps): JSX.Element {
  let art!: HTMLDivElement;
  const focusable = createFocusable({
    get id() {
      return props.id;
    },
    onFocus: (reason) => props.onFocus?.(reason),
    get onSelect() {
      const handler = props.onSelect;
      return handler
        ? () => {
            handler(art);
          }
        : undefined;
    },
    get onLongSelect() {
      const handler = props.onLongSelect;
      return handler
        ? () => {
            handler();
          }
        : undefined;
    },
  });
  const px = (): string => `${String(props.size)}px`;
  return (
    <div
      ref={focusable.ref}
      class="pf-tile"
      classList={{ 'is-dimmed': props.dimmed === true, 'is-outlined': props.outlined === true }}
      style={{ width: `${String(props.size + 80)}px` }}
      role="button"
      aria-label={[props.name, props.detail, props.insecureLabel].filter(Boolean).join(', ')}
      data-testid={props.testId}
    >
      <div class="pf-tile__frame" style={{ width: px(), height: px() }}>
        <div class="pf-tile__shadow" />
        <div ref={art} class="pf-tile__art">
          {props.art}
        </div>
        <div class="pf-tile__glow" />
      </div>
      <div class="pf-tile__meta">
        <div class="pf-tile__name cf-clamp-2">{props.name}</div>
        <Show when={props.note ?? props.detail}>
          {(line) => (
            <div class="pf-tile__detail" classList={{ 'is-note': !!props.note }}>
              <Show when={!props.note && props.insecureLabel}>
                <IconUnlocked size={22} class="pf-tile__insecure" title={props.insecureLabel} />
              </Show>
              <span class="pf-tile__detail-text cf-truncate">{line()}</span>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}

export interface TileRowProps {
  /** Number of tiles (for the scroll range). */
  count: number;
  /** Tile width incl. its side padding, and the gap between tiles. */
  tileWidth: number;
  gap: number;
  /** Width available for the row (default: stage minus the safe area). */
  viewportWidth?: number;
  /** Child entered first (index). */
  preferred?: number;
  /** Focus id of the row (`manager.focus(id)` enters it). */
  id?: string;
  class?: string;
  testId?: string;
  onBack?: () => boolean;
  children?: JSX.Element;
}

/**
 * Horizontal row of profile tiles, centred while it fits; wider rows slide
 * (`translate3d`) to keep the focused tile in view. Pointer focus never
 * scrolls; returning to the screen restores the position without animation.
 */
export function TileRow(props: TileRowProps): JSX.Element {
  const [offset, setOffset] = createSignal(0);
  const [animated, setAnimated] = createSignal(false);
  const viewport = (): number => props.viewportWidth ?? 1740;
  const total = (): number => props.count * (props.tileWidth + props.gap) - props.gap;
  const fits = (): boolean => total() <= viewport();

  const group = createFocusGroup({
    get id() {
      return props.id;
    },
    orientation: 'horizontal',
    preferredChild: () => props.preferred,
    get onBack() {
      return props.onBack;
    },
    onChildFocus: (index, _child, reason) => {
      if (fits() || reason === 'pointer') return;
      const pitch = props.tileWidth + props.gap;
      const centred = index * pitch - (viewport() - props.tileWidth) / 2;
      setAnimated(reason !== 'restore');
      setOffset(Math.max(0, Math.min(centred, total() - viewport())));
    },
  });

  return (
    <div
      ref={group.ref}
      class={`pf-row${props.class ? ` ${props.class}` : ''}`}
      classList={{ 'is-centred': fits() }}
      style={{ width: `${String(viewport())}px` }}
      data-testid={props.testId}
    >
      <div
        class="pf-row__track"
        classList={{ 'is-animated': animated() }}
        style={{
          transform: `translate3d(${String(-offset())}px, 0, 0)`,
          '--pf-gap': `${String(props.gap)}px`,
        }}
      >
        <group.Provider>{props.children}</group.Provider>
      </div>
    </div>
  );
}
