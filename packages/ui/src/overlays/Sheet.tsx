import { FocusGroup, FocusScope } from '@cleanfin/focus';
import { For, Show, type JSX } from 'solid-js';
import { Portal } from 'solid-js/web';
import { Button } from '../focusable/controls';
import type { IconComponent } from '../icons/icons';
import { Stack } from '../layout/layout';
import { animate, type MotionKeyframe } from '../motion/animate';
import { Presence } from '../motion/Presence';
import { cx } from '../util/cx';
import './sheet.css';

export interface SheetProps {
  /** Open/close. Closing returns focus at once; the panel animates out afterwards. */
  open: boolean;
  /** Back, or a click on the dimmed background. */
  onClose: () => void;
  title?: string;
  /** Small supporting line under the title. */
  subtitle?: string;
  /**
   * `center`: dialog/context menu; `right`: side panel (settings, track
   * selection); `bottom`: a panel rising from the bottom edge, full width
   * minus the safe margins (player panel).
   */
  placement?: SheetPlacement;
  /** Panel width in px (default 640 centre, 720 right, full width bottom). */
  width?: number;
  /**
   * Render into this element (e.g. the stage) via a portal. Without it the
   * sheet renders in place and covers its nearest positioned ancestor – put it
   * at stage level, outside translated tracks.
   */
  mount?: Node;
  /** Called after the exit animation (the sheet is unmounted). */
  onClosed?: () => void;
  id?: string;
  class?: string;
  children?: JSX.Element;
}

export type SheetPlacement = 'center' | 'right' | 'bottom';

const PANEL_IN: Record<SheetPlacement, MotionKeyframe[]> = {
  center: [
    { opacity: 0, transform: 'translate3d(0, 24px, 0) scale(0.96)' },
    { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
  ],
  right: [
    { opacity: 0, transform: 'translate3d(64px, 0, 0)' },
    { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  ],
  bottom: [
    { opacity: 0, transform: 'translate3d(0, 64px, 0)' },
    { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  ],
};

const DEFAULT_WIDTH: Record<SheetPlacement, number | undefined> = {
  center: 640,
  right: 720,
  bottom: undefined,
};

function widthOf(px: number | undefined): string | undefined {
  return px === undefined ? undefined : `${String(px)}px`;
}

function reverse(frames: MotionKeyframe[]): MotionKeyframe[] {
  return [...frames].reverse();
}

/**
 * Modal surface: dark scrim (no blur – cheap on the TV) and a glass panel.
 * Focus is trapped inside (`FocusScope trap`), Back closes, and focus returns
 * exactly to where it was when the sheet opened. Enter/exit via `Presence`.
 */
export function Sheet(props: SheetProps): JSX.Element {
  const placement = (): SheetPlacement => props.placement ?? 'center';
  const parts = (el: HTMLElement): [HTMLElement | null, HTMLElement | null] => [
    el.querySelector<HTMLElement>('.cf-sheet__scrim'),
    el.querySelector<HTMLElement>('.cf-sheet__panel'),
  ];
  const enter = (el: HTMLElement): Promise<unknown> => {
    const [scrim, panel] = parts(el);
    return Promise.all([
      scrim && animate(scrim, [{ opacity: 0 }, { opacity: 1 }], 'fade'),
      panel && animate(panel, PANEL_IN[placement()], 'screen'),
    ]);
  };
  const exit = (el: HTMLElement): Promise<unknown> => {
    const [scrim, panel] = parts(el);
    return Promise.all([
      scrim && animate(scrim, [{ opacity: 1 }, { opacity: 0 }], 'fade'),
      panel && animate(panel, reverse(PANEL_IN[placement()]), 'fade', { easing: 'exit' }),
    ]);
  };

  const content = (): JSX.Element => (
    <Presence when={props.open} onEnter={enter} onExit={exit} onExited={() => props.onClosed?.()}>
      <div class={cx('cf-sheet', `cf-sheet--${placement()}`, props.class)}>
        <div
          class="cf-sheet__scrim"
          onClick={() => {
            props.onClose();
          }}
        />
        <FocusScope
          id={props.id}
          active={props.open}
          class="cf-sheet__panel"
          role="dialog"
          aria-modal="true"
          aria-label={props.title}
          style={{
            width: widthOf(props.width ?? DEFAULT_WIDTH[placement()]),
          }}
          onBack={() => {
            props.onClose();
            return true;
          }}
        >
          <Show when={props.title}>
            <div class="cf-sheet__header">
              <div class="cf-sheet__title">{props.title}</div>
              <Show when={props.subtitle}>
                <div class="cf-sheet__subtitle">{props.subtitle}</div>
              </Show>
            </div>
          </Show>
          {props.children}
        </FocusScope>
      </div>
    </Presence>
  );

  return (
    <Show when={props.mount} fallback={content()}>
      {(mount) => <Portal mount={mount()}>{content()}</Portal>}
    </Show>
  );
}

export interface DialogAction {
  label: string;
  onSelect: () => void;
  icon?: IconComponent;
  /** Focused first. */
  preferred?: boolean;
}

export interface DialogProps {
  open: boolean;
  title: string;
  message?: string;
  /** Buttons, stacked vertically (tvOS alert style). */
  actions: readonly DialogAction[];
  /** Back / background click. */
  onClose: () => void;
  mount?: Node;
  id?: string;
}

/** Confirmation dialog, e.g. "Quit Cleanfin?" with stacked full-width buttons. */
export function Dialog(props: DialogProps): JSX.Element {
  const preferred = (): number =>
    Math.max(
      0,
      props.actions.findIndex((a) => a.preferred),
    );
  return (
    <Sheet
      open={props.open}
      onClose={props.onClose}
      mount={props.mount}
      id={props.id}
      class="cf-dialog"
      width={600}
    >
      <div class="cf-dialog__title">{props.title}</div>
      <Show when={props.message}>
        <p class="cf-dialog__message">{props.message}</p>
      </Show>
      <FocusGroup orientation="vertical" preferredChild={preferred()} class="cf-dialog__actions">
        <Stack gap={3}>
          <For each={props.actions}>
            {(action) => (
              <Button
                label={action.label}
                icon={action.icon}
                class="cf-dialog__button"
                onSelect={() => {
                  action.onSelect();
                }}
              />
            )}
          </For>
        </Stack>
      </FocusGroup>
    </Sheet>
  );
}
