import type { IconComponent, IconProps } from '@cleanfin/ui';
import type { JSX } from 'solid-js';

/**
 * Plain-http servers: everything (password, token, media) travels
 * unencrypted. They work, but get a subtle open-lock mark wherever a server
 * is shown – recent-address pills, the server list, profile tiles.
 */

/** Whether `address` (a server address or what the user typed) uses plain http. */
export function isInsecureAddress(address: string): boolean {
  return /^http:\/\//i.test(address.trim());
}

/** Open padlock on the 24-unit grid of the Cleanfin icon set (same stroke, `currentColor`). */
export const IconUnlocked: IconComponent = (props: IconProps): JSX.Element => (
  <svg
    class={`cf-icon cf-icon--unlocked${props.class ? ` ${props.class}` : ''}`}
    style={props.style}
    width={props.size ?? 32}
    height={props.size ?? 32}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    role={props.title ? 'img' : undefined}
    aria-label={props.title}
    aria-hidden={props.title ? undefined : 'true'}
  >
    <rect x="5.2" y="10.8" width="13.6" height="9.6" rx="2.2" />
    <path d="M8.4 10.8V7.6a3.6 3.6 0 0 1 6.9-1.4" />
  </svg>
);
