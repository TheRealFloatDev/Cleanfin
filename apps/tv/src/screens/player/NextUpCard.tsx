import type { MediaItem, NextUpOffer } from '@cleanfin/core';
import { createFocusable, FocusGroup, type Direction } from '@cleanfin/focus';
import { Artwork, ButtonView, IconPlay, Presence } from '@cleanfin/ui';
import { createMemo, onMount, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { episodeLabel } from '../../player/format';

export interface NextUpCardProps {
  offer: NextUpOffer | undefined;
  /** Whether the card is shown (offer visible, no dialog). */
  visible: boolean;
  imageUrl: (episode: MediaItem) => string | undefined;
  /** Move up while the OSD is visible (it never covers the bar). */
  raised: boolean;
  autoFocus: () => boolean;
  onPlay: () => void;
  /** "Watch Credits": hide the card, keep playing, no autoplay at the end. */
  onCancel: () => void;
  /**
   * D-pad keys that leave the card (the player's own handling: seek, OSD,
   * panel). The buttons are stacked: only Down on "Play Now" and Up on
   * "Watch Credits" move inside the card.
   */
  onDirection: (dir: Direction) => boolean;
}

/**
 * "Next episode" card bottom right: still, title, a countdown bar (only
 * when autoplay counts down), "Play Now" (focused) and "Watch Credits"
 * (dismisses the card; playback continues). Keys at the card's edges fall
 * through to the player (Left/Right seek, Up shows the OSD, Down on "Watch
 * Credits" opens the panel).
 */
export function NextUpCard(props: NextUpCardProps): JSX.Element {
  const i18n = useI18n();
  const episode = createMemo<MediaItem | undefined>((previous) => props.offer?.episode ?? previous);
  // Countdown length = the first (largest) value seen for this episode.
  const total = createMemo<{ id: string | undefined; max: number }>(
    (previous) => {
      const id = props.offer?.episode.id;
      const value = props.offer?.countdownSeconds ?? 0;
      if (previous.id !== id) return { id, max: value };
      return value > previous.max ? { id, max: value } : previous;
    },
    { id: undefined, max: 0 },
  );
  const countdown = (): number | undefined => props.offer?.countdownSeconds;

  return (
    <div class="nextup-slot" classList={{ 'is-raised': props.raised }}>
      <Presence when={props.visible} token="screen">
        <div class="nextup" data-testid="player-nextup">
          <Show when={episode()}>
            {(ep) => (
              <>
                <div class="nextup__art">
                  <Artwork src={props.imageUrl(ep())} width={384} height={216} radius="m" />
                  <Show when={countdown() !== undefined}>
                    <div class="nextup__countdown" data-testid="player-nextup-countdown">
                      <div
                        class="nextup__countdown-fill"
                        style={{
                          transform: `scaleX(${String(
                            total().max > 0 ? Math.max(0, (countdown() ?? 0) / total().max) : 0,
                          )})`,
                        }}
                      />
                    </div>
                  </Show>
                </div>
                <div class="nextup__body">
                  <div class="nextup__eyebrow">
                    <Show when={countdown() !== undefined} fallback={i18n.t('player.nextEpisode')}>
                      {i18n.t('player.nextEpisodeIn', { count: Math.ceil(countdown() ?? 0) })}
                    </Show>
                  </div>
                  <div class="nextup__title cf-clamp-2">{episodeLabel(ep(), i18n)}</div>
                  <FocusGroup
                    orientation="vertical"
                    class="nextup__actions"
                    onBack={() => {
                      props.onCancel();
                      return true;
                    }}
                  >
                    <CardButton
                      label={i18n.t('player.playNow')}
                      primary
                      autoFocus={props.autoFocus}
                      onSelect={props.onPlay}
                      onDirection={(dir) => (dir === 'down' ? false : props.onDirection(dir))}
                      testId="player-nextup-play"
                    />
                    <CardButton
                      label={i18n.t('player.watchCredits')}
                      autoFocus={() => false}
                      onSelect={props.onCancel}
                      onDirection={(dir) => (dir === 'up' ? false : props.onDirection(dir))}
                      testId="player-nextup-credits"
                    />
                  </FocusGroup>
                </div>
              </>
            )}
          </Show>
        </div>
      </Presence>
    </div>
  );
}

function CardButton(props: {
  label: string;
  primary?: boolean;
  autoFocus: () => boolean;
  onSelect: () => void;
  /** `false`: let the focus layer move inside the card. */
  onDirection: (dir: Direction) => boolean;
  testId: string;
}): JSX.Element {
  const focusable = createFocusable({
    onSelect: () => {
      props.onSelect();
    },
    onDirection: (dir) => props.onDirection(dir),
  });
  onMount(() => {
    if (props.autoFocus()) focusable.focus();
  });
  return (
    <ButtonView
      ref={focusable.ref}
      class="nextup__button"
      label={props.label}
      icon={props.primary ? IconPlay : undefined}
      variant={props.primary ? 'primary' : 'secondary'}
      focused={focusable.focused()}
      data-testid={props.testId}
    />
  );
}
