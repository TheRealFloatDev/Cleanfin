import type { ImageType, ItemFields } from '../api/dto';

// `Fields` presets: Jellyfin always returns the basic fields (name, year,
// rating, runtime, image tags, user data …); everything else must be asked for.

/** Grids and posters. */
export const CARD_FIELDS: readonly ItemFields[] = ['PrimaryImageAspectRatio'];

/** Home rows: cards plus what the hero shows for the focused item. */
export const ROW_FIELDS: readonly ItemFields[] = ['PrimaryImageAspectRatio', 'Overview', 'Genres'];

/** Episode lists on the detail page. */
export const EPISODE_FIELDS: readonly ItemFields[] = ['PrimaryImageAspectRatio', 'Overview'];

/** Image types included in list responses (one of each, to keep payloads small). */
export const LIST_IMAGE_TYPES: readonly ImageType[] = ['Primary', 'Backdrop', 'Thumb', 'Logo'];

/** Merges preset and extra fields without duplicates. */
export function mergeFields(
  base: readonly ItemFields[],
  extra: readonly ItemFields[] | undefined,
): ItemFields[] {
  const result = [...base];
  for (const field of extra ?? []) if (!result.includes(field)) result.push(field);
  return result;
}
