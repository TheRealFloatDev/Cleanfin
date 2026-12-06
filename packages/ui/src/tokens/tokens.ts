/**
 * Design tokens for JavaScript. The same values exist as CSS custom properties
 * in `src/styles/tokens.css` (`--cf-<group>-<key>`); `tokens.test.ts` keeps
 * both in sync. All lengths are px on the fixed 1920×1080 stage.
 */

/** Pure black ground (OLED), white at graded alpha for text and surfaces. No accent colour. */
export const color = {
  bg: '#000000',
  textPrimary: 'rgba(255, 255, 255, 0.96)',
  textSecondary: 'rgba(255, 255, 255, 0.64)',
  textTertiary: 'rgba(255, 255, 255, 0.42)',
  /** Text on a white (focused) fill. */
  textInverse: '#0a0a0a',
  /** Faint fill: tracks, empty artwork, skeletons. */
  surface1: 'rgba(255, 255, 255, 0.06)',
  /** Glass at rest: buttons, pills, panels. */
  surface2: 'rgba(255, 255, 255, 0.12)',
  /** Glass raised/focused (secondary controls). */
  surface3: 'rgba(255, 255, 255, 0.22)',
  /** Opaque neutral for artwork placeholders without a BlurHash. */
  placeholder: '#161616',
  hairline: 'rgba(255, 255, 255, 0.14)',
  /** Solid white fill of focused primary controls. */
  fill: '#ffffff',
  scrim: 'rgba(0, 0, 0, 0.62)',
} as const;

/** 4-px based spacing scale. Keys are steps, values px. */
export const space = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 24,
  6: 32,
  7: 40,
  8: 48,
  9: 64,
  10: 80,
  11: 96,
  12: 128,
} as const;
export type SpaceStep = keyof typeof space;

/** Corner radii. Soft, tvOS-like. */
export const radius = {
  xs: 6,
  s: 8,
  m: 12,
  l: 16,
  xl: 24,
  pill: 999,
} as const;
export type RadiusName = keyof typeof radius;

/** Overscan-safe content inset. Everything important stays inside. */
export const safeArea = {
  x: 90,
  y: 60,
} as const;

/** Stacking layers. */
export const zIndex = {
  content: 0,
  raised: 10,
  topBar: 100,
  sheet: 200,
  modal: 300,
  /** Overlay layer used by shared-element (FLIP) transitions. */
  transition: 400,
  toast: 500,
} as const;

/**
 * System font stack: LG Smart UI on webOS, SF on Apple, Segoe on Windows,
 * Roboto on Android/ChromeOS, Inter where installed. No webfont download.
 */
export const fontFamily =
  "'LG Smart UI', -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', Roboto, Inter, 'Helvetica Neue', Arial, sans-serif";

export const fontWeight = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
} as const;

export interface TypeRole {
  /** px */
  readonly size: number;
  /** unitless */
  readonly line: number;
  readonly weight: number;
  /** CSS letter-spacing, em */
  readonly tracking: string;
}

/**
 * Type scale for ~3 m viewing distance on a 1080p stage. Nothing below 24 px.
 * Large titles are tight and heavy, running text loose and regular.
 */
export const type = {
  display: { size: 88, line: 1.04, weight: 700, tracking: '-0.022em' },
  title1: { size: 64, line: 1.08, weight: 700, tracking: '-0.018em' },
  title2: { size: 48, line: 1.12, weight: 600, tracking: '-0.012em' },
  title3: { size: 38, line: 1.2, weight: 600, tracking: '-0.006em' },
  headline: { size: 32, line: 1.25, weight: 600, tracking: '0em' },
  body: { size: 28, line: 1.42, weight: 400, tracking: '0em' },
  callout: { size: 26, line: 1.36, weight: 500, tracking: '0.004em' },
  caption: { size: 24, line: 1.32, weight: 500, tracking: '0.01em' },
} as const satisfies Record<string, TypeRole>;
export type TypeRoleName = keyof typeof type;

/**
 * Tile geometry. With the 90 px safe inset, a poster row shows 6 full tiles
 * plus 41 % of the 7th, a landscape row 4 full plus 39 % of the 5th.
 */
export const tile = {
  posterWidth: 248,
  posterHeight: 372,
  landscapeWidth: 380,
  landscapeHeight: 214,
  /** Horizontal distance between tiles in a row (margin, not flex gap). */
  gap: 40,
  /** Space between the row heading and its tiles. */
  rowTitleGap: 20,
  /** Space below one row (incl. the reserved meta area) and the next heading. */
  rowGap: 40,
  /** Reserved area under a tile for the focus title/subtitle (no layout shift). */
  metaHeight: 84,
} as const;

/** Focus treatment, shared by all tile-like views. */
export const focus = {
  /** Scale of a focused tile. */
  scale: 1.06,
  /** Scale of a focused button/pill (smaller elements need less). */
  controlScale: 1.04,
} as const;

/** Motion durations in ms. */
export const duration = {
  instant: 100,
  focus: 200,
  fade: 250,
  screen: 350,
  shared: 450,
  hero: 500,
} as const;
export type MotionToken = keyof typeof duration;

/** Durations when "reduce motion" is on: everything becomes a short fade. */
export const durationReduced = {
  instant: 0,
  focus: 120,
  fade: 150,
  screen: 180,
  shared: 180,
  hero: 250,
} as const satisfies Record<MotionToken, number>;

/** Easing curves. */
export const easing = {
  /** Default ease-out for entering and moving things. */
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  /** Soft spring-like curve with ~3 % overshoot, for focus scale. */
  spring: 'cubic-bezier(0.2, 1.3, 0.4, 1)',
  /** Accelerating curve for things leaving the screen. */
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
  linear: 'linear',
} as const;
export type EasingName = keyof typeof easing;

/** Default easing per motion token. */
export const tokenEasing: Record<MotionToken, EasingName> = {
  instant: 'standard',
  focus: 'spring',
  fade: 'standard',
  screen: 'standard',
  shared: 'standard',
  hero: 'standard',
};

/** Shadows and glows. Animated only via the opacity of the element carrying them. */
export const shadow = {
  rest: '0 6px 16px rgba(0, 0, 0, 0.4)',
  focus: '0 26px 48px rgba(0, 0, 0, 0.7)',
  /** Soft white edge glow of focused tiles. */
  glow: 'inset 0 0 0 2px rgba(255, 255, 255, 0.5), 0 0 32px rgba(255, 255, 255, 0.12)',
  control: '0 12px 28px rgba(0, 0, 0, 0.45)',
} as const;

/** Timing of non-animated behaviour in ms (debounces, timeouts, repeats). */
export const timing = {
  /** Focus rest before the dynamic hero follows the focused tile (no flicker while scrolling). */
  settle: 300,
  /** How long a toast stays on screen. */
  toast: 3200,
  /** Interval of repeated deletion while the delete key is held. */
  deleteRepeat: 80,
  /** Hold time before a pointer press on the delete key starts repeating. */
  holdDelay: 500,
} as const;

/** Stage size; all tokens are relative to it. */
export const stage = {
  width: 1920,
  height: 1080,
} as const;
