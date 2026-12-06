import { createSignal, onCleanup, Show, type Accessor, type JSX } from 'solid-js';
import type { IconComponent } from '../icons/icons';
import { Presence } from '../motion/Presence';
import { timing } from '../tokens/tokens';
import './feedback.css';

export interface ToastMessage {
  text: string;
  icon?: IconComponent;
}

export interface Toaster {
  /** Current message (null = hidden). */
  current: Accessor<ToastMessage | null>;
  /** Show a message; replaces the current one and restarts the timer. */
  show: (text: string, icon?: IconComponent) => void;
  hide: () => void;
}

/** Toast state with auto-dismiss (default `timing.toast`). Call inside a component/root. */
export function createToaster(duration: number = timing.toast): Toaster {
  const [current, setCurrent] = createSignal<ToastMessage | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hide = (): void => {
    clearTimeout(timer);
    setCurrent(null);
  };
  onCleanup(() => {
    clearTimeout(timer);
  });
  return {
    current,
    show(text, icon) {
      clearTimeout(timer);
      setCurrent({ text, icon });
      timer = setTimeout(hide, duration);
    },
    hide,
  };
}

export interface ToastProps {
  /** The message to show; `null` hides it. Typically `toaster.current()`. */
  message: ToastMessage | null;
  class?: string;
}

/**
 * Short, non-interactive hint at the bottom centre ("Added to My List").
 * Never takes focus. Rises in, fades out.
 */
export function Toast(props: ToastProps): JSX.Element {
  // Keep the last text visible during the exit animation.
  let last: ToastMessage | null = null;
  const shown = (): ToastMessage | null => {
    if (props.message) last = props.message;
    return last;
  };
  return (
    <div class="cf-toast-host" aria-live="polite">
      <Presence when={props.message !== null}>
        <div class="cf-toast" role="status">
          <Show when={shown()?.icon}>
            {(Icon) => {
              const I = Icon();
              return <I size={30} class="cf-toast__icon" />;
            }}
          </Show>
          <span class="cf-toast__text">{shown()?.text}</span>
        </div>
      </Presence>
    </div>
  );
}
