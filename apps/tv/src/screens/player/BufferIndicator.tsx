import type { RebufferState } from '@cleanfin/core';
import { createEffect, createMemo, createSignal, on, onCleanup, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';

/** Ring geometry in the 48 × 48 viewBox (drawn at `RING_PX`). */
const RING_RADIUS = 20;
const RING_STROKE = 4.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
/** Length of the spinning arc (indeterminate). */
const SPIN_ARC = 34;
/**
 * After a hold ends, its view stays this long (or until the next hold): the
 * status is still `buffering` until the first frame plays, and the ring must
 * not flip to a spinner for that moment or during the fade-out.
 */
export const HOLD_LINGER_MS = 900;

interface HoldView {
  /** Highest seconds ahead seen in this hold. */
  readonly ahead: number;
  readonly target: number;
  /** Highest fraction seen in this hold, 0..1. */
  readonly fraction: number;
}

export interface BufferIndicatorProps {
  /** Shown (fades in / out; stays mounted for the exit). */
  visible: boolean;
  /** A buffer hold with a known target: determinate ring + numbers. */
  hold: RebufferState | undefined;
  /** Text next to the spinning ring (reconnecting, adjusting); none = ring only. */
  text: string | undefined;
}

/** Fraction of a hold, clamped to 0..1 (0 for a target that is not positive). */
export function holdFraction(hold: Pick<RebufferState, 'targetSeconds' | 'aheadSeconds'>): number {
  const { targetSeconds: target, aheadSeconds: ahead } = hold;
  if (!(target > 0) || !Number.isFinite(ahead)) return 0;
  return Math.min(1, Math.max(0, ahead / target));
}

/**
 * The player's one busy indicator, centred over the video: a compact dark
 * backing (plain alpha, no blur) with a white ring. Loading, seeking and
 * reconnecting spin (with their text, if any); a buffer hold fills the ring
 * with its progress next to "Buffering" over "5 / 10 s". Within a hold the
 * progress never goes backwards (the buffer level may dip for a moment).
 */
export function BufferIndicator(props: BufferIndicatorProps): JSX.Element {
  const i18n = useI18n();

  // Highest progress of the current hold; reset when the hold ends.
  const current = createMemo<HoldView | undefined>((previous) => {
    const hold = props.hold;
    if (!hold) return undefined;
    const target = hold.targetSeconds > 0 ? hold.targetSeconds : 0;
    let ahead = Number.isFinite(hold.aheadSeconds) ? Math.max(0, hold.aheadSeconds) : 0;
    let fraction = holdFraction(hold);
    if (previous) {
      ahead = Math.max(ahead, previous.ahead);
      fraction = Math.max(fraction, previous.fraction);
    }
    return { ahead, target, fraction };
  });

  // The last view of a hold that just ended (see `HOLD_LINGER_MS`).
  const [lingering, setLingering] = createSignal<HoldView>();
  createEffect(
    on(current, (now, before) => {
      if (now || !before) {
        setLingering(undefined);
        return;
      }
      setLingering(before);
      const id = window.setTimeout(() => {
        setLingering(undefined);
      }, HOLD_LINGER_MS);
      onCleanup(() => {
        window.clearTimeout(id);
      });
    }),
  );
  const shown = (): HoldView | undefined => current() ?? lingering();

  const seconds = (): { ahead: number; target: number } | undefined => {
    const s = shown();
    if (!s) return undefined;
    const target = Math.round(s.target);
    return { ahead: Math.min(Math.floor(s.ahead), target), target };
  };

  return (
    <div
      class="player__busy"
      classList={{ 'is-visible': props.visible }}
      data-testid="player-busy"
      data-mode={shown() ? 'progress' : 'spinner'}
    >
      <Show
        when={seconds()}
        fallback={
          <div
            class="busy"
            classList={{ 'has-text': props.text !== undefined }}
            role="status"
            aria-label={props.text ?? i18n.t('player.loading')}
          >
            <svg
              class="busy__ring busy__ring--spin"
              width="72"
              height="72"
              viewBox="0 0 48 48"
              aria-hidden="true"
            >
              <circle
                class="busy__track"
                cx="24"
                cy="24"
                r={RING_RADIUS}
                stroke-width={RING_STROKE}
              />
              <circle
                class="busy__arc"
                cx="24"
                cy="24"
                r={RING_RADIUS}
                stroke-width={RING_STROKE}
                stroke-dasharray={`${String(SPIN_ARC)} ${String(RING_CIRCUMFERENCE)}`}
              />
            </svg>
            <Show when={props.text}>
              {(text) => (
                <div class="busy__text" data-testid="player-adjusting">
                  {text()}
                </div>
              )}
            </Show>
          </div>
        }
      >
        {(value) => (
          <div
            class="busy has-text"
            role="progressbar"
            aria-label={i18n.t('player.buffering')}
            aria-valuemin={0}
            aria-valuemax={value().target}
            aria-valuenow={value().ahead}
            aria-valuetext={i18n.t('player.bufferingValueText', {
              ahead: value().ahead,
              target: value().target,
            })}
            data-testid="player-buffer-hold"
            data-progress={(shown()?.fraction ?? 0).toFixed(3)}
          >
            <svg
              class="busy__ring busy__ring--progress"
              width="72"
              height="72"
              viewBox="0 0 48 48"
              aria-hidden="true"
            >
              <circle
                class="busy__track"
                cx="24"
                cy="24"
                r={RING_RADIUS}
                stroke-width={RING_STROKE}
              />
              <circle
                class="busy__arc busy__arc--progress"
                classList={{ 'is-empty': (shown()?.fraction ?? 0) <= 0 }}
                cx="24"
                cy="24"
                r={RING_RADIUS}
                stroke-width={RING_STROKE}
                stroke-dasharray={String(RING_CIRCUMFERENCE)}
                stroke-dashoffset={String(RING_CIRCUMFERENCE * (1 - (shown()?.fraction ?? 0)))}
              />
            </svg>
            <div class="busy__text">
              <div class="busy__label">{i18n.t('player.buffering')}</div>
              <div class="busy__value" data-testid="player-buffer-value">
                {i18n.t('player.bufferingValue', {
                  ahead: value().ahead,
                  target: value().target,
                })}
              </div>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}
