/**
 * @cleanfin/ui – design tokens, Chromium-79 layout helpers, motion system,
 * artwork loading and presentational views. Import `@cleanfin/ui/styles.css`
 * once in the app for the token custom properties and global base.
 *
 * Focusable components (rows, focus-aware cards, top bar) build on these
 * views once the focus engine exists; everything here gets state via props.
 */

// Tokens
export * from './tokens/tokens';

// Layout
export { AspectBox, Inline, Stack, aspectHeight } from './layout/layout';
export type { Align, AspectBoxProps, InlineProps, Justify } from './layout/layout';

// Motion
export {
  REDUCED_MOTION_ATTRIBUTE,
  REDUCED_MOTION_VALUE,
  initReducedMotion,
  isReducedMotion,
  motionDuration,
  reducedMotion,
  setReducedMotion,
} from './motion/reduced-motion';
export { animate, applyKeyframe, reduceKeyframes } from './motion/animate';
export type { AnimateOptions, MotionHandle, MotionKeyframe, MotionResult } from './motion/animate';
export {
  IDENTITY,
  computeFlip,
  correctedRadius,
  flip,
  flipKeyframes,
  flipToString,
  lerpFlip,
  measure,
  sharedElementTransition,
  toLocalRect,
} from './motion/flip';
export type { FlipKeyframeOptions, FlipTransform, Rect, SharedElementOptions } from './motion/flip';
export { Crossfade } from './motion/crossfade';
export type { CrossfadeOptions } from './motion/crossfade';
export { CrossfadeImage } from './motion/CrossfadeImage';
export type { CrossfadeImageProps } from './motion/CrossfadeImage';
export { PRESENCE_ENTER, PRESENCE_EXIT, Presence } from './motion/Presence';
export type { PresenceProps } from './motion/Presence';

// Images
export {
  BlurhashError,
  blurhashAverage,
  blurhashComponents,
  decodeBlurhash,
  decodeBlurhashCached,
  isValidBlurhash,
  placeholderSize,
} from './image/blurhash';
export {
  AbortError,
  ImageLoadError,
  ImagePreloader,
  imagePreloader,
  isAbortError,
} from './image/preloader';
export type { ImagePreloaderOptions, LoadOptions, LoadableImage } from './image/preloader';
export { Artwork, resolveRadius } from './image/Artwork';
export type { ArtworkProps } from './image/Artwork';

// Views
export { CARD_RADIUS, LandscapeCardView, PosterCardView } from './components/cards';
export type {
  CardImage,
  CardViewBaseProps,
  LandscapeCardViewProps,
  PosterCardViewProps,
} from './components/cards';
export { ButtonView, PillView } from './components/controls';
export type { ButtonViewProps, PillViewProps } from './components/controls';
export { ProgressBar, clampProgress } from './components/ProgressBar';
export type { ProgressBarProps } from './components/ProgressBar';
export { Badge, GlassSurface, Skeleton, Spinner } from './components/misc';
export type { BadgeProps, GlassSurfaceProps, SkeletonProps, SpinnerProps } from './components/misc';

// Icons
export * from './icons/icons';

// Utilities
export { Lru } from './util/lru';
export { cx } from './util/cx';
export { whenIdle } from './util/schedule';
