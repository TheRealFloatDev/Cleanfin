import { createEffect, onCleanup, onMount, type JSX } from 'solid-js';
import type { MotionToken } from '../tokens/tokens';
import { cx } from '../util/cx';
import { Crossfade, type CrossfadeOptions } from './crossfade';
import './crossfade.css';

export interface CrossfadeImageProps {
  /** Image to show; `null`/`undefined` fades to black. */
  src: string | null | undefined;
  /** `object-position` of the image layers (default `50% 50%`). */
  position?: string;
  token?: MotionToken;
  /** Inject a loader (tests, custom priority). */
  load?: CrossfadeOptions['load'];
  onShown?: (src: string | null) => void;
  class?: string;
  style?: JSX.CSSProperties;
}

/**
 * Full-bleed two-layer image crossfade (hero backdrops). Fills its positioned
 * parent. The next image is revealed only after decode(); stale requests are dropped.
 */
export function CrossfadeImage(props: CrossfadeImageProps): JSX.Element {
  let host!: HTMLDivElement;
  let crossfade: Crossfade | undefined;

  onMount(() => {
    crossfade = new Crossfade(host, {
      load: props.load,
      token: props.token,
      onShown: (src) => props.onShown?.(src),
    });
    createEffect(() => {
      void crossfade?.show(props.src ?? null);
    });
  });
  onCleanup(() => crossfade?.dispose());

  return (
    <div
      ref={host}
      class={cx('cf-crossfade', props.class)}
      style={{ '--cf-crossfade-position': props.position ?? '50% 50%', ...props.style }}
    />
  );
}
