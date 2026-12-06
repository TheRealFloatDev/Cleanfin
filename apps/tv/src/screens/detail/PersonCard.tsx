import { createFocusable } from '@cleanfin/focus';
import { Artwork, useCollectionItem } from '@cleanfin/ui';
import type { JSX } from 'solid-js';

/** Portrait diameter (px). */
export const PERSON_SIZE = 180;

export interface PersonCardProps {
  index: number;
  name: string;
  role?: string;
  image?: string;
  blurhash?: string;
}

/**
 * Round cast portrait with name and role. Focusable only so the row can be
 * browsed (there is no person page yet); focus scales the portrait like a
 * tile. Logical rects come from the surrounding Rail.
 */
export function PersonCard(props: PersonCardProps): JSX.Element {
  const collection = useCollectionItem();
  const focusable = createFocusable({
    index: () => props.index,
    getRect: collection ? () => collection.rect(props.index) : undefined,
  });
  return (
    <div ref={focusable.ref} class="person-card" style={{ width: `${String(PERSON_SIZE)}px` }}>
      <div class="person-card__frame">
        <Artwork
          src={props.image}
          blurhash={props.blurhash}
          width={PERSON_SIZE}
          height={PERSON_SIZE}
          radius="pill"
          alt={props.name}
        />
        <div class="person-card__ring" />
        <span class="person-card__initials" classList={{ 'is-hidden': !!props.image }}>
          {initials(props.name)}
        </span>
      </div>
      <div class="person-card__name cf-truncate">{props.name}</div>
      <div class="person-card__role cf-truncate">{props.role ?? ''}</div>
    </div>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}
