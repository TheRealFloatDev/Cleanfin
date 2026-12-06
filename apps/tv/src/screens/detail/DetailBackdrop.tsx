import { createSignal, Show, type JSX } from 'solid-js';

export interface DetailBackdropProps {
  src: string | undefined;
  /** Darken (the user scrolled into the sections below the header). */
  dimmed: boolean;
  /** Shared-element target (the backdrop flies in from the tile). */
  ref: (el: HTMLElement) => void;
}

/**
 * Full-screen backdrop of the detail page. A plain image (no crossfade
 * layers): the home hero has usually decoded the same URL already, so it is
 * on screen in the first frame and the shared-element clone shows it during
 * the flight. If it is not cached it fades in once loaded. Gradients keep the
 * header legible; a dim layer (opacity only) darkens it while scrolled.
 */
export function DetailBackdrop(props: DetailBackdropProps): JSX.Element {
  return (
    <div
      ref={(el) => {
        props.ref(el);
      }}
      class="detail-backdrop"
      aria-hidden="true"
    >
      <Show when={props.src} keyed>
        {(src) => {
          const [loaded, setLoaded] = createSignal(false);
          return (
            <img
              ref={(img) => {
                // Already in the memory cache (home hero): show without a fade.
                queueMicrotask(() => {
                  if (img.complete && img.naturalWidth > 0) setLoaded(true);
                });
              }}
              class="detail-backdrop__image"
              classList={{ 'is-loaded': loaded() }}
              src={src}
              alt=""
              draggable={false}
              onLoad={() => setLoaded(true)}
            />
          );
        }}
      </Show>
      <div class="detail-backdrop__scrim" />
      <div class="detail-backdrop__dim" classList={{ 'is-on': props.dimmed }} />
    </div>
  );
}
