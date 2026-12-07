/**
 * @cleanfin/ui – design tokens, Chromium-79 layout helpers, motion system,
 * artwork loading and presentational views. Import `@cleanfin/ui/styles.css`
 * once in the app for the token custom properties and global base.
 *
 * Views get their state via props. Focusable components (cards, buttons,
 * Rail, RailList, Grid, TopBar, Sheet, keyboard …) register with
 * `@cleanfin/focus` and must be rendered inside its `FocusProvider`; their
 * focus styling is CSS on `[data-focused]`. Everything is data-agnostic.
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
  defaultClone,
  flip,
  flipKeyframes,
  flipToString,
  lerpFlip,
  imagesOf,
  isImageReady,
  measure,
  parseFlip,
  sharedElementTransition,
  toLocalRect,
  whenImagesReady,
} from './motion/flip';
export type {
  FlipKeyframeOptions,
  FlipTransform,
  Rect,
  SharedElementHandle,
  SharedElementOptions,
} from './motion/flip';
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
export type {
  ImagePreloaderOptions,
  LoadOptions,
  LoadableImage,
  PreloadOptions,
} from './image/preloader';
export { Artwork, ArtworkFadeProvider, resolveRadius } from './image/Artwork';
export type { ArtworkProps } from './image/Artwork';

// Views
export {
  CARD_RADIUS,
  fallbackTitleStep,
  LandscapeCardView,
  PosterCardView,
} from './components/cards';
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

// Focusable components (wired to @cleanfin/focus)
export { LandscapeCard, PosterCard, cardArtElement } from './focusable/cards';
export type {
  CardSelectInfo,
  FocusableCardProps,
  LandscapeCardProps,
  PosterCardProps,
} from './focusable/cards';
export { Button, ButtonRow, IconButton, Pill } from './focusable/controls';
export type { ButtonProps, ButtonRowProps, IconButtonProps, PillProps } from './focusable/controls';
export { Swatch } from './focusable/Swatch';
export type { SwatchProps } from './focusable/Swatch';

// Virtualized collections
export { RAIL_TITLE_HEIGHT, Rail, railHeight } from './collections/Rail';
export type { RailKind, RailLabels, RailProps } from './collections/Rail';
export { RailList, railSectionHeight } from './collections/RailList';
export type { RailListApi } from './collections/RailList';
export type { RailListFocus, RailListProps, RailListSection } from './collections/RailList';
export { Grid } from './collections/Grid';
export type { GridApi, GridProps } from './collections/Grid';
export { CollectionItemContext, useCollectionItem } from './collections/context';
export { SectionContext, useSection } from './collections/section-context';
export type { SectionMemory } from './collections/section-context';
export * as virtual from './collections/virtual';
export { createAxisScroller } from './collections/scroller';
export type { AxisScroller, AxisScrollerOptions } from './collections/scroller';

// Navigation, overlays, feedback
export { TopBar } from './navigation/TopBar';
export type { TopBarItem, TopBarProps } from './navigation/TopBar';
export { Dialog, Sheet } from './overlays/Sheet';
export type { DialogAction, DialogProps, SheetPlacement, SheetProps } from './overlays/Sheet';
export { MENU_ROW_PITCH, MenuItem, MenuList, menuScrollFirst } from './overlays/Menu';
export type { MenuItemProps, MenuListProps } from './overlays/Menu';
export { Toast, createToaster } from './overlays/Toast';
export type { ToastMessage, ToastProps, Toaster } from './overlays/Toast';
export { EmptyState, ErrorState } from './overlays/States';
export type { EmptyStateProps, ErrorStateProps, StateAction } from './overlays/States';

// Texts rendered by the ui package (app provides translations)
export { DEFAULT_UI_LABELS, UiLabelsProvider, useUiLabels } from './labels';
export type { UiLabels } from './labels';

// Keyboard
export {
  DEFAULT_KEYBOARD_LABELS,
  KEY_SIZE,
  OnScreenKeyboard,
  TextField,
  physicalKeyEdit,
} from './keyboard/Keyboard';
export type { KeyboardLabels, OnScreenKeyboardProps, TextFieldProps } from './keyboard/Keyboard';
export { KEYBOARD_LAYOUTS } from './keyboard/layouts';
export type {
  KeyAction,
  KeySpec,
  KeyboardLayout,
  KeyboardLayoutName,
  KeyboardMode,
} from './keyboard/layouts';

// Hero
export { HeroBackdrop, HeroInfo } from './hero/Hero';
export type { HeroBackdropProps, HeroBadge, HeroInfoProps } from './hero/Hero';

// Icons
export * from './icons/icons';
export { LOGO_MARK_PATH, LogoMark } from './icons/brand';
export type { LogoMarkProps } from './icons/brand';

// Utilities
export { Lru } from './util/lru';
export { cx } from './util/cx';
export { whenIdle } from './util/schedule';
export { createSettler } from './util/settle';
export type { Settler } from './util/settle';

// UI sounds (synthesised; the classic engine, WebAudio or <audio> elements)
export {
  UI_SOUNDS,
  UI_SOUND_SPECS,
  UI_SOUND_VOLUMES,
  UI_SOUND_VOLUME_GAIN,
  defaultAudioContextFactory,
} from './sound/engine';
export type {
  AudioContextLike,
  AudioElementLike,
  ElementClipStatus,
  ElementStatus,
  UiSound,
  UiSoundVolume,
  WebAudioStatus,
} from './sound/engine';
export { UI_SOUND_BACKEND_CHOICES, createUiSoundEngine } from './sound/selector';
export type {
  LegacyDiagnostics,
  UiSoundBackendChoice,
  UiSoundDiagnostics,
  UiSoundEngine,
  UiSoundEngineKind,
  UiSoundEngineOptions,
  UiSoundSilence,
  UiSoundTestPath,
} from './sound/selector';
export type { UiSoundBackendId } from './sound/engine';
export { createAudioContextRegistry, sharedAudioContexts } from './sound/contexts';
export type { AudioContextPresence, AudioContextRegistry } from './sound/contexts';
export { SOUND_LAB_POOL, SOUND_LAB_VARIANTS, createSoundLab } from './sound/lab';
export type {
  SoundLab,
  SoundLabOptions,
  SoundLabPhase,
  SoundLabStatus,
  SoundLabVariant,
} from './sound/lab';
export { decodeWav, encodeWav, renderTestTone, renderUiSound } from './sound/synth';
export { createUiSoundController } from './sound/controller';
export type { UiSoundController, UiSoundControllerOptions } from './sound/controller';

// QR code (self-contained encoder, SVG view)
export { encodeQr, qrPath, QrCapacityError, QR_QUIET_ZONE } from './qr/encode';
export type { QrEncodeOptions, QrMatrix } from './qr/encode';
export { QrCode, qrTileSize } from './qr/QrCode';
export type { QrCodeProps } from './qr/QrCode';
