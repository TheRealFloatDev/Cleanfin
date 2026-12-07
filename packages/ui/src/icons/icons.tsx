import type { JSX } from 'solid-js';
import { cx } from '../util/cx';
import './icons.css';

/**
 * Cleanfin icon set: drawn on a 24-unit grid with a 2-unit round stroke
 * (≈2.7 px at the default 32 px), filled only where a glyph reads better
 * solid (play, pause, more). Colour is `currentColor`.
 */
export interface IconProps {
  /** px, default 32. */
  size?: number;
  /** Accessible name; without it the icon is decorative (`aria-hidden`). */
  title?: string;
  class?: string;
  style?: JSX.CSSProperties;
}

export type IconComponent = (props: IconProps) => JSX.Element;

function createIcon(name: string, body: () => JSX.Element): IconComponent {
  const Icon = (props: IconProps): JSX.Element => (
    <svg
      class={cx('cf-icon', `cf-icon--${name}`, props.class)}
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
      {body()}
    </svg>
  );
  return Icon;
}

export const IconPlay = createIcon('play', () => (
  <path d="M8.6 5.6v12.8L18.8 12z" fill="currentColor" />
));

export const IconPause = createIcon('pause', () => (
  <>
    <rect x="6.5" y="5" width="3.6" height="14" rx="1" fill="currentColor" />
    <rect x="13.9" y="5" width="3.6" height="14" rx="1" fill="currentColor" />
  </>
));

export const IconPlus = createIcon('plus', () => <path d="M12 5v14M5 12h14" />);

export const IconCheck = createIcon('check', () => <path d="M5 12.6l4.4 4.4L19 7.4" />);

export const IconHeart = createIcon('heart', () => (
  <path d="M12 19.6S4 14.8 4 9.3C4 6.7 6 4.8 8.4 4.8c1.6 0 2.9.9 3.6 2.2.7-1.3 2-2.2 3.6-2.2 2.4 0 4.4 1.9 4.4 4.5 0 5.5-8 10.3-8 10.3z" />
));

export const IconHeartFilled = createIcon('heart-filled', () => (
  <path
    d="M12 19.6S4 14.8 4 9.3C4 6.7 6 4.8 8.4 4.8c1.6 0 2.9.9 3.6 2.2.7-1.3 2-2.2 3.6-2.2 2.4 0 4.4 1.9 4.4 4.5 0 5.5-8 10.3-8 10.3z"
    fill="currentColor"
  />
));

export const IconSearch = createIcon('search', () => (
  <>
    <circle cx="10.6" cy="10.6" r="6.1" />
    <path d="M15.2 15.2L20 20" />
  </>
));

export const IconBack = createIcon('back', () => <path d="M19 12H5.5M11 6l-6 6 6 6" />);

export const IconChevronLeft = createIcon('chevron-left', () => (
  <path d="M14.5 5.5L8 12l6.5 6.5" />
));
export const IconChevronRight = createIcon('chevron-right', () => (
  <path d="M9.5 5.5L16 12l-6.5 6.5" />
));
export const IconChevronUp = createIcon('chevron-up', () => <path d="M5.5 14.5L12 8l6.5 6.5" />);
export const IconChevronDown = createIcon('chevron-down', () => (
  <path d="M5.5 9.5L12 16l6.5-6.5" />
));

export const IconArrowUp = createIcon('arrow-up', () => <path d="M12 19V5.5M6 11l6-6 6 6" />);
export const IconArrowDown = createIcon('arrow-down', () => <path d="M12 5v13.5M6 13l6 6 6-6" />);

