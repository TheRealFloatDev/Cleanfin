import type { Direction } from '@cleanfin/focus';
import { IconPause } from '@cleanfin/ui';
import { createMemo, Show, type JSX } from 'solid-js';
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
 * Bottom OSD (tvOS style), deliberately minimal: title (with a small pause
 * glyph while paused), scrub bar, elapsed time left, −remaining right, on a
 * soft gradient instead of a box ("Ends at" lives in the panel's Info tab).
 * While hidden it does no work at all: position-dependent values are only
 * read while it is visible (or a scrub runs); it runs no timers.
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

  const titles = createMemo(() => {
    const item = s.item();
    return item ? itemTitles(item, i18n) : undefined;
  });

  const remaining = (): number | undefined => {
    const d = duration();
    return d === undefined ? undefined : Math.max(0, d - shownSeconds());
  };
  const paused = (): boolean => !s.playWhenReady() && s.status() !== 'ended';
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
              <div class="osd__headline">
                <Show when={paused()}>
                  <span
                    class="osd__paused"
                    data-testid="player-paused"
                    role="img"
                    aria-label={i18n.t('player.paused')}
                  >
                    <IconPause size={36} />
                  </span>
                </Show>
                <div class="osd__title cf-truncate" data-testid="player-title">
                  {t().title}
                </div>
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
            <span class="osd__time" data-testid="player-remaining">
              {i18n.t('player.remaining', { time: i18n.formatClock(remaining() ?? 0) })}
            </span>
          </Show>
        </div>
      </div>
    </div>
  );
}
