import type { SkipOffer } from '@cleanfin/core';
import { createFocusable, type Direction } from '@cleanfin/focus';
import { ButtonView, IconSkipForward, Presence } from '@cleanfin/ui';
import { createMemo, onMount, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { skipLabelKey } from '../../player/format';

export interface SkipButtonProps {
  offer: SkipOffer | undefined;
  /** Move up while the OSD is visible (it never covers the bar). */
  raised: boolean;
  /** Take focus when it appears (not while the panel or a dialog is open). */
  autoFocus: () => boolean;
  onSkip: () => void;
  onDirection: (dir: Direction) => boolean;
}

/**
 * "Skip Intro" / "Skip Recap" / "Skip Credits": bottom right, fades in,
 * focused on arrival so OK skips; Left/Right still scrub.
 */
export function SkipButton(props: SkipButtonProps): JSX.Element {
  const i18n = useI18n();
  // Keep the last label during the exit animation.
  const type = createMemo<SkipOffer['segment']['type'] | undefined>(
    (previous) => props.offer?.segment.type ?? previous,
  );
  return (
    <div class="skip" classList={{ 'is-raised': props.raised }}>
      <Presence when={props.offer !== undefined} token="fade">
        <Button
          label={i18n.t(skipLabelKey(type() ?? 'Intro'))}
          autoFocus={props.autoFocus}
          onSelect={() => {
            props.onSkip();
          }}
          onDirection={(dir) => props.onDirection(dir)}
        />
      </Presence>
    </div>
  );
}

function Button(props: {
  label: string;
  autoFocus: () => boolean;
  onSelect: () => void;
  onDirection: (dir: Direction) => boolean;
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
      class="skip__button"
      label={props.label}
      icon={IconSkipForward}
      focused={focusable.focused()}
      data-testid="player-skip"
    />
  );
}
