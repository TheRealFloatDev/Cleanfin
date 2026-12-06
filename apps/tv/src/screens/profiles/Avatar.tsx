import { getUserAvatarUrl } from '@cleanfin/core';
import { Artwork } from '@cleanfin/ui';
import { createMemo, createSignal, Show, type JSX } from 'solid-js';
import './profiles.css';

export interface AvatarProps {
  /** Server address the image is loaded from. */
  address: string;
  user: { readonly id: string; readonly name: string; readonly primaryImageTag?: string };
  /** Diameter in stage px. */
  size: number;
}

/** Up to two initials: "Anna Berg" → "AB", "demo" → "D". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1);
  return letters
    .map((w) => Array.from(w ?? '')[0] ?? '')
    .join('')
    .toUpperCase();
}

/** Stable, muted two-tone gradient for a name (no accent colour – just a calm tint). */
export function avatarGradient(seed: string): string {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  const hue = hash % 360;
  const hue2 = (hue + 36) % 360;
  return `linear-gradient(145deg, hsl(${String(hue)}, 18%, 36%) 0%, hsl(${String(hue2)}, 22%, 15%) 100%)`;
}

/**
 * Round user avatar: the server's user image, otherwise the initials on a
 * calm gradient. The gradient stays underneath, so a missing or broken image
 * never leaves an empty circle.
 */
export function Avatar(props: AvatarProps): JSX.Element {
  const [failed, setFailed] = createSignal(false);
  const src = createMemo(() =>
    getUserAvatarUrl({ address: props.address }, props.user, {
      maxWidth: Math.round(props.size * 1.5),
      quality: 90,
    }),
  );
  const px = (): string => `${String(props.size)}px`;
  return (
    <div
      class="pf-avatar"
      style={{ width: px(), height: px(), background: avatarGradient(props.user.name) }}
      aria-hidden="true"
    >
      <span class="pf-avatar__initials" style={{ 'font-size': `${String(props.size * 0.38)}px` }}>
        {initials(props.user.name)}
      </span>
      <Show when={src() && !failed()}>
        <Artwork
          class="pf-avatar__image"
          src={src()}
          width={props.size}
          height={props.size}
          radius={props.size / 2}
          onError={() => setFailed(true)}
        />
      </Show>
    </div>
  );
}
