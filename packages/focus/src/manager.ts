import { DEV, devWarn } from './dev';
import { pickNearest } from './geometry';
import { createStore } from './store';
import type {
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

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** A node, or the `id` of a node registered with that id. */
export type NodeRef = FocusNode | string;

/**
 * Explicit neighbour for one direction: a node/id to jump to, or `null` to
 * block movement in that direction. A function is evaluated on each move.
 * `undefined` (or an unknown/unreachable target) means "navigate normally".
 */
export type NeighborOverride = NodeRef | null | undefined | (() => NodeRef | null | undefined);

/**
 * Options shared by leaves and containers.
 *
 * Callbacks (`on…`, `getRect`, `neighbors`, `visibleRange`) are read from this
 * very object at the moment they are needed, so an object with getters works.
 * Structural fields (`disabled`, `index`, …) are copied at creation; change
 * them with `node.update()`.
 */
export interface FocusNodeOptions {
  /**
   * Optional global id, e.g. for `neighbors` or `manager.focus('id')`. Ids
   * should be unique; with duplicates the most recently registered node wins
   * (the previous one takes over again when it is removed). Development
   * builds warn about duplicates.
   */
  id?: string;
  disabled?: boolean;
  /**
   * Explicit position within the parent. Required for children of virtualized
   * containers (`count` set); otherwise children are ordered by `index` if
   * present, else by the manager's order comparator (DOM order in the Solid
   * bindings, creation order by default).
   */
  index?: number;
  /**
   * In a virtualized parent, focus and memory normally belong to the *index*
   * (slots are recycled for other items). `keyed`: this node keeps its
   * identity when its `index` changes (keyed lists with insertions/removals),
   * so focus and memory follow the node instead.
   */
  keyed?: boolean;
  /**
   * Viewport rect; only used for geometric decisions (entering a row from
   * above/below without memory, `free` containers). Return a *logical* rect
   * (final layout position, without running transform animations or focus
   * scale) where you can. `null` or an empty rect = not a candidate.
   */
  getRect?: () => Rect | null;
  /** Per-direction overrides, checked when focus leaves this node in that direction. */
  neighbors?: Partial<Record<Direction, NeighborOverride>>;
  /** Leaf: became the focused node. Container: focus entered its subtree. */
  onFocus?: (reason: FocusReason) => void;
  /** Leaf: lost focus. Container: focus left its subtree. */
  onBlur?: () => void;
  /**
   * OK released on (or click of) the focused leaf. Bubbles: the focused leaf's
   * handler runs if it has one, else the nearest ancestor's (up to the modal
   * boundary) – so a row can handle `onSelect` for all its cards and read
   * `target.index`. The first handler found handles it.
   */
  onSelect?: (target: FocusLeaf) => void;
  /** OK held for the long-press threshold. Bubbles like `onSelect`; suppresses it. */
  onLongSelect?: (target: FocusLeaf) => void;
  /**
   * Input guard: while this returns `false`, a select or long select of any
   * leaf in this subtree is swallowed (consumed without running a handler),
   * e.g. a screen that has only just appeared. Movement is not affected.
   */
  canSelect?: () => boolean;
  /**
   * Called before navigation, from the focused leaf outwards (up to the modal
   * boundary). Return `true` to consume the movement (e.g. a scrub bar
   * handling left/right itself).
   */
  onDirection?: (dir: Direction) => unknown;
  /**
   * Back pressed. Bubbles from the focused leaf outwards (up to the modal
   * boundary) until a handler returns `true`.
   */
  onBack?: () => unknown;
}

export interface FocusContainerOptions extends FocusNodeOptions {
  /** Default `'vertical'`. */
  orientation?: Orientation;
  /** Columns for `orientation: 'grid'`. Default 1. */
  columns?: number;
  /** Restore the last focused child when focus re-enters. Default `true`. */
  rememberLast?: boolean;
  /** Child (node, id or index) to enter when there is no remembered child. */
  preferredChild?: NodeRef | number | null;
  /** Focus can never leave this container by navigation. */
  trap?: boolean;
  /**
   * Total number of children for a virtualized container. When set, children
   * are addressed by their `index` and may be absent (not mounted); moving to
   * an absent index calls `onRevealIndex` and focus follows as soon as the
   * child with that index registers. Focus belongs to the index, not to the
   * node: re-indexing (recycling) the focused node does not move focus along.
   */
  count?: number;
  /** Virtualized containers: please mount the child at `index` (scroll it into view). */
  onRevealIndex?: (index: number) => void;
  /**
   * Virtualized containers: the currently visible indices. Used when focus
   * enters the container without memory/preference (e.g. moving up into a
   * list): it then lands on the first (or, entering from the end, the last)
   * visible item instead of revealing index 0 / `count - 1`. Without it, the
   * first (last) *mounted* child is used, else index 0.
   */
  visibleRange?: () => IndexRange | null | undefined;
  /**
   * Focus moved to (or into) the child at `index` (the explicit index in
   * virtualized containers, else the position in order). Use it for
   * scroll-into-view; skip scrolling for `reason === 'pointer'` and jump
   * without animation for `'restore'`. Never called with a negative index.
   */
  onChildFocus?: (index: number, child: FocusNode, reason: FocusReason) => void;
  /**
   * Mouse wheel over this container (or a descendant). Return `true` if
   * handled. Bubbles up to the modal boundary; wheel events over nodes outside
   * an open modal are dropped.
   */
  onWheel?: (input: WheelInput) => unknown;
}

export interface FocusScopeOptions extends FocusContainerOptions {
  /** Whether the scope is active (on the scope stack). Default `true`. */
  active?: boolean;
}

/** Fields of a node that can change after creation. */
export interface FocusNodeUpdate {
  disabled?: boolean;
  index?: number | undefined;
}

export interface FocusContainerUpdate extends FocusNodeUpdate {
  orientation?: Orientation;
  columns?: number;
  rememberLast?: boolean;
  preferredChild?: NodeRef | number | null;
  trap?: boolean;
  count?: number | undefined;
  /**
   * Overrides the remembered child position (what `rememberLast` enters next),
   * e.g. a rail scrolled by the pointer while focus was elsewhere. Ignored while
   * focus is inside the container.
   */
  rememberedIndex?: number;
}

export interface FocusNode {
  readonly kind: 'leaf' | 'container';
  readonly id: string | undefined;
  readonly parent: FocusContainer | null;
  readonly index: number | undefined;
  readonly disabled: boolean;
  /** `false` once removed. */
  readonly alive: boolean;
  /** Leaf: is the focused node. Container: contains the focused node. */
  readonly hasFocus: boolean;
  /** The options object passed at creation (callbacks are read from it live). */
  readonly options: FocusNodeOptions;
  /** Focus this node (containers: enter them). Returns `false` if unreachable. */
  focus(reason?: FocusReason): boolean;
  update(patch: FocusNodeUpdate): void;
  /** Unregister this node and its subtree. */
  remove(): void;
}

export interface FocusLeaf extends FocusNode {
  readonly kind: 'leaf';
}

export interface FocusContainer extends FocusNode {
  readonly kind: 'container';
  readonly options: FocusContainerOptions;
  readonly orientation: Orientation;
  readonly count: number | undefined;
  readonly isScope: boolean;
  /** Number of positions: `count` for virtualized containers, else registered children. */
  readonly size: number;
  /** Child at a position (sorted order / virtual index), if registered. */
  childAt(position: number): FocusNode | undefined;
  /** Focus the child at `index`, revealing it first if it is not mounted. */
  focusIndex(index: number, reason?: FocusReason): boolean;
  /** The child order may have changed (e.g. DOM nodes moved); re-sort lazily. */
  invalidateOrder(): void;
  update(patch: FocusContainerUpdate): void;
}

export interface FocusScope extends FocusContainer {
  readonly active: boolean;
  /**
   * Activate (push onto the scope stack and move focus into it, restoring its
   * last focused leaf) or deactivate (pop; focus returns to where it was when
   * the scope was activated). Resolved in a microtask so that a router can
   * swap screens in any order.
   */
  setActive(active: boolean): void;
}

export interface FocusManagerOptions {
  /** Order of siblings without explicit `index`. Default: creation order. */
  compareOrder?: (a: FocusNode, b: FocusNode) => number;
  /** How deferred work (`flush`) is scheduled. Default `queueMicrotask`. */
  schedule?: (callback: () => void) => void;
  /** Orientation of the root scope. Default `'vertical'`. */
  rootOrientation?: Orientation;
  /**
   * Feedback hook (e.g. UI sounds), called after a command took effect:
   * - `move` when `move()` moved focus or requested a reveal; also when an
   *   `onDirection` handler consumed the key *and* focus changed meanwhile
   *   (a handler that only scrolls or adjusts a value reports nothing),
   * - `blocked` when a move hit a real edge – never when nothing is focused
   *   or an open modal is still waiting for its content,
   * - `select` when a select or long-select handler ran (not when a
   *   `canSelect` guard swallowed it or no handler exists),
   * - `back` when a node's `onBack` or the `back()` fallback handled Back
   *   (not when the fallback only swallowed the key).
   * Errors thrown by the listener are caught.
   */
  onNavigate?: (event: NavigateEvent) => void;
}

/** Details of a `move()` call. */
export interface MoveOptions {
  /** The move comes from holding the key (reported in `NavigateEvent.repeat`). */
  readonly repeat?: boolean;
}

/**
 * Result of the fallback passed to `back()`: `true` = handled, `'swallow'` =
 * the key is consumed but nothing happened (no `back` event), anything else
 * = not handled.
 */
export const BACK_SWALLOWED = 'swallow';

/** Return `true` if the action was handled (stops propagation down the stack). */
export type MediaHandler = (action: MediaAction) => unknown;

/** A text edit typed on a physical keyboard (see {@link FocusManager.pushTextInput}). */
export type TextEdit =
  { readonly type: 'insert'; readonly text: string } | { readonly type: 'delete' };

/**
 * Text-input mode: a screen that edits text without a native input (e.g. a
 * search query typed with an on-screen keyboard) receives printable keys,
 * Space and Backspace typed on a physical keyboard, wherever focus is on it.
 */
export interface TextInputHandler {
  /**
   * The node whose layer owns the text (usually the screen's group). The
   * handler only receives input while `owner` is inside the topmost active
   * scope: not while its screen is covered or a modal (menu, dialog) is open.
   */
  readonly owner: FocusNode;
  /** Return `true` if the edit was taken (the key is then consumed). */
  onEdit(edit: TextEdit): unknown;
}

/** A click this soon (ms) after the OK key was released belongs to that key press. */
export const SELECT_KEY_CLICK_GRACE_MS = 100;

export interface FocusManager {
  /** The always-active root scope. */
  readonly root: FocusScope;
  /** The focused leaf (`null` only while nothing focusable exists). */
  readonly focused: Subscribable<FocusLeaf | null>;
  readonly inputMode: Subscribable<InputMode>;

  createLeaf(parent: FocusContainer | null, options?: FocusNodeOptions): FocusLeaf;
  createContainer(parent: FocusContainer | null, options?: FocusContainerOptions): FocusContainer;
  createScope(parent: FocusContainer | null, options?: FocusScopeOptions): FocusScope;
  getById(id: string): FocusNode | undefined;
  /** Topmost active scope (the layer the user is in; `root` if none). */
  activeScope(): FocusScope;

  /** Default reason `'programmatic'`. */
  focus(target: NodeRef, reason?: FocusReason): boolean;
  focusIndex(container: FocusContainer, index: number, reason?: FocusReason): boolean;
  /** D-pad movement. Returns `true` if focus moved, a reveal was requested or a handler consumed it. */
  move(dir: Direction, options?: MoveOptions): boolean;
  /** Runs `onSelect` of the focused leaf or its nearest ancestor that has one. */
  select(): boolean;
  /** Like `select` for `onLongSelect`; `false` if no handler (caller may then fall back to select). */
  longSelect(): boolean;
  /**
   * Offers Back to the focused leaf and its ancestors (up to the modal
   * boundary). If none handles it, `fallback` runs (the app's router back):
   * see {@link BACK_SWALLOWED} for its result.
   */
  back(fallback?: () => unknown): boolean;
  media(action: MediaAction): boolean;
  /**
   * Offers wheel input to `target` (the node under the pointer, else the
   * focused leaf) and its ancestors with `onWheel`, up to the modal boundary.
   * Targets outside an open modal are ignored. If no container on the
   * target's chain listens for the wheel, the focused leaf's chain gets it.
   */
  wheel(target: FocusNode | null, input: WheelInput): boolean;
  /** Routes any input action to `move`/`select`/`back`/`media`. */
  dispatch(action: InputAction): boolean;
  /** Global media-key handler stack; the most recently pushed runs first. */
  pushMediaHandler(handler: MediaHandler): () => void;
  /**
   * Registers a text-input handler (text-input mode); returns `remove()`.
   * The most recently pushed handler whose owner is in the topmost active
   * scope receives the edits.
   */
  pushTextInput(handler: TextInputHandler): () => void;
  /** Is a text-input handler receiving edits right now (input controllers ask before mapping keys)? */
  isTextInputActive(): boolean;
  /** Offers a typed edit to the active text-input handler. `true` if it took it. */
  textInput(edit: TextEdit): boolean;
  setInputMode(mode: InputMode): void;
  /**
   * Input controllers report the OK key state here, so the pointer controller
   * can ignore the `click` a Magic Remote sends for the same OK press.
   */
  setSelectKeyDown(down: boolean): void;
  /** OK key is down, or was released less than `graceMs` (default 100) ago. */
  isSelectKeyActive(graceMs?: number): boolean;
  setOrderComparator(compare: (a: FocusNode, b: FocusNode) => number): void;
  /** Runs deferred focus resolution (scope changes, removals) synchronously. */
  flush(): void;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

/** Result marker: focus will follow once a not-yet-mounted child registers. */
const PENDING = 1;
type EnterResult = LeafImpl | typeof PENDING | null;

const INTENT_NONE = 0;
const INTENT_RESTORE = 1;
const INTENT_ENTER = 2;

let sequence = 0;

abstract class NodeImpl implements FocusNode {
  abstract readonly kind: 'leaf' | 'container';
  readonly seq = ++sequence;
  readonly id: string | undefined;
  disabled: boolean;
  index: number | undefined;
  alive = true;
  /** Leaf: focused. Container: on the focus path. */
  inPath = false;
  /**
   * Index in the parent's `children` array. Always valid as an array index;
   * equals the sorted position while the parent is not `orderDirty`.
   */
  pos = -1;
  /** Scratch mark for path computations. */
  mark = 0;

  constructor(
    readonly manager: ManagerImpl,
    public parent: ContainerImpl | null,
    readonly options: FocusNodeOptions,
  ) {
    this.id = options.id;
    this.disabled = options.disabled === true;
    this.index = options.index;
  }

  get hasFocus(): boolean {
    return this.inPath && this.alive;
  }

  focus(reason?: FocusReason): boolean {
    return this.manager.focus(this, reason);
  }

  update(patch: FocusNodeUpdate): void {
    this.manager.updateNode(this, patch);
  }

  remove(): void {
    this.manager.removeNode(this);
  }
}

class LeafImpl extends NodeImpl implements FocusLeaf {
  readonly kind = 'leaf' as const;
}

class ContainerImpl extends NodeImpl implements FocusScope {
  readonly kind = 'container' as const;
  declare readonly options: FocusScopeOptions;
  orientation: Orientation;
  columns: number;
  rememberLast: boolean;
  preferred: NodeRef | number | null;
  trap: boolean;
  count: number | undefined;
  readonly isScope: boolean;
  active: boolean;

  children: NodeImpl[] = [];
  orderDirty = false;
  /** index → child, for virtualized containers. */
  byIndex: Map<number, NodeImpl> | null = null;
  /** Child on the current focus path. */
  activeChild: NodeImpl | null = null;
  lastChild: NodeImpl | null = null;
  lastIndex = -1;
  /** Scopes: focused leaf before activation, restored on deactivation. */
  returnFocus: LeafImpl | null = null;
  /** Scopes: last focused leaf inside. */
  lastLeaf: LeafImpl | null = null;

  constructor(
    manager: ManagerImpl,
    parent: ContainerImpl | null,
    options: FocusScopeOptions,
    isScope: boolean,
  ) {
    super(manager, parent, options);
    this.orientation = options.orientation ?? 'vertical';
    this.columns = Math.max(1, options.columns ?? 1);
    this.rememberLast = options.rememberLast !== false;
    this.preferred = options.preferredChild ?? null;
    this.isScope = isScope;
    this.trap = options.trap ?? isScope;
    this.count = options.count;
    if (this.count !== undefined) this.byIndex = new Map();
    // Scopes start inactive; the manager activates them (root: always active).
    this.active = !isScope;
  }

  get size(): number {
    if (this.count !== undefined) return this.count;
    return this.children.length;
  }

  childAt(position: number): NodeImpl | undefined {
    if (this.byIndex) return this.byIndex.get(position);
    this.manager.ensureSorted(this);
    return this.children[position];
  }

  focusIndex(index: number, reason?: FocusReason): boolean {
    return this.manager.focusIndex(this, index, reason);
  }

  invalidateOrder(): void {
    this.orderDirty = true;
  }

  override update(patch: FocusContainerUpdate): void {
    this.manager.updateNode(this, patch);
  }

  setActive(active: boolean): void {
    this.manager.setScopeActive(this, active);
  }
}

function impl(node: FocusNode): NodeImpl {
  if (node instanceof NodeImpl) return node;
  throw new Error('@cleanfin/focus: foreign focus node');
}

function containerImpl(node: FocusNode): ContainerImpl {
  if (node instanceof ContainerImpl) return node;
  throw new Error('@cleanfin/focus: expected a focus container');
}

function resolveOverride(value: NeighborOverride): NodeRef | null | undefined {
  return typeof value === 'function' ? value() : value;
}

function isDirection(action: InputAction): action is Direction {
  return action === 'up' || action === 'down' || action === 'left' || action === 'right';
}

function clampIndex(index: number, size: number): number {
  return Math.max(0, Math.min(Math.floor(index), size - 1));
}

const defaultSchedule = (callback: () => void): void => {
  queueMicrotask(callback);
};

class ManagerImpl implements FocusManager {
  readonly root: ContainerImpl;
  private readonly focusedStore = createStore<FocusLeaf | null>(null);
  private readonly modeStore = createStore<InputMode>('keys');
  readonly focused: Subscribable<FocusLeaf | null> = this.focusedStore;
  readonly inputMode: Subscribable<InputMode> = this.modeStore;

  private compareOrder: (a: FocusNode, b: FocusNode) => number;
  private readonly schedule: (callback: () => void) => void;
  private readonly onNavigate: ((event: NavigateEvent) => void) | undefined;
  private readonly ids = new Map<string, NodeImpl>();
  /** Earlier holders of duplicated ids (rare; only populated on duplicates). */
  private readonly shadowedIds = new Map<string, NodeImpl[]>();
  private readonly stack: ContainerImpl[] = [];
  private readonly mediaHandlers: MediaHandler[] = [];
  private readonly textHandlers: TextInputHandler[] = [];

  private focusedLeaf: LeafImpl | null = null;
  private gen = 0;

  // Cached effective scope stack (scopes whose ancestor scopes are all active).
  private scopesValid = false;
  private cachedTop: ContainerImpl;
  private cachedModal: ContainerImpl;

  // Pending virtual reveal: focus goes to `pendContainer[pendIndex]` once registered.
  // Hard (user navigation, `focusIndex`): further moves continue from the
  // pending index. Soft (focus repair / recycling): remembered only; any user
  // navigation discards it.
  private pendContainer: ContainerImpl | null = null;
  private pendIndex = -1;
  private pendDir: Direction | null = null;
  private pendRect: Rect | null = null;
  private pendSoft = false;
  private pendReason: FocusReason = 'navigation';
  // Container that should receive focus as soon as it has focusable content.
  private pendEnter: ContainerImpl | null = null;

  // Deferred resolution (scope changes, removal of the focused node).
  private intent = INTENT_NONE;
  private intentScope: ContainerImpl | null = null;
  private restoreTarget: LeafImpl | null = null;
  private lostParent: ContainerImpl | null = null;
  private lostPos = 0;
  private lostRemoved = false;
  private flushQueued = false;
  private readonly runFlush = (): void => {
    if (this.flushQueued) this.flush();
  };

  /** Reason used for reveals/commits of the running command. */
  private reason: FocusReason = 'restore';
  /** Focus repair: only mounted children qualify, nothing is revealed. */
  private mountedOnly = false;

  // OK key state shared between the input and pointer controllers.
  private selectKeyDown = false;
  private selectKeyReleasedAt = -Infinity;

  // Lazily measured origin rect for the current navigation.
  private originLeaf: LeafImpl | null = null;
  private originRect: Rect | null = null;
  private originMeasured = false;
  // Scratch buffers for geometric search (reused, no per-move allocation).
  private readonly scratchNodes: NodeImpl[] = [];
  private readonly scratchRects: (Rect | null)[] = [];

  constructor(options: FocusManagerOptions) {
    this.compareOrder = options.compareOrder ?? ((a, b) => impl(a).seq - impl(b).seq);
    this.schedule = options.schedule ?? defaultSchedule;
    this.onNavigate = options.onNavigate;
    this.root = new ContainerImpl(
      this,
      null,
      { orientation: options.rootOrientation ?? 'vertical', trap: true },
      true,
    );
    this.root.active = true;
    this.stack.push(this.root);
    this.cachedTop = this.root;
    this.cachedModal = this.root;
  }

  // ---- registration -------------------------------------------------------

  createLeaf(parent: FocusContainer | null, options: FocusNodeOptions = {}): FocusLeaf {
    const p = this.parentOf(parent);
    const node = new LeafImpl(this, p, options);
    this.attach(node, p);
    return node;
  }

  createContainer(
    parent: FocusContainer | null,
    options: FocusContainerOptions = {},
  ): FocusContainer {
    const p = this.parentOf(parent);
    const node = new ContainerImpl(this, p, options, false);
    this.attach(node, p);
    return node;
  }

  createScope(parent: FocusContainer | null, options: FocusScopeOptions = {}): FocusScope {
    const p = this.parentOf(parent);
    const node = new ContainerImpl(this, p, options, true);
    this.attach(node, p);
    if (options.active !== false) this.setScopeActive(node, true);
    return node;
  }

  getById(id: string): FocusNode | undefined {
    const current = this.ids.get(id);
    const shadowed = this.shadowedIds.get(id);
    if (!current || !shadowed || this.inActiveScopes(current)) return current;
    // A screen that is leaving (or covered) may still hold the same id as the
    // one on top: resolve to the newest holder that can actually take focus.
    for (let i = shadowed.length - 1; i >= 0; i--) {
      const node = shadowed[i];
      if (node && this.inActiveScopes(node)) return node;
    }
    return current;
  }

  /** No inactive scope above `node` (its screen/layer is the active one or a parent of it). */
  private inActiveScopes(node: NodeImpl): boolean {
    for (let n: NodeImpl | null = node; n; n = n.parent) {
      if (n instanceof ContainerImpl && n.isScope && !n.active) return false;
    }
    return node.alive;
  }

  activeScope(): FocusScope {
    return this.topScope();
  }

  private parentOf(parent: FocusContainer | null): ContainerImpl {
    const p = containerImpl(parent ?? this.root);
    if (!p.alive) throw new Error('@cleanfin/focus: parent node has been removed');
    return p;
  }

  private attach(node: NodeImpl, parent: ContainerImpl): void {
    if (node.id !== undefined) this.registerId(node.id, node);
    node.pos = parent.children.length;
    parent.children.push(node);
    parent.orderDirty = true;
    if (parent.byIndex) {
      if (node.index !== undefined) parent.byIndex.set(node.index, node);
      else if (DEV && !(node instanceof ContainerImpl && node.isScope)) {
        devWarn(
          `a child of a virtualized container (count = ${parent.count ?? 0}) has no \`index\`; it is unreachable by navigation.`,
        );
      }
    }
    this.onRegistered(node);
  }

  private registerId(id: string, node: NodeImpl): void {
    const previous = this.ids.get(id);
    if (previous) {
      if (DEV) {
        // Checked once registration and scope changes have settled: the same
        // id on a leaving/covered screen and on the new top screen is expected.
        queueMicrotask(() => {
          if (
            previous.alive &&
            node.alive &&
            this.inActiveScopes(previous) &&
            this.inActiveScopes(node)
          ) {
            devWarn(
              `duplicate id "${id}": the most recently registered node wins until it is removed.`,
            );
          }
        });
      }
      let list = this.shadowedIds.get(id);
      if (!list) this.shadowedIds.set(id, (list = []));
      list.push(previous);
    }
    this.ids.set(id, node);
  }

  private unregisterId(id: string, node: NodeImpl): void {
    const list = this.shadowedIds.get(id);
    if (this.ids.get(id) === node) {
      const next = list?.pop();
      if (next) this.ids.set(id, next);
      else this.ids.delete(id);
    } else if (list) {
      const at = list.indexOf(node);
      if (at >= 0) list.splice(at, 1);
    }
    if (list?.length === 0) this.shadowedIds.delete(id);
  }

  private onRegistered(node: NodeImpl): void {
    const parent = node.parent;
    if (
      parent !== null &&
      parent === this.pendContainer &&
      node.index === this.pendIndex &&
      parent.byIndex?.get(this.pendIndex) === node
    ) {
      this.pendContainer = null;
      if (node instanceof LeafImpl) {
        if (this.canFocus(node) && this.reachable(node)) this.commit(node, this.pendReason);
      } else {
        this.pendEnter = containerImpl(node);
        this.queueFlush();
      }
      return;
    }
    if (this.focusedLeaf === null || this.intent !== INTENT_NONE || this.pendEnter !== null) {
      this.queueFlush();
    }
  }

  // ---- updates & removal --------------------------------------------------

  updateNode(node: NodeImpl, patch: FocusContainerUpdate): void {
    if (!node.alive) return;
    const parent = node.parent;
    if ('index' in patch && patch.index !== node.index) {
      const oldIndex = node.index;
      const virtual = parent?.byIndex ?? null;
      if (virtual && oldIndex !== undefined && virtual.get(oldIndex) === node) {
        virtual.delete(oldIndex);
      }
      node.index = patch.index;
      if (parent) {
        parent.orderDirty = true;
        if (virtual && node.index !== undefined) virtual.set(node.index, node);
        if (virtual && oldIndex !== undefined && node.options.keyed === true) {
          // Keyed: the node itself moved; focus and memory move with it.
          if (parent.lastChild === node && node.index !== undefined) {
            parent.lastIndex = node.index;
          }
        } else if (virtual && oldIndex !== undefined) {
          // Focus (and memory) belong to the index, not to the recycled node.
          if (parent.lastChild === node) parent.lastChild = null;
          if (node.inPath) {
            parent.activeChild = null;
            this.markLost(parent, oldIndex, true);
            this.softReveal(parent, oldIndex, false);
          }
        }
      }
      this.onRegistered(node);
    }
    if (node instanceof ContainerImpl) {
      if (patch.orientation !== undefined) node.orientation = patch.orientation;
      if (patch.columns !== undefined) node.columns = Math.max(1, patch.columns);
      if (patch.rememberLast !== undefined) node.rememberLast = patch.rememberLast;
      if ('preferredChild' in patch) node.preferred = patch.preferredChild ?? null;
      if (patch.rememberedIndex !== undefined && !node.inPath) {
        const position = Math.floor(patch.rememberedIndex);
        if (position >= 0) {
          node.lastIndex = position;
          node.lastChild = node.byIndex ? (node.byIndex.get(position) ?? null) : null;
        }
      }
      if (patch.trap !== undefined && patch.trap !== node.trap) {
        node.trap = patch.trap;
        this.scopesValid = false;
      }
      if ('count' in patch && patch.count !== node.count) {
        node.count = patch.count;
        if (node.count === undefined) {
          node.byIndex = null;
        } else {
          node.byIndex = new Map();
          for (const child of node.children) {
            if (child.index !== undefined) node.byIndex.set(child.index, child);
          }
        }
        node.orderDirty = true;
        if (
          this.pendContainer === node &&
          (node.count === undefined || this.pendIndex >= node.count)
        ) {
          this.pendContainer = null;
        }
      }
    }
    if (patch.disabled !== undefined && patch.disabled !== node.disabled) {
      node.disabled = patch.disabled;
      if (node.disabled && node.inPath && parent) {
        this.markLost(parent, this.positionOf(node), false);
      } else if (!node.disabled && this.focusedLeaf === null) {
        this.queueFlush();
      }
    }
  }

  removeNode(node: NodeImpl): void {
    if (!node.alive) return;
    if (node instanceof ContainerImpl) {
      // Deactivate first: scopes returning into this one are re-pointed
      // before its leaves are forgotten.
      if (node.isScope && node.active) this.setScopeActive(node, false);
      const children = node.children.slice();
      for (const child of children) this.removeNode(child);
    }
    const parent = node.parent;
    const hadFocus = node.inPath;
    // Only the focused path needs its position (to find the replacement).
    const position = hadFocus && parent ? this.positionOf(node) : -1;
    if (parent) {
      // Removing from a sorted list keeps it sorted: only shift positions.
      const list = parent.children;
      const at = list[node.pos] === node ? node.pos : list.indexOf(node);
      if (at >= 0) {
        list.splice(at, 1);
        for (let i = at; i < list.length; i++) {
          const next = list[i];
          if (next) next.pos = i;
        }
      }
      if (parent.byIndex && node.index !== undefined && parent.byIndex.get(node.index) === node) {
        parent.byIndex.delete(node.index);
      }
      if (parent.lastChild === node) parent.lastChild = null;
      if (parent.activeChild === node) parent.activeChild = null;
    }
    node.alive = false;
    if (node.id !== undefined) this.unregisterId(node.id, node);
    if (node instanceof LeafImpl) this.forgetLeaf(node);
    if (this.pendEnter === node) this.pendEnter = null;
    if (this.pendContainer === node) this.pendContainer = null;
    if (hadFocus && parent) {
      this.markLost(parent, position, true);
      if (parent.byIndex && node.index !== undefined) this.softReveal(parent, node.index, false);
    }
  }

  /** Drops references to a removed leaf from scope memories (no retention of dead nodes). */
  private forgetLeaf(leaf: LeafImpl): void {
    for (let c = leaf.parent; c; c = c.parent) {
      if (c.lastLeaf === leaf) c.lastLeaf = null;
    }
    for (const scope of this.stack) {
      if (scope.returnFocus === leaf) scope.returnFocus = null;
    }
  }

  /** Records where focus was lost; resolved in `flush`. */
  private markLost(parent: ContainerImpl, position: number, removed: boolean): void {
    this.lostParent = parent;
    this.lostPos = position;
    this.lostRemoved = removed;
    this.queueFlush();
  }

  // ---- scopes -------------------------------------------------------------

  setScopeActive(scope: ContainerImpl, active: boolean): void {
    if (!scope.isScope || scope === this.root || scope.active === active) return;
    this.scopesValid = false;
    if (active) {
      if (!scope.alive) return;
      scope.active = true;
      this.stack.push(scope);
      scope.returnFocus = this.focusedLeaf;
      this.intent = INTENT_ENTER;
      this.intentScope = scope;
      this.queueFlush();
      return;
    }
    scope.active = false;
    const at = this.stack.indexOf(scope);
    if (at >= 0) this.stack.splice(at, 1);
    if (this.intentScope === scope) {
      this.intentScope = null;
      if (this.intent === INTENT_ENTER) this.intent = INTENT_NONE;
    }
    // Scopes opened from inside this one (siblings closed out of order) now
    // return to where this scope would have returned.
    const fallback = scope.returnFocus;
    for (const other of this.stack) {
      if (other.returnFocus && this.isInside(other.returnFocus, scope)) {
        other.returnFocus = fallback;
      }
    }
    if (this.restoreTarget && this.isInside(this.restoreTarget, scope)) {
      this.restoreTarget = fallback;
    }
    const leaf = this.focusedLeaf;
    if (leaf !== null && this.isInside(leaf, scope) && this.intent !== INTENT_ENTER) {
      this.intent = INTENT_RESTORE;
      this.restoreTarget = fallback;
      this.queueFlush();
    }
    scope.returnFocus = null;
  }

  /** A scope counts only if it and all its ancestor scopes are active. */
  private effective(scope: ContainerImpl): boolean {
    for (let n: ContainerImpl | null = scope; n; n = n.parent) {
      if (!n.alive || (n.isScope && !n.active)) return false;
    }
    return true;
  }

  private refreshScopes(): void {
    this.scopesValid = true;
    let top: ContainerImpl | null = null;
    let modal: ContainerImpl | null = null;
    for (let i = this.stack.length - 1; i > 0 && modal === null; i--) {
      const scope = this.stack[i];
      if (!scope || !this.effective(scope)) continue;
      top ??= scope;
      if (scope.trap) modal = scope;
    }
    this.cachedTop = top ?? this.root;
    this.cachedModal = modal ?? this.root;
  }

  private topScope(): ContainerImpl {
    if (!this.scopesValid) this.refreshScopes();
    return this.cachedTop;
  }

  /** Topmost effective trapping scope: nothing outside it can receive focus. */
  private modalRoot(): ContainerImpl {
    if (!this.scopesValid) this.refreshScopes();
    return this.cachedModal;
  }

  // ---- pending reveals ----------------------------------------------------

  private setPending(
    c: ContainerImpl,
    index: number,
    dir: Direction | null,
    soft: boolean,
    reason: FocusReason,
  ): void {
    this.pendContainer = c;
    this.pendIndex = index;
    this.pendDir = dir;
    this.pendRect = dir !== null ? this.getOriginRect() : null;
    this.pendSoft = soft;
    this.pendReason = reason;
    this.pendEnter = null;
  }

  private clearPending(): void {
    this.pendContainer = null;
    this.pendEnter = null;
  }

  private hasHardPending(): boolean {
    return (this.pendContainer !== null || this.pendEnter !== null) && !this.pendSoft;
  }

  /**
   * Remember that focus belongs at `c[index]` (it was lost there) without
   * moving anything: when that index registers again, focus returns – unless
   * the user navigated in the meantime. A hard pending reveal takes priority.
   */
  private softReveal(c: ContainerImpl, index: number, reveal: boolean): void {
    if (this.hasHardPending()) return;
    if (!(this.pendContainer === c && this.pendIndex === index && this.pendSoft)) {
      this.setPending(c, index, null, true, 'restore');
    }
    if (reveal) c.options.onRevealIndex?.(index);
  }

  // ---- deferred resolution ------------------------------------------------

  private queueFlush(): void {
    if (this.flushQueued) return;
    this.flushQueued = true;
    this.schedule(this.runFlush);
  }

  flush(): void {
    this.flushQueued = false;
    const savedReason = this.reason;

    if (this.pendEnter) {
      const target = this.pendEnter;
      if (!target.alive || !this.reachable(target)) {
        this.pendEnter = null;
      } else {
        this.reason = this.pendReason;
        this.setOrigin(null, this.pendRect);
        const result = this.enter(target, this.pendDir);
        if (result instanceof LeafImpl) {
          this.clearPending();
          this.commit(result, this.pendReason);
        }
        // null: nothing focusable inside yet – keep waiting for registrations.
      }
    }

    this.reason = 'restore';
    const intent = this.intent;
    this.intent = INTENT_NONE;
    if (intent === INTENT_ENTER) {
      const scope = this.intentScope;
      this.intentScope = null;
      if (scope?.active && scope.alive && this.reachable(scope)) {
        const result = this.enterScope(scope);
        if (result === null || result === PENDING) {
          // Nothing focusable (mounted) yet: retry on the next registration.
          // Repairs below do not cancel this; only user navigation does.
          this.intent = INTENT_ENTER;
          this.intentScope = scope;
        }
      }
    } else if (intent === INTENT_RESTORE) {
      const target = this.restoreTarget;
      this.restoreTarget = null;
      if (target && this.canFocus(target) && this.reachable(target)) {
        this.clearPending();
        this.commit(target, 'restore');
      } else {
        this.enterScope(this.topScope());
      }
    }

    // Focus must never be lost: repair an invalid focused leaf with a
    // *mounted* replacement right away. A pending virtual reveal survives the
    // repair and still takes focus when it mounts.
    const leaf = this.focusedLeaf;
    const invalid = leaf === null || !this.canFocus(leaf) || !this.reachable(leaf);
    if (invalid || this.lostParent !== null) {
      this.mountedOnly = true;
      const lost = this.lostParent;
      let ok = lost !== null && this.resolveLost(lost, this.lostPos, this.lostRemoved);
      if (!ok && invalid) {
        ok =
          this.enterScope(this.topScope()) instanceof LeafImpl ||
          this.enterScope(this.modalRoot()) instanceof LeafImpl;
      }
      this.mountedOnly = false;
      // Keep a live (but unreachable) leaf while a scope waits for content.
      if (!ok && invalid && !(leaf?.alive === true && this.intent === INTENT_ENTER)) {
        this.clearFocus();
      }
    }
    this.lostParent = null;
    this.reason = savedReason;
  }

  private clearFocus(): void {
    for (let n: NodeImpl | null = this.focusedLeaf; n; n = n.parent) {
      if (!n.inPath) continue;
      n.inPath = false;
      if (n.alive) n.options.onBlur?.();
      if (n instanceof ContainerImpl) n.activeChild = null;
    }
    this.focusedLeaf = null;
    this.focusedStore.set(null);
  }

  /** Focus the scope's last leaf, else enter it (committing a found leaf). */
  private enterScope(scope: ContainerImpl): EnterResult {
    const last = scope.lastLeaf;
    if (last && this.canFocus(last) && this.reachable(last)) {
      if (!this.mountedOnly) this.clearPending();
      this.commit(last, 'restore');
      return last;
    }
    if (!this.reachable(scope)) return null;
    this.setOrigin(null, null);
    const result = this.enter(scope, null);
    if (result instanceof LeafImpl) {
      if (!this.mountedOnly) this.clearPending();
      this.commit(result, 'restore');
    }
    return result;
  }

  /** Repair after the focused node was lost: nearest mounted sibling, else up the tree. */
  private resolveLost(start: ContainerImpl, startPos: number, startRemoved: boolean): boolean {
    let parent: ContainerImpl | null = start;
    let position = startPos;
    let removed = startRemoved;
    const boundary = this.modalRoot();
    this.setOrigin(null, null);
    while (parent) {
      if (parent.alive && this.reachable(parent)) {
        const result = this.nearestSibling(parent, position, removed);
        if (result instanceof LeafImpl) {
          this.commit(result, 'restore');
          return true;
        }
      }
      if (parent === boundary || parent.trap) break;
      position = this.positionOf(parent);
      removed = false;
      parent = parent.parent;
    }
    return false;
  }

  /** Next focusable (mounted) child at/after the anchor, else before it. */
  private nearestSibling(parent: ContainerImpl, position: number, removed: boolean): EnterResult {
    const forwardStart = removed ? position : position + 1;
    this.ensureSorted(parent);
    const list = parent.children;
    if (parent.byIndex) {
      for (const child of list) {
        if (child.index !== undefined && child.index >= forwardStart) {
          const r = this.enter(child, null);
          if (r) return r;
        }
      }
      for (let i = list.length - 1; i >= 0; i--) {
        const child = list[i];
        if (child?.index !== undefined && child.index < forwardStart) {
          const r = this.enter(child, null);
          if (r) return r;
        }
      }
      // Nothing mounted (e.g. the items are being refetched): ask for the
      // index and go up meanwhile; focus comes back when it mounts.
      const count = parent.count ?? 0;
      if (count > 0 && position >= 0) this.softReveal(parent, clampIndex(position, count), true);
      return null;
    }
    for (let i = Math.max(0, forwardStart); i < list.length; i++) {
      const child = list[i];
      const r = child ? this.enter(child, null) : null;
      if (r) return r;
    }
    for (let i = Math.min(position - 1, list.length - 1); i >= 0; i--) {
      const child = list[i];
      const r = child ? this.enter(child, null) : null;
      if (r) return r;
    }
    return null;
  }

  // ---- queries ------------------------------------------------------------

  ensureSorted(container: ContainerImpl): void {
    if (!container.orderDirty) return;
    container.orderDirty = false;
    const compare = this.compareOrder;
    const list = container.children;
    list.sort((a, b) => {
      if (a.index !== undefined && b.index !== undefined && a.index !== b.index) {
        return a.index - b.index;
      }
      return compare(a, b) || a.seq - b.seq;
    });
    list.forEach((child, i) => {
      child.pos = i;
    });
  }

  /** Position in the parent (virtual: the index, may be -1 if none). */
  private positionOf(node: NodeImpl): number {
    const parent = node.parent;
    if (!parent) return 0;
    if (parent.byIndex) return node.index ?? -1;
    this.ensureSorted(parent);
    return node.pos;
  }

  /** Can this node (or something inside it) take focus, ignoring ancestors? */
  private canFocus(node: NodeImpl): boolean {
    if (!node.alive || node.disabled) return false;
    if (node instanceof LeafImpl) return true;
    const c = containerImpl(node);
    if (c.isScope && !c.active) return false;
    if (c.byIndex && !this.mountedOnly) return (c.count ?? 0) > 0;
    for (const child of c.children) if (this.canFocus(child)) return true;
    return false;
  }

  /** Are all ancestors enabled/active, and is the node inside the modal root? */
  private reachable(node: NodeImpl): boolean {
    const boundary = this.modalRoot();
    for (let n: NodeImpl | null = node; n; n = n.parent) {
      if (!n.alive || n.disabled) return false;
      if (n instanceof ContainerImpl && n.isScope && !n.active) return false;
      if (n === boundary) return true;
    }
    return false;
  }

  private isInside(node: NodeImpl, ancestor: ContainerImpl): boolean {
    for (let n: NodeImpl | null = node; n; n = n.parent) if (n === ancestor) return true;
    return false;
  }

  private resolveRef(ref: NodeRef | null | undefined): NodeImpl | null {
    if (ref === null || ref === undefined) return null;
    if (typeof ref === 'string') {
      const node = this.getById(ref);
      return node ? impl(node) : null;
    }
    return ref instanceof NodeImpl && ref.manager === this ? ref : null;
  }

  // ---- origin rect (lazy, measured at most once per navigation) ------------

  private setOrigin(leaf: LeafImpl | null, rect: Rect | null): void {
    this.originLeaf = leaf;
    this.originRect = rect;
    this.originMeasured = leaf === null;
  }

  private getOriginRect(): Rect | null {
    if (!this.originMeasured) {
      this.originMeasured = true;
      this.originRect = this.originLeaf?.options.getRect?.() ?? null;
    }
    return this.originRect;
  }

  // ---- entering -----------------------------------------------------------

  /** Leaf that receives focus when entering `node`, PENDING, or null if nothing. */
  private enter(node: NodeImpl, dir: Direction | null): EnterResult {
    if (!this.canFocus(node)) return null;
    if (node instanceof LeafImpl) return node;
    const c = containerImpl(node);

    if (c.rememberLast) {
      const last = c.lastChild;
      if (last && last.alive && last.parent === c) {
        const r = this.enter(last, dir);
        if (r) return r;
      } else if (c.lastIndex >= 0 && c.size > 0) {
        const r = this.enterPosition(c, Math.min(c.lastIndex, c.size - 1), dir);
        if (r) return r;
      }
    }

    const preferred = c.preferred;
    if (typeof preferred === 'number') {
      if (preferred >= 0 && preferred < c.size) {
        const r = this.enterPosition(c, preferred, dir);
        if (r) return r;
      }
    } else if (preferred !== null) {
      const target = this.resolveRef(preferred);
      if (target && target !== c && this.isInside(target, c)) {
        const r = this.enter(target, dir);
        if (r) return r;
      }
    }

    if (dir !== null && this.crossesAxis(c, dir)) {
      const origin = this.getOriginRect();
      if (origin) {
        const best = this.nearestChild(c, origin, dir, null, false);
        if (best) {
          const r = this.enter(best, dir);
          if (r) return r;
        }
      }
    }

    // Edge: entering a row moving left starts at its end, otherwise at its start.
    const fromEnd =
      dir !== null &&
      ((dir === 'left' && c.orientation !== 'vertical') ||
        (dir === 'up' && c.orientation !== 'horizontal'));
    const size = c.size;
    if (c.byIndex) {
      if (size === 0) return null;
      // Never jump to `count - 1` (or 0) far away: the visible items first.
      const range = c.options.visibleRange?.();
      if (range) {
        const r = this.enterPosition(c, clampIndex(fromEnd ? range.last : range.first, size), dir);
        if (r) return r;
      }
    }
    this.ensureSorted(c);
    const list = c.children;
    if (fromEnd) {
      for (let i = list.length - 1; i >= 0; i--) {
        const child = list[i];
        const r = child && this.inRange(c, child) ? this.enter(child, dir) : null;
        if (r) return r;
      }
    } else {
      for (const child of list) {
        const r = this.inRange(c, child) ? this.enter(child, dir) : null;
        if (r) return r;
      }
    }
    return c.byIndex ? this.enterPosition(c, 0, dir) : null;
  }

  /** Children of virtual containers count only with an index in range. */
  private inRange(c: ContainerImpl, child: NodeImpl): boolean {
    if (!c.byIndex) return true;
    return child.index !== undefined && child.index >= 0 && child.index < c.size;
  }

  /** Whether entering `c` in `dir` should pick a child geometrically. */
  private crossesAxis(c: ContainerImpl, dir: Direction): boolean {
    switch (c.orientation) {
      case 'horizontal':
        return dir === 'up' || dir === 'down';
      case 'vertical':
        return dir === 'left' || dir === 'right';
      default:
        return true;
    }
  }

  private enterPosition(c: ContainerImpl, position: number, dir: Direction | null): EnterResult {
    const child = c.childAt(position);
    if (child) return this.enter(child, dir);
    if (c.byIndex) return this.requestIndex(c, position, dir);
    return null;
  }

  private requestIndex(c: ContainerImpl, index: number, dir: Direction | null): EnterResult {
    if (this.mountedOnly) return null;
    // Reveals of user/app commands are hard; those of scope entry/restore soft.
    this.setPending(c, index, dir, this.reason === 'restore', this.reason);
    c.options.onRevealIndex?.(index);
    return PENDING;
  }

  /** Geometric nearest focusable child of `c` (reads all rects first, in one pass). */
  private nearestChild(
    c: ContainerImpl,
    origin: Rect,
    dir: Direction,
    exclude: NodeImpl | null,
    strict: boolean,
  ): NodeImpl | null {
    const nodes = this.scratchNodes;
    const rects = this.scratchRects;
    let n = 0;
    for (const child of c.children) {
      if (child === exclude || !this.canFocus(child)) continue;
      const getRect = child.options.getRect;
      if (!getRect) continue;
      nodes[n] = child;
      rects[n] = getRect();
      n++;
    }
    const best = pickNearest(origin, rects, n, dir, strict);
    const result = best >= 0 ? (nodes[best] ?? null) : null;
    nodes.length = 0;
    rects.length = 0;
    return result;
  }

  // ---- commit -------------------------------------------------------------

  /** Moves the focus path to `leaf`. Does not touch pending reveals or intents. */
  private commit(leaf: LeafImpl, reason: FocusReason): void {
    this.lostParent = null;
    const prev = this.focusedLeaf;

    const gen = ++this.gen;
    for (let n: NodeImpl | null = leaf; n; n = n.parent) n.mark = gen;

    // Blur the old path up to (excluding) the common ancestor.
    for (let n: NodeImpl | null = prev; n && n.mark !== gen; n = n.parent) {
      if (!n.inPath) continue;
      n.inPath = false;
      if (n instanceof ContainerImpl) n.activeChild = null;
      if (n.alive) n.options.onBlur?.();
    }

    this.focusedLeaf = leaf;
    if (!leaf.inPath) {
      leaf.inPath = true;
      leaf.options.onFocus?.(reason);
    }

    let child: NodeImpl = leaf;
    for (let c: ContainerImpl | null = leaf.parent; c; child = c, c = c.parent) {
      const entered = !c.inPath;
      if (c.isScope) c.lastLeaf = leaf;
      if (entered) {
        c.inPath = true;
        c.options.onFocus?.(reason);
      }
      if (entered || c.activeChild !== child) {
        c.activeChild = child;
        c.lastChild = child;
        const position = this.positionOf(child);
        if (position >= 0) {
          c.lastIndex = position;
          c.options.onChildFocus?.(position, child, reason);
        }
      }
    }
    this.focusedStore.set(leaf);
  }

  /** Commit caused by a user/app command: supersedes pending reveals and scope entry. */
  private navigate(leaf: LeafImpl, reason: FocusReason): void {
    this.clearPending();
    this.commit(leaf, reason);
  }

  private dropEnterIntent(): void {
    if (this.intent === INTENT_ENTER) {
      this.intent = INTENT_NONE;
      this.intentScope = null;
    }
  }

  // ---- public commands ------------------------------------------------------

  focus(target: NodeRef, reason: FocusReason = 'programmatic'): boolean {
    if (this.flushQueued) this.flush();
    const node = this.resolveRef(target);
    if (!node || !this.reachable(node)) return false;
    if (node === this.focusedLeaf) {
      this.clearPending();
      return true;
    }
    this.setOrigin(null, null);
    this.reason = reason;
    const result = this.enter(node, null);
    this.reason = 'restore';
    if (result instanceof LeafImpl) this.navigate(result, reason);
    if (result === null) return false;
    this.dropEnterIntent();
    return true;
  }

  focusIndex(
    container: FocusContainer,
    index: number,
    reason: FocusReason = 'programmatic',
  ): boolean {
    if (this.flushQueued) this.flush();
    const c = containerImpl(container);
    if (!c.alive || !this.reachable(c) || index < 0 || index >= c.size) return false;
    this.setOrigin(null, null);
    this.reason = reason;
    const result = this.enterPosition(c, index, null);
    this.reason = 'restore';
    if (result instanceof LeafImpl) this.navigate(result, reason);
    if (result === null) return false;
    this.dropEnterIntent();
    return true;
  }

  move(dir: Direction, options?: MoveOptions): boolean {
    if (this.flushQueued) this.flush();
    const leaf = this.focusedLeaf;
    if (!leaf?.alive) return false;
    const boundary = this.modalRoot();
    // A modal is waiting for its content: nothing to navigate yet.
    if (!this.isInside(leaf, boundary)) return false;
    const repeat = options?.repeat === true;

    // Handlers of the visibly focused leaf apply, also during a pending reveal.
    for (let n: NodeImpl | null = leaf; n; n = n.parent) {
      if (n.options.onDirection?.(dir) === true) {
        // Consumed: feedback only if the handler moved focus itself (e.g.
        // "left at the row start → keyboard"); scrubbing or scrolling a
        // text in place stays silent.
        if (this.focusedLeaf !== leaf) this.emit('move', repeat, dir);
        return true;
      }
      if (n === boundary) break;
    }

    this.reason = 'navigation';
    const moved = this.navigateFrom(leaf, dir, boundary);
    this.reason = 'restore';
    if (moved) this.dropEnterIntent();
    this.emit(moved ? 'move' : 'blocked', repeat, dir);
    return moved;
  }

  private emit(type: NavigateKind, repeat: boolean, direction?: Direction): void {
    const listener = this.onNavigate;
    if (!listener) return;
    const event: NavigateEvent = {
      type,
      inputMode: this.modeStore.get(),
      repeat,
      ...(direction ? { direction } : {}),
    };
    try {
      listener(event);
    } catch (error) {
      if (DEV) devWarn(`onNavigate threw: ${String(error)}`);
    }
  }

  private navigateFrom(leaf: LeafImpl, dir: Direction, boundary: ContainerImpl): boolean {
    const pending = this.pendContainer;
    const hard = pending !== null && !this.pendSoft && pending.alive;
    if (!hard && this.pendSoft) this.clearPending(); // user navigation wins
    let child: NodeImpl | null;
    let container: ContainerImpl | null;
    let position: number;

    if (hard) {
      const override = this.followNeighbor(leaf, dir);
      if (override !== undefined) return override;
      // Keep counting from the pending index, so holding a key never stalls.
      child = null;
      container = pending;
      position = this.pendIndex;
      this.setOrigin(null, this.pendRect);
    } else {
      child = leaf;
      container = leaf.parent;
      position = -1;
      this.setOrigin(leaf, null);
    }

    while (container) {
      if (child) {
        const override = this.followNeighbor(child, dir);
        if (override !== undefined) return override;
        position = this.positionOf(child);
      }
      if (this.stepIn(container, position, child, dir)) return true;
      if (container === boundary || container.trap) return false;
      child = container;
      container = container.parent;
    }
    return false;
  }

  /** `true`/`false` if `node.neighbors[dir]` decided the move, `undefined` to navigate normally. */
  private followNeighbor(node: NodeImpl, dir: Direction): boolean | undefined {
    const neighbors = node.options.neighbors;
    if (!neighbors || !(dir in neighbors)) return undefined;
    const ref = resolveOverride(neighbors[dir]);
    if (ref === null) return false;
    const target = this.resolveRef(ref);
    if (!target || !this.reachable(target)) return undefined;
    const r = this.enter(target, dir);
    if (r instanceof LeafImpl) this.navigate(r, 'navigation');
    return r ? true : undefined;
  }

  /** Try to move within `c` from `position`; true if focus moved or a reveal is pending. */
  private stepIn(
    c: ContainerImpl,
    position: number,
    from: NodeImpl | null,
    dir: Direction,
  ): boolean {
    const size = c.size;
    switch (c.orientation) {
      case 'horizontal':
        if (dir === 'left') return this.stepLinear(c, position, -1, size, -1, dir);
        if (dir === 'right') return this.stepLinear(c, position, 1, size, -1, dir);
        return false;
      case 'vertical':
        if (dir === 'up') return this.stepLinear(c, position, -1, size, -1, dir);
        if (dir === 'down') return this.stepLinear(c, position, 1, size, -1, dir);
        return false;
      case 'grid': {
        const cols = c.columns;
        if (position < 0) return false;
        const row = Math.floor(position / cols);
        if (dir === 'left') return this.stepLinear(c, position, -1, size, row, dir);
        if (dir === 'right') return this.stepLinear(c, position, 1, size, row, dir);
        if (dir === 'up') return this.stepLinear(c, position, -cols, size, -1, dir);
        if (this.stepLinear(c, position, cols, size, -1, dir)) return true;
        // Down from a row above a partially filled last row: go to the last item.
        const lastRow = Math.floor((size - 1) / cols);
        if (row < lastRow && position + cols >= size) {
          return this.stepLinear(c, size, -1, size, lastRow, dir);
        }
        return false;
      }
      case 'free': {
        if (!from) return false;
        const origin = this.getOriginRect();
        if (!origin) return false;
        this.ensureSorted(c);
        const best = this.nearestChild(c, origin, dir, from, true);
        if (!best) return false;
        const r = this.enter(best, dir);
        if (r instanceof LeafImpl) this.navigate(r, 'navigation');
        return r !== null;
      }
    }
  }

  /**
   * Step through positions `from + step, from + 2·step, …` until a focusable
   * child is found. `row` ≥ 0 restricts the search to that grid row.
   */
  private stepLinear(
    c: ContainerImpl,
    from: number,
    step: number,
    size: number,
    row: number,
    dir: Direction,
  ): boolean {
    const cols = c.columns;
    const virtual = c.byIndex !== null;
    for (let p = from + step; p >= 0 && p < size; p += step) {
      if (row >= 0 && Math.floor(p / cols) !== row) break;
      const child = c.childAt(p);
      if (!child) {
        if (virtual) {
          this.requestIndex(c, p, dir);
          return true;
        }
        continue;
      }
      const r = this.enter(child, dir);
      if (r instanceof LeafImpl) {
        this.navigate(r, 'navigation');
        return true;
      }
      if (r === PENDING) return true;
    }
    return false;
  }

  /** Focused leaf if it is alive and inside the modal boundary, else null. */
  private activeLeaf(boundary: ContainerImpl): LeafImpl | null {
    const leaf = this.focusedLeaf;
    return leaf?.alive && this.isInside(leaf, boundary) ? leaf : null;
  }

  /** A `canSelect` guard on the leaf's chain (up to the modal boundary) refuses selects. */
  private selectBlocked(leaf: LeafImpl, boundary: ContainerImpl): boolean {
    for (let n: NodeImpl | null = leaf; n; n = n.parent) {
      const guard = n.options.canSelect;
      if (guard && !guard()) return true;
      if (n === boundary) break;
    }
    return false;
  }

  select(): boolean {
    if (this.flushQueued) this.flush();
    const boundary = this.modalRoot();
    const leaf = this.activeLeaf(boundary);
    if (!leaf) return false;
    if (this.selectBlocked(leaf, boundary)) return true;
    for (let n: NodeImpl | null = leaf; n; n = n.parent) {
      const handler = n.options.onSelect;
      if (handler) {
        handler(leaf);
        this.emit('select', false);
        return true;
      }
      if (n === boundary) break;
    }
    return false;
  }

  longSelect(): boolean {
    if (this.flushQueued) this.flush();
    const boundary = this.modalRoot();
    const leaf = this.activeLeaf(boundary);
    if (!leaf) return false;
    if (this.selectBlocked(leaf, boundary)) return true;
    for (let n: NodeImpl | null = leaf; n; n = n.parent) {
      const handler = n.options.onLongSelect;
      if (handler) {
        handler(leaf);
        this.emit('select', false);
        return true;
      }
      if (n === boundary) break;
    }
    return false;
  }

  back(fallback?: () => unknown): boolean {
    if (this.flushQueued) this.flush();
    const boundary = this.modalRoot();
    // While a modal waits for content, its own onBack still works.
    const start: NodeImpl = this.activeLeaf(boundary) ?? boundary;
    for (let n: NodeImpl | null = start; n; n = n.parent) {
      if (n.options.onBack?.() === true) {
        this.emit('back', false);
        return true;
      }
      if (n === boundary) break;
    }
    if (!fallback) return false;
    const result = fallback();
    if (result === BACK_SWALLOWED) return true;
    if (result !== true) return false;
    this.emit('back', false);
    return true;
  }

  wheel(target: FocusNode | null, input: WheelInput): boolean {
    const boundary = this.modalRoot();
    const seen = { listened: false };
    const offer = (start: NodeImpl | null): boolean => {
      if (!start?.alive || !this.isInside(start, boundary)) return false;
      for (let n: NodeImpl | null = start; n; n = n.parent) {
        const onWheel = n instanceof ContainerImpl ? n.options.onWheel : undefined;
        if (onWheel) {
          seen.listened = true;
          if (onWheel(input) === true) return true;
        }
        if (n === boundary) break;
      }
      return false;
    };
    const start = target ? impl(target) : null;
    if (offer(start ?? this.focusedLeaf)) return true;
    // Nothing under the pointer listens for the wheel (e.g. the pointer is
    // over a hero area of the active screen): the focused leaf's containers
    // get it instead. Targets behind a modal stay ignored.
    if (seen.listened || start === null || start === this.focusedLeaf) return false;
    if (!start.alive || !this.isInside(start, boundary)) return false;
    return offer(this.focusedLeaf);
  }

  media(action: MediaAction): boolean {
    const handlers = this.mediaHandlers;
    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i]?.(action) === true) return true;
    }
    return false;
  }

  dispatch(action: InputAction): boolean {
    if (isDirection(action)) return this.move(action);
    if (action === 'select') return this.select();
    if (action === 'back') return this.back();
    return this.media(action);
  }

  pushMediaHandler(handler: MediaHandler): () => void {
    this.mediaHandlers.push(handler);
    return () => {
      const at = this.mediaHandlers.lastIndexOf(handler);
      if (at >= 0) this.mediaHandlers.splice(at, 1);
    };
  }

  pushTextInput(handler: TextInputHandler): () => void {
    this.textHandlers.push(handler);
    return () => {
      const at = this.textHandlers.lastIndexOf(handler);
      if (at >= 0) this.textHandlers.splice(at, 1);
    };
  }

  /** The handler typing goes to: the newest one whose owner is in the top layer. */
  private activeTextHandler(): TextInputHandler | null {
    const handlers = this.textHandlers;
    if (handlers.length === 0) return null;
    this.flush();
    const top = this.topScope();
    for (let i = handlers.length - 1; i >= 0; i--) {
      const handler = handlers[i];
      if (!handler) continue;
      const owner = this.resolveRef(handler.owner);
      if (owner && this.inActiveScopes(owner) && this.isInside(owner, top)) return handler;
    }
    return null;
  }

  isTextInputActive(): boolean {
    return this.activeTextHandler() !== null;
  }

  textInput(edit: TextEdit): boolean {
    return this.activeTextHandler()?.onEdit(edit) === true;
  }

  setInputMode(mode: InputMode): void {
    this.modeStore.set(mode);
  }

  setSelectKeyDown(down: boolean): void {
    if (this.selectKeyDown && !down) this.selectKeyReleasedAt = Date.now();
    this.selectKeyDown = down;
  }

  isSelectKeyActive(graceMs = SELECT_KEY_CLICK_GRACE_MS): boolean {
    return this.selectKeyDown || Date.now() - this.selectKeyReleasedAt < graceMs;
  }

  setOrderComparator(compare: (a: FocusNode, b: FocusNode) => number): void {
    this.compareOrder = compare;
  }
}

export function createFocusManager(options: FocusManagerOptions = {}): FocusManager {
  return new ManagerImpl(options);
}