export const IconSettings = createIcon('settings', () => (
  <>
    <path d="M18.83 9.74L21.02 10.17V13.83L18.83 14.26A7.2 7.2 0 0 1 18.43 15.23L19.67 17.08L17.08 19.67L15.23 18.43A7.2 7.2 0 0 1 14.26 18.83L13.83 21.02H10.17L9.74 18.83A7.2 7.2 0 0 1 8.77 18.43L6.92 19.67L4.33 17.08L5.57 15.23A7.2 7.2 0 0 1 5.17 14.26L2.98 13.83V10.17L5.17 9.74A7.2 7.2 0 0 1 5.57 8.77L4.33 6.92L6.92 4.33L8.77 5.57A7.2 7.2 0 0 1 9.74 5.17L10.17 2.98H13.83L14.26 5.17A7.2 7.2 0 0 1 15.23 5.57L17.08 4.33L19.67 6.92L18.43 8.77A7.2 7.2 0 0 1 18.83 9.74Z" />
    <circle cx="12" cy="12" r="3" />
  </>
));

export const IconUser = createIcon('user', () => (
  <>
    <circle cx="12" cy="8.4" r="3.6" />
    <path d="M4.8 19.6c1.3-3.4 4-5.2 7.2-5.2s5.9 1.8 7.2 5.2" />
  </>
));

export const IconInfo = createIcon('info', () => (
  <>
    <circle cx="12" cy="12" r="8.8" />
    <path d="M12 11v5.6" />
    <circle cx="12" cy="7.7" r="1.15" fill="currentColor" stroke="none" />
  </>
));

export const IconSubtitles = createIcon('subtitles', () => (
  <>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M7 11.4h5M14.6 11.4H17M7 15h2.6M12.2 15H17" />
  </>
));

export const IconAudio = createIcon('audio', () => (
  <>
    <path d="M4 9.6h3.4L12 5.6v12.8l-4.6-4H4z" />
    <path d="M15.6 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.6 7.6 0 0 1 0 10.8" />
  </>
));

export const IconChapters = createIcon('chapters', () => (
  <>
    <path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20" />
    <circle cx="4.9" cy="6.5" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="4.9" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="4.9" cy="17.5" r="1.2" fill="currentColor" stroke="none" />
  </>
));

export const IconSkipForward = createIcon('skip-forward', () => (
  <>
    <path d="M19.6 12.4a7.6 7.6 0 1 1-2.6-6.1" />
    <path d="M17.4 2.8l.1 3.8-3.8.3" />
    <path d="M9.6 10.6l1-.7v4.6" stroke-width="1.5" />
    <ellipse cx="13.9" cy="12.2" rx="1.35" ry="2.3" stroke-width="1.5" />
  </>
));

export const IconSkipBack = createIcon('skip-back', () => (
  <>
    <path d="M4.4 12.4A7.6 7.6 0 1 0 7 6.3" />
    <path d="M6.6 2.8l-.1 3.8 3.8.3" />
    <path d="M9.6 10.6l1-.7v4.6" stroke-width="1.5" />
    <ellipse cx="13.9" cy="12.2" rx="1.35" ry="2.3" stroke-width="1.5" />
  </>
));

export const IconMore = createIcon('more', () => (
  <>
    <circle cx="5.5" cy="12" r="1.7" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
    <circle cx="18.5" cy="12" r="1.7" fill="currentColor" stroke="none" />
  </>
));

/** All icons by name, e.g. for galleries. */
export const icons = {
  play: IconPlay,
  pause: IconPause,
  plus: IconPlus,
  check: IconCheck,
  heart: IconHeart,
  heartFilled: IconHeartFilled,
  search: IconSearch,
  back: IconBack,
  chevronLeft: IconChevronLeft,
  chevronRight: IconChevronRight,
  chevronUp: IconChevronUp,
  chevronDown: IconChevronDown,
  arrowUp: IconArrowUp,
  arrowDown: IconArrowDown,
  settings: IconSettings,
  user: IconUser,
  info: IconInfo,
  subtitles: IconSubtitles,
  audio: IconAudio,
  chapters: IconChapters,
  skipForward: IconSkipForward,
  skipBack: IconSkipBack,
  more: IconMore,
} as const satisfies Record<string, IconComponent>;
export type IconName = keyof typeof icons;
