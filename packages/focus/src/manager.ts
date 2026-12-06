import { pickNearest } from './geometry';
import { createStore } from './store';
import type {
  Direction,
  InputAction,
  InputMode,
  MediaAction,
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
 * Callbacks (`on…`, `getRect`, `neighbors`) are read from this very object at
 * the moment they are needed, so an object with getters works. Structural
 * fields (`disabled`, `index`, …) are copied at creation; change them with
 * `node.update()`.
 */
export interface FocusNodeOptions {
  /** Optional global id, e.g. for `neighbors` or `manager.focus('id')`. */
  id?: string;
  disabled?: boolean;
  /**
   * Explicit position within the parent. Required for children of virtualized
   * containers (`count` set); otherwise children are ordered by `index` if
   * present, else by the manager's order comparator (DOM order in the Solid
   * bindings, creation order by default).
   */
  index?: number;
  /** Viewport rect; only used for geometric decisions. */
  getRect?: () => Rect | null;
  /** Per-direction overrides, checked when focus leaves this node in that direction. */
  neighbors?: Partial<Record<Direction, NeighborOverride>>;
  /** Leaf: became the focused node. Container: focus entered its subtree. */
  onFocus?: () => void;
  /** Leaf: lost focus. Container: focus left its subtree. */
  onBlur?: () => void;
  /** OK pressed (released) on this leaf, or the leaf was clicked. */
  onSelect?: () => void;
  /** OK held for the long-press threshold on this leaf. Suppresses `onSelect`. */
  onLongSelect?: () => void;
  /**
   * Called before navigation, from the focused leaf outwards. Return `true` to
   * consume the movement (e.g. a scrub bar handling left/right itself).
   */
  onDirection?: (dir: Direction) => unknown;
  /** Back pressed. Bubbles from the focused leaf outwards until a handler returns `true`. */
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
   * child with that index registers.
   */
  count?: number;
  /** Virtualized containers: please mount the child at `index` (scroll it into view). */
  onRevealIndex?: (index: number) => void;
  /** Focus moved to (or into) the child at `index`. Use it for scroll-into-view. */
  onChildFocus?: (index: number, child: FocusNode) => void;
  /** Mouse wheel over this container (or a descendant). Return `true` if handled. */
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
  focus(): boolean;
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
  focusIndex(index: number): boolean;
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
}

/** Return `true` if the action was handled (stops propagation down the stack). */
export type MediaHandler = (action: MediaAction) => unknown;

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

  focus(target: NodeRef): boolean;
  focusIndex(container: FocusContainer, index: number): boolean;
  /** D-pad movement. Returns `true` if focus moved, a reveal was requested or a handler consumed it. */
  move(dir: Direction): boolean;
  select(): boolean;
  /** Returns `false` if the focused leaf has no `onLongSelect` (caller may then fall back to select). */
  longSelect(): boolean;
  back(): boolean;
  media(action: MediaAction): boolean;
  /** Routes any input action to `move`/`select`/`back`/`media`. */
  dispatch(action: InputAction): boolean;
  /** Global media-key handler stack; the most recently pushed runs first. */
  pushMediaHandler(handler: MediaHandler): () => void;
  setInputMode(mode: InputMode): void;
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
  /** Position in parent's sorted `children` (non-virtual parents). */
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

  focus(): boolean {
    return this.manager.focus(this);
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

  focusIndex(index: number): boolean {
    return this.manager.focusIndex(this, index);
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
  private readonly ids = new Map<string, NodeImpl>();
  private readonly stack: ContainerImpl[] = [];
  private readonly mediaHandlers: MediaHandler[] = [];

  private focusedLeaf: LeafImpl | null = null;
  private gen = 0;

  // Pending virtual reveal: focus goes to `pendContainer[pendIndex]` once registered.
  private pendContainer: ContainerImpl | null = null;
  private pendIndex = -1;
  private pendDir: Direction | null = null;
  private pendRect: Rect | null = null;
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
    this.root = new ContainerImpl(
      this,
      null,
      { orientation: options.rootOrientation ?? 'vertical', trap: true },
      true,
    );
    this.root.active = true;
    this.stack.push(this.root);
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
    return this.ids.get(id);
  }

  private parentOf(parent: FocusContainer | null): ContainerImpl {
    const p = containerImpl(parent ?? this.root);
    if (!p.alive) throw new Error('@cleanfin/focus: parent node has been removed');
    return p;
  }

  private attach(node: NodeImpl, parent: ContainerImpl): void {
    if (node.id !== undefined) this.ids.set(node.id, node);
    parent.children.push(node);
    parent.orderDirty = true;
    if (parent.byIndex && node.index !== undefined) parent.byIndex.set(node.index, node);
    this.onRegistered(node);
  }

  private onRegistered(node: NodeImpl): void {
    const parent = node.parent;
    if (
      parent !== null &&
      parent === this.pendContainer &&
      node.index === this.pendIndex &&
      parent.byIndex?.get(this.pendIndex) === node
    ) {
      const dir = this.pendDir;
      this.pendContainer = null;
      if (node instanceof LeafImpl) {
        if (this.canFocus(node) && this.reachable(node)) this.commit(node);
      } else {
        this.pendEnter = containerImpl(node);
        this.pendDir = dir;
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
      if (parent?.byIndex && node.index !== undefined && parent.byIndex.get(node.index) === node) {
        parent.byIndex.delete(node.index);
      }
      node.index = patch.index;
      if (parent) {
        parent.orderDirty = true;
        if (parent.byIndex && node.index !== undefined) parent.byIndex.set(node.index, node);
        if (parent.activeChild === node && node.index !== undefined) parent.lastIndex = node.index;
      }
      this.onRegistered(node);
    }
    if (node instanceof ContainerImpl) {
      if (patch.orientation !== undefined) node.orientation = patch.orientation;
      if (patch.columns !== undefined) node.columns = Math.max(1, patch.columns);
      if (patch.rememberLast !== undefined) node.rememberLast = patch.rememberLast;
      if ('preferredChild' in patch) node.preferred = patch.preferredChild ?? null;
      if (patch.trap !== undefined) node.trap = patch.trap;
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
      const children = node.children.slice();
      for (const child of children) this.removeNode(child);
      if (node.isScope && node.active) this.setScopeActive(node, false);
    }
    const parent = node.parent;
    const hadFocus = node.inPath;
    let position = -1;
    if (parent) {
      position = this.positionOf(node);
      const list = parent.children;
      const at = list[node.pos] === node ? node.pos : list.indexOf(node);
      if (at >= 0) list.splice(at, 1);
      parent.orderDirty = true;
      if (parent.byIndex && node.index !== undefined && parent.byIndex.get(node.index) === node) {
        parent.byIndex.delete(node.index);
      }
      if (parent.lastChild === node) parent.lastChild = null;
    }
    node.alive = false;
    if (node.id !== undefined && this.ids.get(node.id) === node) this.ids.delete(node.id);
    if (this.pendEnter === node) this.pendEnter = null;
    if (this.pendContainer === node) this.pendContainer = null;
    if (hadFocus && parent) this.markLost(parent, position, true);
  }

  /** Records where focus was lost; resolved in `flush` if focus is still invalid then. */
  private markLost(parent: ContainerImpl, position: number, removed: boolean): void {
    this.lostParent = parent;
    this.lostPos = position;
    this.lostRemoved = removed;
    this.queueFlush();
  }

  // ---- scopes -------------------------------------------------------------

  setScopeActive(scope: ContainerImpl, active: boolean): void {
    if (!scope.isScope || scope === this.root || scope.active === active) return;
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
    const leaf = this.focusedLeaf;
    if (leaf !== null && this.isInside(leaf, scope) && this.intent !== INTENT_ENTER) {
      this.intent = INTENT_RESTORE;
      this.restoreTarget = scope.returnFocus;
      this.queueFlush();
    }
    scope.returnFocus = null;
  }

  private topScope(): ContainerImpl {
    return this.stack[this.stack.length - 1] ?? this.root;
  }

  /** Topmost active trapping scope: nothing outside it can receive focus. */
  private modalRoot(): ContainerImpl {
    for (let i = this.stack.length - 1; i > 0; i--) {
      const scope = this.stack[i];
      if (scope?.trap) return scope;
    }
    return this.root;
  }

  // ---- deferred resolution ------------------------------------------------

  private queueFlush(): void {
    if (this.flushQueued) return;
    this.flushQueued = true;
    this.schedule(this.runFlush);
  }

  flush(): void {
    this.flushQueued = false;

    if (this.pendEnter) {
      const target = this.pendEnter;
      if (!target.alive || !this.reachable(target)) {
        this.pendEnter = null;
      } else {
        this.setOrigin(null, this.pendRect);
        const result = this.enter(target, this.pendDir);
        if (result instanceof LeafImpl) this.commit(result);
        // null: nothing focusable inside yet – keep waiting for registrations.
      }
    }

    const intent = this.intent;
    this.intent = INTENT_NONE;
    if (intent === INTENT_ENTER) {
      const scope = this.intentScope;
      this.intentScope = null;
      if (scope?.active && scope.alive && this.reachable(scope) && !this.resolveEnterScope(scope)) {
        // Nothing focusable yet: retry on the next registration.
        this.intent = INTENT_ENTER;
        this.intentScope = scope;
      }
    } else if (intent === INTENT_RESTORE) {
      const target = this.restoreTarget;
      this.restoreTarget = null;
      if (target && this.canFocus(target) && this.reachable(target)) {
        this.commit(target);
      } else {
        this.resolveEnterScope(this.topScope());
      }
    }

    // Focus must never be lost: repair an invalid focused leaf. A pending
    // virtual reveal survives the repair and still takes focus when it mounts.
    const leaf = this.focusedLeaf;
    const awaitingScope = this.intent === INTENT_ENTER;
    if (leaf === null || !this.canFocus(leaf) || (!awaitingScope && !this.reachable(leaf))) {
      const pendContainer = this.pendContainer;
      const pendIndex = this.pendIndex;
      const pendDir = this.pendDir;
      const pendRect = this.pendRect;
      const pendEnter = this.pendEnter;
      const lost = this.lostParent;
      if (lost) {
        this.resolveLost(lost, this.lostPos, this.lostRemoved);
      } else if (
        !this.resolveEnterScope(this.topScope()) &&
        !this.resolveEnterScope(this.modalRoot())
      ) {
        this.clearFocus();
      }
      if (pendContainer?.alive) {
        this.pendContainer = pendContainer;
        this.pendIndex = pendIndex;
        this.pendDir = pendDir;
        this.pendRect = pendRect;
      } else if (pendEnter?.alive) {
        this.pendEnter = pendEnter;
      }
    }
    this.lostParent = null;
  }

  private clearFocus(): void {
    for (let n: NodeImpl | null = this.focusedLeaf; n; n = n.parent) {
      if (!n.inPath) continue;
      n.inPath = false;
      if (n.alive) n.options.onBlur?.();
    }
    this.focusedLeaf = null;
    this.focusedStore.set(null);
  }

  /** Focus the scope's last leaf, else enter it. Returns false if nothing focusable. */
  private resolveEnterScope(scope: ContainerImpl): boolean {
    const last = scope.lastLeaf;
    if (last && this.canFocus(last) && this.reachable(last)) {
      this.commit(last);
      return true;
    }
    if (!this.reachable(scope)) return false;
    this.setOrigin(null, null);
    const result = this.enter(scope, null);
    if (result instanceof LeafImpl) this.commit(result);
    return result !== null;
  }

  private resolveLost(start: ContainerImpl, startPos: number, startRemoved: boolean): void {
    let parent: ContainerImpl | null = start;
    let position = startPos;
    let removed = startRemoved;
    const boundary = this.modalRoot();
    this.setOrigin(null, null);
    while (parent) {
      if (parent.alive && this.reachable(parent)) {
        const result = this.nearestSibling(parent, position, removed);
        if (result instanceof LeafImpl) {
          this.commit(result);
          return;
        }
        if (result === PENDING) return;
      }
      if (parent === boundary || parent.trap) break;
      position = this.positionOf(parent);
      removed = false;
      parent = parent.parent;
    }
    if (!this.resolveEnterScope(this.topScope()) && !this.resolveEnterScope(boundary)) {
      this.clearFocus();
    }
  }

  /** Next focusable child at/after the anchor, else before it. */
  private nearestSibling(parent: ContainerImpl, position: number, removed: boolean): EnterResult {
    const forwardStart = removed ? position : position + 1;
    if (parent.byIndex) {
      const list = parent.children;
      if (parent.orderDirty) this.ensureSorted(parent);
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
      const count = parent.count ?? 0;
      if (count > 0) {
        return this.requestIndex(parent, Math.max(0, Math.min(position, count - 1)), null);
      }
      return null;
    }
    this.ensureSorted(parent);
    const list = parent.children;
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
    if (c.byIndex) return (c.count ?? 0) > 0;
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
    if (typeof ref === 'string') return this.ids.get(ref) ?? null;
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
      return this.enterPosition(c, fromEnd ? size - 1 : 0, dir);
    }
    this.ensureSorted(c);
    const list = c.children;
    if (fromEnd) {
      for (let i = list.length - 1; i >= 0; i--) {
        const child = list[i];
        const r = child ? this.enter(child, dir) : null;
        if (r) return r;
      }
    } else {
      for (const child of list) {
        const r = this.enter(child, dir);
        if (r) return r;
      }
    }
    return null;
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
    this.pendContainer = c;
    this.pendIndex = index;
    this.pendDir = dir;
    this.pendRect = dir !== null ? this.getOriginRect() : null;
    this.pendEnter = null;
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

  private commit(leaf: LeafImpl): void {
    this.pendContainer = null;
    this.pendEnter = null;
    this.intent = INTENT_NONE;
    this.intentScope = null;
    const prev = this.focusedLeaf;
    if (prev === leaf && leaf.inPath) return;

    const gen = ++this.gen;
    for (let n: NodeImpl | null = leaf; n; n = n.parent) n.mark = gen;

    // Blur the old path up to (excluding) the common ancestor.
    for (let n: NodeImpl | null = prev; n && n.mark !== gen; n = n.parent) {
      if (!n.inPath) continue;
      n.inPath = false;
      if (n.alive) n.options.onBlur?.();
    }

    this.focusedLeaf = leaf;
    leaf.inPath = true;
    leaf.options.onFocus?.();

    let child: NodeImpl = leaf;
    for (let c: ContainerImpl | null = leaf.parent; c; child = c, c = c.parent) {
      const entered = !c.inPath;
      if (c.isScope) c.lastLeaf = leaf;
      if (entered) {
        c.inPath = true;
        c.options.onFocus?.();
      }
      if (entered || c.activeChild !== child) {
        c.activeChild = child;
        c.lastChild = child;
        c.lastIndex = this.positionOf(child);
        c.options.onChildFocus?.(c.lastIndex, child);
      }
    }
    this.focusedStore.set(leaf);
  }

  // ---- public commands ------------------------------------------------------

  focus(target: NodeRef): boolean {
    if (this.flushQueued) this.flush();
    const node = this.resolveRef(target);
    if (!node || !this.reachable(node)) return false;
    if (node === this.focusedLeaf) return true;
    this.setOrigin(null, null);
    const result = this.enter(node, null);
    if (result instanceof LeafImpl) this.commit(result);
    return result !== null;
  }

  focusIndex(container: FocusContainer, index: number): boolean {
    if (this.flushQueued) this.flush();
    const c = containerImpl(container);
    if (!c.alive || !this.reachable(c) || index < 0 || index >= c.size) return false;
    this.setOrigin(null, null);
    const result = this.enterPosition(c, index, null);
    if (result instanceof LeafImpl) this.commit(result);
    return result !== null;
  }

  move(dir: Direction): boolean {
    if (this.flushQueued) this.flush();
    const pending = this.pendContainer;
    const leaf = this.focusedLeaf;
    let child: NodeImpl | null;
    let container: ContainerImpl | null;
    let position: number;

    if (pending) {
      child = null;
      container = pending;
      position = this.pendIndex;
      this.setOrigin(null, this.pendRect);
    } else if (leaf) {
      child = leaf;
      container = leaf.parent;
      position = -1;
      this.setOrigin(leaf, null);
    } else {
      this.flush();
      return false;
    }

    for (let n: NodeImpl | null = child ?? container; n; n = n.parent) {
      if (n.options.onDirection?.(dir) === true) return true;
    }

    const boundary = this.modalRoot();
    while (container) {
      if (child) {
        const neighbors = child.options.neighbors;
        if (neighbors && dir in neighbors) {
          const ref = resolveOverride(neighbors[dir]);
          if (ref === null) return false;
          const target = this.resolveRef(ref);
          if (target && this.reachable(target)) {
            const r = this.enter(target, dir);
            if (r instanceof LeafImpl) this.commit(r);
            if (r) return true;
          }
        }
        position = this.positionOf(child);
      }
      if (this.stepIn(container, position, child, dir)) return true;
      if (container === boundary || container.trap) return false;
      child = container;
      container = container.parent;
    }
    return false;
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
        if (r instanceof LeafImpl) this.commit(r);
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
        this.commit(r);
        return true;
      }
      if (r === PENDING) return true;
    }
    return false;
  }

  select(): boolean {
    if (this.flushQueued) this.flush();
    const handler = this.focusedLeaf?.options.onSelect;
    if (!handler) return false;
    handler();
    return true;
  }

  longSelect(): boolean {
    if (this.flushQueued) this.flush();
    const handler = this.focusedLeaf?.options.onLongSelect;
    if (!handler) return false;
    handler();
    return true;
  }

  back(): boolean {
    if (this.flushQueued) this.flush();
    const start: NodeImpl | null = this.pendContainer ?? this.focusedLeaf ?? this.topScope();
    for (let n: NodeImpl | null = start; n; n = n.parent) {
      if (n.options.onBack?.() === true) return true;
    }
    return false;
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

  setInputMode(mode: InputMode): void {
    this.modeStore.set(mode);
  }

  setOrderComparator(compare: (a: FocusNode, b: FocusNode) => number): void {
    this.compareOrder = compare;
  }
}

export function createFocusManager(options: FocusManagerOptions = {}): FocusManager {
  return new ManagerImpl(options);
}
