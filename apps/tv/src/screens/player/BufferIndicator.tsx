import type { RebufferState } from '@cleanfin/core';
import { createEffect, createMemo, createSignal, on, onCleanup, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';

/** Ring geometry in the 48 × 48 viewBox (drawn at 72 px). */
const RING_RADIUS = 20;
const RING_STROKE = 4.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
/** Soft dark outline under the bare spinner: 1.5 units wider on each side. */
const HALO_STROKE = RING_STROKE + 3;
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
 * The player's one busy indicator, centred over the video. Loading, seeking
 * and quality switches show a bare white ring (a soft dark halo drawn under
 * the stroke keeps it visible on white pictures); reconnecting and
 * "adjusting" put their text with the ring on a compact dark pill (plain
 * alpha, no blur). A buffer hold shows a determinate ring next to
 * "Buffering" over "5 / 10 s" on the same pill. Within a hold the progress
 * never goes backwards (the buffer level may dip for a moment).
 *
 * Spinner and hold pill are two stacked layers that cross-fade (opacity
 * only), so switching between them neither flashes nor jumps.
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
  const holdActive = (): boolean => shown() !== undefined;
  // What the hold layer draws: the last view stays while it fades out.
  const drawn = createMemo<HoldView | undefined>((previous) => shown() ?? previous);

  const seconds = (): { ahead: number; target: number } => {
    const s = drawn();
    const target = Math.round(s?.target ?? 0);
    return { ahead: Math.min(Math.floor(s?.ahead ?? 0), target), target };
  };
  const fraction = (): number => drawn()?.fraction ?? 0;

  return (
    <div
      class="player__busy"
      classList={{ 'is-visible': props.visible }}
      data-testid="player-busy"
      data-mode={holdActive() ? 'progress' : 'spinner'}
    >
      <div
        class="busy-layer"
        classList={{ 'is-active': !holdActive() }}
        aria-hidden={holdActive() ? 'true' : undefined}
      >
        <div
          class="busy"
          classList={{ 'has-text': props.text !== undefined, 'is-bare': props.text === undefined }}
          role={holdActive() ? undefined : 'status'}
          aria-label={holdActive() ? undefined : (props.text ?? i18n.t('player.loading'))}
          data-testid="player-spinner"
        >
          <svg
            class="busy__ring busy__ring--spin"
            width="72"
            height="72"
            viewBox="0 0 48 48"
            aria-hidden="true"
          >
            <circle class="busy__halo" cx="24" cy="24" r={RING_RADIUS} stroke-width={HALO_STROKE} />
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
      </div>
      <div
        class="busy-layer"
        classList={{ 'is-active': holdActive() }}
        aria-hidden={holdActive() ? undefined : 'true'}
      >
        <Show when={drawn() !== undefined}>
          <div
            class="busy has-text"
            role={holdActive() ? 'progressbar' : undefined}
            aria-label={i18n.t('player.buffering')}
            aria-valuemin={0}
            aria-valuemax={seconds().target}
            aria-valuenow={seconds().ahead}
            aria-valuetext={i18n.t('player.bufferingValueText', {
              ahead: seconds().ahead,
              target: seconds().target,
            })}
            data-testid="player-buffer-hold"
            data-progress={fraction().toFixed(3)}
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
                classList={{ 'is-empty': fraction() <= 0 }}
                cx="24"
                cy="24"
                r={RING_RADIUS}
                stroke-width={RING_STROKE}
                stroke-dasharray={String(RING_CIRCUMFERENCE)}
                stroke-dashoffset={String(RING_CIRCUMFERENCE * (1 - fraction()))}
              />
            </svg>
            <div class="busy__text">
              <div class="busy__label">{i18n.t('player.buffering')}</div>
              <div class="busy__value" data-testid="player-buffer-value">
                {i18n.t('player.bufferingValue', seconds())}
              </div>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
