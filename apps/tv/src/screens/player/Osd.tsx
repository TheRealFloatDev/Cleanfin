import type { Direction } from '@cleanfin/focus';
import { createEffect, createMemo, createSignal, onCleanup, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { itemTitles } from '../../player/format';
import type { PlayerState } from '../../player/state';
import { ScrubBar } from './ScrubBar';

export interface OsdProps {
  state: PlayerState;
  visible: boolean;
  /** Pointer hover position over the bar (seconds). */
  hoverSeconds: number | undefined;
  onHover: (seconds: number | undefined) => void;
  onPointerSeek: (seconds: number) => void;
  onBarSelect: () => void;
  onDirection: (dir: Direction) => boolean;
  pointerMode: () => boolean;
}

/**
 * Bottom OSD (tvOS style): title, scrub bar, elapsed time left, remaining
 * time and "Ends at" right, on a soft gradient instead of a box. While
 * hidden it does no work at all: position-dependent values are only read
 * while it is visible (or a scrub runs), and the wall clock only ticks then.
 */
export function Osd(props: OsdProps): JSX.Element {
  const i18n = useI18n();
  // eslint-disable-next-line solid/reactivity -- the state object never changes; its accessors are reactive
  const s = props.state;
  const live = (): boolean =>
    props.visible || s.scrub() !== undefined || props.hoverSeconds !== undefined;

  // Frozen while hidden: no DOM writes per position update.
  const position = createMemo<number>((previous) => (live() ? s.positionSeconds() : previous), 0);
  const buffered = createMemo<number>((previous) => (live() ? s.bufferedSeconds() : previous), 0);
  const scrubSeconds = (): number | undefined => s.scrub()?.positionSeconds;
  const shownSeconds = (): number => scrubSeconds() ?? position();
  const duration = (): number | undefined => {
    const d = s.durationSeconds();
    return d !== undefined && Number.isFinite(d) && d > 0 ? d : undefined;
  };
  const fraction = (seconds: number): number => {
    const d = duration();
    return d ? seconds / d : 0;
  };

  // Wall clock for "Ends at": only while visible.
  const [now, setNow] = createSignal(Date.now());
  createEffect(() => {
    if (!props.visible) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    onCleanup(() => {
      window.clearInterval(id);
    });
  });

  const titles = createMemo(() => {
    const item = s.item();
    return item ? itemTitles(item, i18n) : undefined;
  });

  const remaining = (): number | undefined => {
    const d = duration();
    return d === undefined ? undefined : Math.max(0, d - shownSeconds());
  };
  const endsAt = (): string | undefined => {
    const left = remaining();
    if (left === undefined) return undefined;
    return i18n.t('player.endsAt', {
      time: i18n.formatTime(now() + (left / (s.rate() || 1)) * 1000),
    });
  };
  const previewSeconds = (): number | undefined => scrubSeconds() ?? props.hoverSeconds;
  // Keeps the last label while the preview fades out (no jump to 0:00).
  const previewLabel = createMemo<string>((previous) => {
    const seconds = previewSeconds();
    return seconds === undefined ? previous : i18n.formatClock(seconds);
  }, '');

  return (
    <div
      class="osd"
      classList={{ 'is-visible': props.visible, 'is-previewing': previewSeconds() !== undefined }}
      data-testid="player-osd"
    >
      <div class="osd__scrim" />
      <div class="osd__content">
        <Show when={titles()}>
          {(t) => (
            <div class="osd__titles">
              <Show when={t().eyebrow}>
                <div class="osd__eyebrow cf-truncate">{t().eyebrow}</div>
              </Show>
              <div class="osd__title cf-truncate" data-testid="player-title">
                {t().title}
              </div>
            </div>
          )}
        </Show>
        <ScrubBar
          fraction={fraction(shownSeconds())}
          buffered={fraction(buffered())}
          origin={s.scrub() ? fraction(s.scrub()?.originSeconds ?? 0) : undefined}
          durationSeconds={duration()}
          chapters={s.item()?.chapters ?? []}
          segments={s.segments()}
          trickplay={s.trickplay()}
          previewSeconds={previewSeconds()}
          previewLabel={previewLabel()}
          onHover={(seconds) => {
            props.onHover(seconds);
          }}
          onPointerSelect={(seconds) => {
            props.onPointerSeek(seconds);
          }}
          onSelect={() => {
            props.onBarSelect();
          }}
          onDirection={(dir) => props.onDirection(dir)}
          pointerMode={() => props.pointerMode()}
        />
        <div class="osd__times">
          <span class="osd__time" data-testid="player-elapsed">
            {i18n.formatClock(shownSeconds())}
          </span>
          <Show when={remaining() !== undefined}>
            <span class="osd__time osd__time--right" data-testid="player-remaining">
              <span>
                {i18n.t('player.remaining', { time: i18n.formatClock(remaining() ?? 0) })}
              </span>
              <span class="osd__ends">{endsAt()}</span>
            </span>
          </Show>
        </div>
      </div>
    </div>
  );
}
