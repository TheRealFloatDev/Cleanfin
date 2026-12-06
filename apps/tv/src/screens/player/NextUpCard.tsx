import type { MediaItem, NextUpOffer } from '@cleanfin/core';
import { createFocusable, FocusGroup } from '@cleanfin/focus';
import { Artwork, ButtonView, IconPlay, Presence } from '@cleanfin/ui';
import { createMemo, onMount, Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { episodeLabel } from '../../player/format';

export interface NextUpCardProps {
  offer: NextUpOffer | undefined;
  /** Whether the card is shown (offer visible, no dialog). */
  visible: boolean;
  imageUrl: (episode: MediaItem) => string | undefined;
  autoFocus: () => boolean;
  onPlay: () => void;
  onCancel: () => void;
}

/**
 * "Next episode" card bottom right: still, title, a countdown bar (only
 * when autoplay counts down), "Play Now" (focused) and "Cancel".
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
                  orientation="horizontal"
                  class="nextup__actions"
                  onBack={() => {
                    props.onCancel();
                    return true;
                  }}
                  onDirection={(dir) => dir === 'up' || dir === 'down'}
                >
                  <CardButton
                    label={i18n.t('player.playNow')}
                    primary
                    autoFocus={props.autoFocus}
                    onSelect={props.onPlay}
                    testId="player-nextup-play"
                  />
                  <CardButton
                    label={i18n.t('player.cancel')}
                    autoFocus={() => false}
                    onSelect={props.onCancel}
                    testId="player-nextup-cancel"
                  />
                </FocusGroup>
              </div>
            </>
          )}
        </Show>
      </div>
    </Presence>
  );
}

function CardButton(props: {
  label: string;
  primary?: boolean;
  autoFocus: () => boolean;
  onSelect: () => void;
  testId: string;
}): JSX.Element {
  const focusable = createFocusable({
    onSelect: () => {
      props.onSelect();
    },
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
