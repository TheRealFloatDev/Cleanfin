import {
  batch,
  createContext,
  createEffect,
  createSignal,
  on,
  onCleanup,
  Show,
  untrack,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { radius as radii, type RadiusName } from '../tokens/tokens';
import { cx } from '../util/cx';
import { whenIdle } from '../util/schedule';
import { decodeBlurhashCached, placeholderSize } from './blurhash';
import { imagePreloader, isAbortError, type ImagePreloader } from './preloader';
import './artwork.css';

export interface ArtworkProps {
  /** Image URL. `null`/`undefined` keeps the placeholder. */
  src?: string | null;
  /** BlurHash for the placeholder; without it a neutral fill is shown. */
  blurhash?: string | null;
  /** Display size in stage px. */
  width: number;
  height: number;
  /** Corner radius: token name or px (default `m`). */
  radius?: RadiusName | number;
  fit?: 'cover' | 'contain';
  /** `object-position`, e.g. `50% 20%` for faces in backdrops. */
  position?: string;
  alt?: string;
  /** Loading priority in the shared preloader (default `high`). */
  priority?: 'high' | 'low';
  /** Inject another preloader (tests). */
  preloader?: ImagePreloader;
  onLoad?: () => void;
  onError?: () => void;
  class?: string;
  style?: JSX.CSSProperties;
  ref?: (el: HTMLDivElement) => void;
}

/**
 * Whether images may fade in right now. A collection that is scrolling fast
 * provides `false`: images that arrive meanwhile appear at once instead of
 * starting dozens of opacity animations (each one a compositing layer) that
 * would be off screen again before they end.
 */
const ArtworkFadeContext = createContext<Accessor<boolean>>(() => true);
export const ArtworkFadeProvider = ArtworkFadeContext.Provider;

/** Resolves a radius prop to px. */
export function resolveRadius(
  value: RadiusName | number | undefined,
  fallback: RadiusName = 'm',
): number {
  if (typeof value === 'number') return value;
  return radii[value ?? fallback];
}

/**
 * Image with an immediate placeholder (BlurHash on a tiny canvas, decoded in
 * idle time and cached) that fades the real image in once it is loaded and
 * decoded. Errors keep the placeholder. Loading is aborted when `src` changes
 * or the component unmounts. Corners are rounded per layer instead of with
 * `overflow: hidden`, which avoids mask layers on the compositor.
 */
export function Artwork(props: ArtworkProps): JSX.Element {
  const [shown, setShown] = createSignal<string | null>(null);
  const [instant, setInstant] = createSignal(false);
  // The image is fully opaque over the placeholder: drop the placeholder
  // (a canvas is a compositing layer of its own on Chromium).
  const [covered, setCovered] = createSignal(false);
  const [canvas, setCanvas] = createSignal<HTMLCanvasElement>();
  const fadeAllowed = useContext(ArtworkFadeContext);

  const preloader = (): ImagePreloader => props.preloader ?? imagePreloader;
  const radiusPx = (): string => `${String(resolveRadius(props.radius))}px`;
  const canvasSize = (): [number, number] => placeholderSize(props.width, props.height);

  // Image loading.
  createEffect(
    on(
      () => props.src,
      (src) => {
        batch(() => {
          setShown(null);
          setCovered(false);
        });
        if (!src) return;
        const loader = preloader();
        if (loader.isDecoded(src)) {
          // Recently decoded: show without fading (e.g. scrolling back).
          batch(() => {
            setInstant(true);
            setShown(src);
            setCovered(true);
          });
          return;
        }
        setInstant(false);
        const controller = new AbortController();
        loader.load(src, { signal: controller.signal, priority: props.priority ?? 'high' }).then(
          () => {
            if (untrack(fadeAllowed)) {
              setShown(src);
            } else {
              batch(() => {
                setInstant(true);
                setShown(src);
                setCovered(true);
              });
            }
            props.onLoad?.();
          },
          (error: unknown) => {
            if (!isAbortError(error)) props.onError?.();
          },
        );
        onCleanup(() => {
          controller.abort();
        });
      },
    ),
  );

  // Placeholder painting, off the critical path. A recycled slot must never
  // show the previous item's placeholder: it is cleared synchronously first.
  createEffect(
    on([() => props.blurhash, canvasSize, canvas], ([hash, [w, h], target]) => {
      if (!target) return;
      clearCanvas(target);
      if (!hash) return;
      const task = whenIdle(() => {
        const pixels = decodeBlurhashCached(hash, w, h);
        const ctx = pixels ? target.getContext('2d') : null;
        if (!pixels || !ctx) return;
        const image = ctx.createImageData(w, h);
        image.data.set(pixels);
        ctx.putImageData(image, 0, 0);
        target.classList.add('is-painted');
      });
      onCleanup(() => {
        task.cancel();
      });
    }),
  );

  return (
    <div
      ref={props.ref}
      class={cx('cf-artwork', props.class)}
      style={{
        width: `${String(props.width)}px`,
        height: `${String(props.height)}px`,
        'border-radius': radiusPx(),
        ...props.style,
      }}
    >
      <Show when={props.blurhash && !covered()}>
        <canvas
          ref={setCanvas}
          class="cf-artwork__placeholder"
          width={canvasSize()[0]}
          height={canvasSize()[1]}
          style={{ 'border-radius': radiusPx() }}
          aria-hidden="true"
        />
      </Show>
      <Show when={shown()}>
        {(src) => (
          <img
            class={cx('cf-artwork__img', !instant() && 'cf-artwork__img--fade')}
            src={src()}
            alt={props.alt ?? ''}
            draggable={false}
            style={{
              'border-radius': radiusPx(),
              'object-fit': props.fit ?? 'cover',
              'object-position': props.position ?? '50% 50%',
            }}
            onAnimationEnd={() => {
              if (shown() === src()) setCovered(true);
            }}
          />
        )}
      </Show>
    </div>
  );
}

function clearCanvas(target: HTMLCanvasElement): void {
  target.classList.remove('is-painted');
  try {
    target.getContext('2d')?.clearRect(0, 0, target.width, target.height);
  } catch {
    /* no 2d context (tests) */
  }
}
