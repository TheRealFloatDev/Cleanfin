/**
 * Abstract input actions. Structurally identical to `InputAction` in
 * `@cleanfin/platform` (this package must not depend on it).
 */
export type InputAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'select'
  | 'back'
  | 'play'
  | 'pause'
  | 'playPause'
  | 'stop'
  | 'fastForward'
  | 'rewind';

/** The four D-pad directions. */
export type Direction = 'up' | 'down' | 'left' | 'right';

/** Input actions that are neither navigation, select nor back. */
export type MediaAction = Exclude<InputAction, Direction | 'select' | 'back'>;

/**
 * Why focus moved, passed to `onFocus` and `onChildFocus`:
 * - `navigation`: D-pad / keyboard movement (animate scrolling),
 * - `pointer`: the pointer moved over the node or clicked it (do NOT scroll –
 *   the content would slide away under the pointer),
 * - `restore`: focus was restored or repaired (scope closed/opened, focused
 *   node removed, pending reveal mounted): jump without animation,
 * - `programmatic`: `focus()` / `focusIndex()` called by the app.
 */
export type FocusReason = 'navigation' | 'pointer' | 'restore' | 'programmatic';

/** How the user is currently driving the UI. */
export type InputMode = 'keys' | 'pointer';

/**
 * A framework-agnostic observable value. Structurally identical to
 * `Subscribable` in `@cleanfin/platform`: `subscribe` does NOT call the
 * listener immediately and returns an unsubscribe function.
 */
export interface Subscribable<T> {
  get(): T;
  subscribe(listener: (value: T) => void): () => void;
}

/** Viewport rectangle. `DOMRect` satisfies this. */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Layout of a container's children.
 * - `horizontal` / `vertical`: a row / column; navigation by index, O(1).
 * - `grid`: row-major grid with `columns` columns; navigation by index, O(1).
 * - `free`: geometric nearest-neighbour search over the children's rects.
 */
export type Orientation = 'horizontal' | 'vertical' | 'grid' | 'free';

/** Mouse-wheel input handed to `onWheel`. */
export interface WheelInput {
  readonly deltaX: number;
  readonly deltaY: number;
  /** 0 = pixels, 1 = lines, 2 = pages (as in `WheelEvent.deltaMode`). */
  readonly deltaMode: number;
}

/** Inclusive range of indices, e.g. the visible items of a virtualized list. */
export interface IndexRange {
  readonly first: number;
  readonly last: number;
}

/**
 * What a D-pad / OK / Back command did, for feedback such as UI sounds:
 * - `move`: focus moved (or a reveal was requested that focus will follow),
 * - `blocked`: a move hit a real edge (nothing in that direction, a trap or
 *   an explicit `null` neighbour),
 * - `select`: a select / long-select handler ran,
 * - `back`: Back was handled by a node or by the app's fallback.
 */
export type NavigateKind = 'move' | 'blocked' | 'select' | 'back';

/** Reported to `FocusManagerOptions.onNavigate`. */
export interface NavigateEvent {
  readonly type: NavigateKind;
  /** Input mode at the time of the command (`pointer` for clicks). */
  readonly inputMode: InputMode;
  /** The command comes from holding a key (key repeat), not a fresh press. */
  readonly repeat: boolean;
  /** `move` / `blocked`: the direction. */
  readonly direction?: Direction;
}
