import { For, onCleanup, onMount, type JSX } from 'solid-js';
import { LandscapeCardView, PosterCardView } from '../components/cards';
import { Inline } from '../layout/layout';
import { tile } from '../tokens/tokens';
import { artFor, type Title } from './art';

/** Window keydown listener bound to the component's lifetime. */
export function useKeys(handler: (e: KeyboardEvent) => void): void {
  onMount(() => {
    window.addEventListener('keydown', handler);
    onCleanup(() => {
      window.removeEventListener('keydown', handler);
    });
  });
}

/** Element at `i`; throws for an index outside the array. */
export function pick<T>(items: readonly T[], i: number): T {
  const item = items[i];
  if (item === undefined) throw new RangeError(`No item at ${String(i)}`);
  return item;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export interface RowProps {
  title: string;
  kind: 'poster' | 'landscape';
  items: Title[];
  /** Focused column, or null if the row has no focus. */
  focused: number | null;
  /** Remembered column (scroll position is kept when the row loses focus). */
  column: number;
  progress?: (t: Title, i: number) => number;
  subtitle?: (t: Title, i: number) => string;
  onHover?: (i: number) => void;
  onSelect?: (i: number, el: HTMLElement) => void;
  cardRef?: (i: number, el: HTMLDivElement) => void;
}

/**
 * Preview-only row: horizontal track moved with translate3d, keeping the
 * focused tile at most at the second-to-last fully visible slot.
 */
export function Row(props: RowProps): JSX.Element {
  const step = (): number =>
    (props.kind === 'poster' ? tile.posterWidth : tile.landscapeWidth) + tile.gap;
  const visible = (): number => (props.kind === 'poster' ? 6 : 4);
  const offset = (): number => Math.max(0, props.column - (visible() - 2)) * step();
  return (
    <section class="pv-row">
      <h2 class="pv-row__title cf-type-headline">{props.title}</h2>
      <div class="pv-row__track" style={{ transform: `translate3d(${String(-offset())}px, 0, 0)` }}>
        <Inline gap={7} align="start">
          <For each={props.items}>
            {(t, i) => {
              const art = artFor(t);
              const common = {
                title: t.name,
                get subtitle() {
                  return props.subtitle ? props.subtitle(t, i()) : `${String(t.year)} · ${t.genre}`;
                },
                onMouseEnter: () => props.onHover?.(i()),
                onClick: (e: MouseEvent) => props.onSelect?.(i(), e.currentTarget as HTMLElement),
                ref: (el: HTMLDivElement) => props.cardRef?.(i(), el),
              };
              return props.kind === 'poster' ? (
                <PosterCardView
                  {...common}
                  image={{ src: art.poster, blurhash: art.posterHash }}
                  focused={props.focused === i()}
                  watched={i() === 2}
                />
              ) : (
                <LandscapeCardView
                  {...common}
                  image={{ src: art.thumb, blurhash: art.thumbHash }}
                  logo={art.logo}
                  progress={props.progress ? props.progress(t, i()) : 0}
                  focused={props.focused === i()}
                />
              );
            }}
          </For>
        </Inline>
      </div>
    </section>
  );
}
