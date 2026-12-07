import { createEffect, createSignal, Index, onCleanup, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { buildStats, type StatsInput, type StatsSection } from '../../player/stats';

export interface StatsOverlayProps {
  visible: boolean;
  /** Collects the current values (called once per second while visible). */
  read: () => StatsInput;
}

/** Refresh interval of the overlay (only runs while it is shown). */
export const STATS_REFRESH_MS = 1000;

/**
 * Stats for nerds: two columns of sections, top left, on a dark plate (no
 * blur over the video). Polls its inputs once per second only while shown.
 */
export function StatsOverlay(props: StatsOverlayProps): JSX.Element {
  const i18n = useI18n();
  const [sections, setSections] = createSignal<StatsSection[]>([]);
  createEffect(() => {
    if (!props.visible) return;
    const refresh = (): void => {
      setSections(buildStats(props.read(), i18n));
    };
    refresh();
    const id = window.setInterval(refresh, STATS_REFRESH_MS);
    onCleanup(() => {
      window.clearInterval(id);
    });
  });
  return (
    <Show when={props.visible}>
      <div class="stats" data-testid="player-stats">
        <div class="stats__title">{i18n.t('player.stats.title')}</div>
        <div class="stats__columns">
          {/* Index: rows keep their DOM nodes, only changed texts are written. */}
          <Index each={sections()}>
            {(section) => (
              <div class="stats__section">
                <div class="stats__heading">{section().title}</div>
                <Index each={section().rows}>
                  {(row) => (
                    <div class="stats__row" classList={{ 'is-warn': row().warn === true }}>
                      <span class="stats__label">{row().label}</span>
                      <span class="stats__value">{row().value}</span>
                    </div>
                  )}
                </Index>
              </div>
            )}
          </Index>
        </div>
        <div class="stats__hint">{i18n.t('player.statsHint')}</div>
      </div>
    </Show>
  );
}
