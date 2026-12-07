import {
  getUserAvatarUrl,
  profileDisplayName,
  type ProfileAppearance,
  type ProfileColor,
} from '@cleanfin/core';
import { Artwork } from '@cleanfin/ui';
import { createMemo, createSignal, Show, type JSX } from 'solid-js';
import './profiles.css';

interface AvatarUser {
  readonly id: string;
  readonly name: string;
  readonly primaryImageTag?: string;
}

export interface AvatarProps {
  /** Server address the image is loaded from. */
  address: string;
  user: AvatarUser;
  /** The profile's local look (name for the initials, colour, image or not). */
  appearance?: ProfileAppearance;
  /** Diameter in stage px. */
  size: number;
}

/**
 * Hue of each profile colour. Rendered like the default gradient
 * ({@link hueGradient}: the same low saturation and lightness), so a chosen
 * colour stays as calm as the automatic one and the UI keeps its accent-free look.
 */
export const PROFILE_COLOR_HUES: Readonly<Record<ProfileColor, number>> = {
  rose: 350,
  clay: 16,
  amber: 38,
  olive: 64,
  moss: 112,
  teal: 166,
  ocean: 196,
  indigo: 226,
  violet: 262,
  plum: 302,
};

/** Up to two initials: "Anna Berg" → "AB", "demo" → "D". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1);
  return letters
    .map((w) => Array.from(w ?? '')[0] ?? '')
    .join('')
    .toUpperCase();
}

/** Muted two-tone gradient starting at `hue` (no accent colour – just a calm tint). */
export function hueGradient(hue: number): string {
  const hue2 = (hue + 36) % 360;
  return `linear-gradient(145deg, hsl(${String(hue)}, 18%, 36%) 0%, hsl(${String(hue2)}, 22%, 15%) 100%)`;
}

/** Stable, muted two-tone gradient for a name. */
export function avatarGradient(seed: string): string {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return hueGradient(hash % 360);
}

/** Gradient of a palette colour. */
export function profileColorGradient(color: ProfileColor): string {
  return hueGradient(PROFILE_COLOR_HUES[color]);
}

/**
 * How an avatar looks: the background behind the initials and whether the
 * server image is shown on top. Default: the image if the user has one, else
 * a gradient derived from the server user name (unchanged by a rename).
 */
export function avatarLook(
  user: AvatarUser,
  appearance: ProfileAppearance | undefined,
): { background: string; image: boolean } {
  const color = appearance?.color;
  const background = color ? profileColorGradient(color) : avatarGradient(user.name);
  const mode = appearance?.avatar ?? (color ? 'color' : 'image');
  return { background, image: mode === 'image' && !!user.primaryImageTag };
}

/**
 * Round user avatar: the server's user image, otherwise the initials (of the
 * display name) on a calm gradient – the chosen profile colour or one derived
 * from the name. The gradient stays underneath, so a missing or broken image
 * never leaves an empty circle.
 */
export function Avatar(props: AvatarProps): JSX.Element {
  /** The image URL that failed to load (a different one is tried again). */
  const [failedSrc, setFailedSrc] = createSignal<string>();
  const look = createMemo(() => avatarLook(props.user, props.appearance));
  const src = createMemo(() =>
    look().image
      ? getUserAvatarUrl({ address: props.address }, props.user, {
          maxWidth: Math.round(props.size * 1.5),
          quality: 90,
        })
      : undefined,
  );
  const px = (): string => `${String(props.size)}px`;
  return (
    <div
      class="pf-avatar"
      style={{ width: px(), height: px(), background: look().background }}
      data-color={props.appearance?.color}
      aria-hidden="true"
    >
      <span class="pf-avatar__initials" style={{ 'font-size': `${String(props.size * 0.38)}px` }}>
        {initials(profileDisplayName({ user: props.user, appearance: props.appearance }))}
      </span>
      <Show when={src() !== undefined && src() !== failedSrc()}>
        <Artwork
          class="pf-avatar__image"
          src={src()}
          width={props.size}
          height={props.size}
          radius={props.size / 2}
          onError={() => setFailedSrc(src())}
        />
      </Show>
    </div>
  );
}
