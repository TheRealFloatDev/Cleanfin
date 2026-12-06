import {
  trickplayFrame,
  trickplayPreloadUrls,
  type TrickplayFrame,
  type TrickplayInfo,
} from '@cleanfin/core';
import { imagePreloader } from '@cleanfin/ui';
import { createEffect, createSignal, on, Show, type JSX } from 'solid-js';

/** Display width of the thumbnail on the stage (px). */
export const TRICKPLAY_WIDTH = 384;

export interface TrickplayPreviewProps {
  info: TrickplayInfo | undefined;
  /** Preview position (item seconds), `undefined` = hidden. */
  seconds: number | undefined;
  /** Position label under the thumbnail. */
  label: string;
  /** Centre of the preview in px from the left end of the bar. */
  x: number;
  /** Width of the bar (for clamping). */
  barWidth: number;
}

/**
 * Thumbnail above the scrub bar: one tile of a trickplay sprite shown as a
 * CSS background (position/size only, no image decode per step). Sprites
 * around the position are preloaded; a sprite that is not decoded yet keeps
 * the previous thumbnail until it is (no blank flash).
 */
export function TrickplayPreview(props: TrickplayPreviewProps): JSX.Element {
  const [shown, setShown] = createSignal<TrickplayFrame | undefined>(undefined);
  let request = 0;

  createEffect(
    on(
      () => [props.info, props.seconds] as const,
      ([info, seconds]) => {
        if (!info || seconds === undefined) return;
        const frame = trickplayFrame(info, seconds);
        for (const url of trickplayPreloadUrls(info, seconds, 1)) imagePreloader.preload(url);
        const current = shown();
        if (imagePreloader.isDecoded(frame.url) || current?.url === frame.url) {
          request++;
          setShown(frame);
          return;
        }
        const id = ++request;
        imagePreloader.load(frame.url, { priority: 'high' }).then(
          () => {
            if (id === request) setShown(frame);
          },
          () => undefined,
        );
      },
    ),
  );

  const scale = (): number => (props.info ? TRICKPLAY_WIDTH / props.info.width : 1);
  const height = (): number => (props.info ? Math.round(props.info.height * scale()) : 0);
  const boxWidth = (): number => (props.info ? TRICKPLAY_WIDTH : 160);
  const left = (): number => {
    const half = boxWidth() / 2;
    return Math.min(Math.max(props.x - half, 0), props.barWidth - boxWidth());
  };

  return (
    <div
      class="trick"
      classList={{ 'is-visible': props.seconds !== undefined }}
      style={{
        transform: `translate3d(${String(left())}px, 0, 0)`,
        width: `${String(boxWidth())}px`,
      }}
      data-testid="player-trickplay"
      aria-hidden="true"
    >
      <Show when={props.info}>
        <div class="trick__frame" style={{ height: `${String(height())}px` }}>
          <Show when={shown()}>
            {(frame) => (
              <div
                class="trick__image"
                style={{
                  'background-image': `url("${frame().url}")`,
                  // `spriteHeight` is the full grid (Jellyfin pads the last sprite).
                  'background-size': `${String(frame().spriteWidth * scale())}px ${String(
                    frame().spriteHeight * scale(),
                  )}px`,
                  'background-position': `${String(-frame().x * scale())}px ${String(
                    -frame().y * scale(),
                  )}px`,
                }}
              />
            )}
          </Show>
        </div>
      </Show>
      <div class="trick__time">{props.label}</div>
    </div>
  );
}
