import { createFocusable, type FocusReason } from '@cleanfin/focus';
import type { JSX } from 'solid-js';
import { useCollectionItem } from '../collections/context';
import { LandscapeCardView, PosterCardView } from '../components/cards';

/** Handed to `onSelect` / `onLongSelect` of a card. */
export interface CardSelectInfo {
  /** The card's `index` (or -1 outside collections). */
  index: number;
  /** Root element of the card. */
  element: HTMLDivElement;
  /**
   * The artwork frame – the element to hand to `sharedElementTransition` as
   * `source` (detail page). Same as `cardArtElement(element)`.
   */
  art: HTMLElement;
}

export interface FocusableCardProps {
  /** Position in the surrounding collection (required inside Rail/Grid). */
  index?: number;
  id?: string;
  title: string;
  subtitle?: string;
  /** Image URL. */
  image?: string | null;
  blurhash?: string | null;
  watched?: boolean;
  /** Skeleton state (data not loaded yet). The card stays focusable. */
  loading?: boolean;
  disabled?: boolean;
  /** Tile width in px (default: token size). */
  width?: number;
  meta?: 'focus' | 'always' | 'never';
  priority?: 'high' | 'low';
  /** OK released / clicked. Without it the select bubbles to the collection. */
  onSelect?: (info: CardSelectInfo) => void;
  /** OK held ≥ 500 ms (context menu). */
  onLongSelect?: (info: CardSelectInfo) => void;
  onFocus?: (reason: FocusReason) => void;
  /** Receives the artwork frame element once (shared-element transitions). */
  artRef?: (el: HTMLElement) => void;
  class?: string;
  style?: JSX.CSSProperties;
}

export type PosterCardProps = FocusableCardProps;

export interface LandscapeCardProps extends FocusableCardProps {
  /** Playback progress 0…1. */
  progress?: number;
  /** Title logo drawn over the image. */
  logo?: string | null;
}

/** The artwork frame inside a card root element (shared-element source). */
export function cardArtElement(card: Element): HTMLElement {
  return card.querySelector<HTMLElement>('.cf-card__frame') ?? (card as HTMLElement);
}

function useCardFocus(props: FocusableCardProps): {
  ref: (el: HTMLDivElement) => void;
} {
  const collection = useCollectionItem();
  let element: HTMLDivElement | undefined;
  const info = (): CardSelectInfo | null =>
    element ? { index: props.index ?? -1, element, art: cardArtElement(element) } : null;
  const focusable = createFocusable({
    get id() {
      return props.id;
    },
    index: () => props.index,
    disabled: () => props.disabled,
    getRect: collection
      ? () => (props.index === undefined ? null : collection.rect(props.index))
      : undefined,
    onFocus: (reason) => props.onFocus?.(reason),
    get onSelect() {
      const handler = props.onSelect;
      return handler
        ? // eslint-disable-next-line solid/reactivity -- read live by the focus engine on OK
          () => {
            const i = info();
            if (i) handler(i);
          }
        : undefined;
    },
    get onLongSelect() {
      const handler = props.onLongSelect;
      return handler
        ? // eslint-disable-next-line solid/reactivity -- read live by the focus engine on OK
          () => {
            const i = info();
            if (i) handler(i);
          }
        : undefined;
    },
  });
  return {
    ref: (el) => {
      element = el;
      focusable.ref(el);
      props.artRef?.(cardArtElement(el));
    },
  };
}

/**
 * Focusable 2:3 poster tile. Focus styling is pure CSS (`data-focused`); the
 * DOM never changes on focus. Inside a Rail/Grid the logical rect comes from
 * the collection.
 */
export function PosterCard(props: PosterCardProps): JSX.Element {
  const f = useCardFocus(props);
  return (
    <PosterCardView
      ref={f.ref}
      title={props.title}
      subtitle={props.subtitle}
      image={{ src: props.image, blurhash: props.blurhash }}
      watched={props.watched}
      loading={props.loading}
      width={props.width}
      meta={props.meta}
      priority={props.priority}
      class={props.class}
      style={props.style}
    />
  );
}

/** Focusable 16:9 tile with progress (Continue watching, Next up, episodes). */
export function LandscapeCard(props: LandscapeCardProps): JSX.Element {
  const f = useCardFocus(props);
  return (
    <LandscapeCardView
      ref={f.ref}
      title={props.title}
      subtitle={props.subtitle}
      image={{ src: props.image, blurhash: props.blurhash }}
      watched={props.watched}
      loading={props.loading}
      progress={props.progress}
      logo={props.logo}
      width={props.width}
      meta={props.meta}
      priority={props.priority}
      class={props.class}
      style={props.style}
    />
  );
}
