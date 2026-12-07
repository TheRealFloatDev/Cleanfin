/**
 * @cleanfin/focus – spatial navigation engine (framework-agnostic core) plus
 * DOM input controllers and Solid bindings. See README.md.
 */
export type {
  Direction,
  FocusReason,
  IndexRange,
  InputAction,
  InputMode,
  MediaAction,
  NavigateEvent,
  NavigateKind,
  Orientation,
  Rect,
  Subscribable,
  WheelInput,
} from './types';
export { directionalScore } from './geometry';
export {
  BACK_SWALLOWED,
  createFocusManager,
  type FocusContainer,
  type FocusContainerOptions,
  type FocusContainerUpdate,
  type FocusLeaf,
  type FocusManager,
  type FocusManagerOptions,
  type FocusNode,
  type FocusNodeOptions,
  type FocusNodeUpdate,
  type FocusScope as FocusScopeNode,
  type FocusScopeOptions as CoreFocusScopeOptions,
  type MediaHandler,
  type MoveOptions,
  type NeighborOverride,
  type NodeRef,
  SELECT_KEY_CLICK_GRACE_MS,
  type TextEdit,
  type TextInputHandler,
} from './manager';
export { bindElement, compareDomOrder, elementRect, getElement, nodeFromElement } from './dom';
export {
  createInputController,
  DEFAULT_KEY_REPEAT,
  DEFAULT_KEY_WATCHDOG,
  type InputController,
  type InputControllerOptions,
  type KeyRepeatOptions,
  type KeyWatchdogOptions,
  textEditFromKey,
} from './input';
export {
  createPointerController,
  type PointerController,
  type PointerControllerOptions,
} from './pointer';
export {
  createFocusable,
  createFocusGroup,
  createFocusScope,
  FocusGroup,
  FocusProvider,
  FocusScope,
  useFocusedNode,
  useFocusManager,
  useFocusParent,
  useInputMode,
  useMediaHandler,
  useTextInput,
  type TextInputOptions,
  type Focusable,
  type FocusableOptions,
  type FocusGroupOptions,
  type FocusGroupProps,
  type FocusProviderProps,
  type FocusScopeOptions,
  type FocusScopeProps,
  type MaybeAccessor,
  type FocusGroup as FocusGroupHandle,
} from './solid';
