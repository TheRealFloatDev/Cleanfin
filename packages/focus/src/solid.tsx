import {
  createComputed,
  createContext,
  createSignal,
  on,
  onCleanup,
  onMount,
  splitProps,
  untrack,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { DEV, devWarn } from './dev';
import { bindElement, compareDomOrder, nodeFromElement } from './dom';
import { createInputController, type InputControllerOptions } from './input';
import {
  createFocusManager,
  type FocusContainer,
  type FocusContainerOptions,
  type FocusLeaf,
  type FocusManager,
  type FocusNode,
  type FocusNodeOptions,
  type FocusScope,
  type FocusScopeOptions as CoreScopeOptions,
  type MediaHandler,
  type NodeRef,
  type TextEdit,
} from './manager';
import { createPointerController, type PointerControllerOptions } from './pointer';
import type { FocusReason, InputAction, InputMode, Orientation, Rect } from './types';

/** A plain value or a Solid accessor; accessors are tracked. */
export type MaybeAccessor<T> = T | Accessor<T>;

const ManagerContext = createContext<FocusManager>();
const ParentContext = createContext<FocusContainer>();

function read<T>(value: MaybeAccessor<T>): T {
  return typeof value === 'function' ? untrack(value as Accessor<T>) : value;
}

/** Calls `apply` whenever a reactive option changes (not initially). */
function watch<T>(value: MaybeAccessor<T>, apply: (value: T) => void): void {
  if (typeof value === 'function') {
    createComputed(on(value as Accessor<T>, apply, { defer: true }));
  }
}

// ---------------------------------------------------------------------------
// Provider & hooks
// ---------------------------------------------------------------------------

export interface FocusProviderProps {
  /** Use an existing manager (its order comparator is set to DOM order). */
  manager?: FocusManager;
  /** Key mapping (from the platform adapter). Without it no keyboard input is handled. */
  mapKey?: (event: KeyboardEvent) => InputAction | null;
  /** Further keyboard options (repeat timing, long press, unhandled back, …). */
  input?: Omit<InputControllerOptions, 'mapKey'>;
  /** Pointer options, or `false` to disable pointer handling. */
  pointer?: PointerControllerOptions | false;
  children?: JSX.Element;
}

/**
 * Provides the focus manager, and wires keyboard (if `mapKey` is given) and
 * pointer input to it. Options are read once.
 */
export function FocusProvider(props: FocusProviderProps): JSX.Element {
  const manager =
    untrack(() => props.manager) ?? createFocusManager({ compareOrder: compareDomOrder });
  manager.setOrderComparator(compareDomOrder);

  const mapKey = untrack(() => props.mapKey);
  if (mapKey) {
    const input = createInputController(manager, { ...untrack(() => props.input), mapKey });
    onCleanup(() => {
      input.dispose();
    });
  }
  const pointerOptions = untrack(() => props.pointer);
  if (pointerOptions !== false) {
    const pointer = createPointerController(manager, pointerOptions);
    onCleanup(() => {
      pointer.dispose();
    });
  }

  return <ManagerContext.Provider value={manager}>{props.children}</ManagerContext.Provider>;
}

/** The manager of the surrounding `FocusProvider`. */
export function useFocusManager(): FocusManager {
  const manager = useContext(ManagerContext);
  if (!manager) throw new Error('@cleanfin/focus: missing <FocusProvider>');
  return manager;
}

/** The container new focusables register in (nearest group/scope, else root). */
export function useFocusParent(): FocusContainer {
  return useContext(ParentContext) ?? useFocusManager().root;
}

/** Current input mode as an accessor. */
export function useInputMode(): Accessor<InputMode> {
  const manager = useFocusManager();
  const [mode, setMode] = createSignal(manager.inputMode.get());
  onCleanup(manager.inputMode.subscribe(setMode));
  return mode;
}

/** Currently focused leaf as an accessor (changes on every move – use sparingly). */
export function useFocusedNode(): Accessor<FocusLeaf | null> {
  const manager = useFocusManager();
  const [node, setNode] = createSignal(manager.focused.get(), { equals: false });
  onCleanup(manager.focused.subscribe((value) => setNode(() => value)));
  return node;
}

/** Registers a media-key handler for the lifetime of the calling owner. */
export function useMediaHandler(handler: MediaHandler): void {
  onCleanup(useFocusManager().pushMediaHandler(handler));
}

export interface TextInputOptions {
  /**
   * The node whose layer owns the text. Default: the surrounding group
   * (`useFocusParent()`), e.g. the screen's scope.
   */
  owner?: FocusNode;
}

/**
 * Text-input mode for the lifetime of the calling owner: printable keys,
 * Space and Backspace/Delete typed on a physical keyboard go to `onEdit`
 * (wherever focus is in the owner's layer) instead of being mapped to
 * actions – Backspace edits instead of going back. Escape / the remote's Back
 * key keep working. Inactive while the layer is covered (another screen, an
 * open menu). Return `true` from `onEdit` if the edit was applied; the key
 * is consumed either way.
 */
export function useTextInput(
  onEdit: (edit: TextEdit) => unknown,
  options?: TextInputOptions,
): void {
  const manager = useFocusManager();
  const owner = options?.owner ?? useFocusParent();
  onCleanup(manager.pushTextInput({ owner, onEdit }));
}

// ---------------------------------------------------------------------------
// Focusable leaf
// ---------------------------------------------------------------------------

export interface FocusableOptions {
  id?: string;
  disabled?: MaybeAccessor<boolean | undefined>;
  /** Position in the parent; required in virtualized groups. Pass `index` of `<For>` as accessor. */
  index?: MaybeAccessor<number | undefined>;
  /** Keeps identity when `index` changes (keyed lists): focus follows the node. Read once. */
  keyed?: boolean;
  neighbors?: FocusNodeOptions['neighbors'];
  /**
   * Rect for geometric decisions. Default: `getBoundingClientRect()` of the
   * `ref` element. Override it with a *logical* rect (final position without
   * running transform animations or focus scale), e.g. in virtualized rows.
   */
  getRect?: () => Rect | null;
  onFocus?: (reason: FocusReason) => void;
  onBlur?: () => void;
  /** Bubbles: a group's handler runs for children without their own. */
  onSelect?: (target: FocusLeaf) => void;
  onLongSelect?: (target: FocusLeaf) => void;
  /** Input guard: selects in this subtree are swallowed while it returns `false`. */
  canSelect?: FocusNodeOptions['canSelect'];
  onDirection?: FocusNodeOptions['onDirection'];
  onBack?: FocusNodeOptions['onBack'];
}

export interface Focusable {
  /** Attach to the element; it gets `data-focused` while focused. */
  ref: (element: Element) => void;
  /** Fine-grained: only changes for this node. */
  focused: Accessor<boolean>;
  focus: () => boolean;
  node: FocusLeaf;
}

export interface FocusGroupOptions extends FocusableOptions {
  orientation?: MaybeAccessor<Orientation>;
  columns?: MaybeAccessor<number>;
  rememberLast?: MaybeAccessor<boolean>;
  preferredChild?: MaybeAccessor<NodeRef | number | null | undefined>;
  trap?: MaybeAccessor<boolean>;
  /** Total item count for virtualized groups (children then need `index`). */
  count?: MaybeAccessor<number | undefined>;
  onRevealIndex?: FocusContainerOptions['onRevealIndex'];
  visibleRange?: FocusContainerOptions['visibleRange'];
  onChildFocus?: FocusContainerOptions['onChildFocus'];
  onWheel?: FocusContainerOptions['onWheel'];
}

export interface FocusScopeOptions extends FocusGroupOptions {
  /** Whether the scope is on the scope stack. Default `true`. */
  active?: MaybeAccessor<boolean>;
  /**
   * Container the scope registers in. Default: modal scopes (`trap`, the
   * default) register in the topmost active scope (`manager.activeScope()`),
   * NOT where they are declared – a sheet opened from a card must not become
   * a child of the card's row. Non-trapping scopes (screens) register in the
   * surrounding group. Read once.
   */
  parent?: FocusContainer;
}

/**
 * Core options for a node: structural fields are read once (changes go through
 * `watch` → `node.update`), callbacks stay live via getters.
 */
function coreOptions(
  options: FocusScopeOptions,
  getElement: () => Element | undefined,
  setFlag: (value: boolean) => void,
  attribute: string,
): CoreScopeOptions {
  return {
    id: options.id,
    disabled: read(options.disabled) === true,
    index: read(options.index),
    keyed: options.keyed,
    orientation: read(options.orientation),
    columns: read(options.columns),
    rememberLast: read(options.rememberLast),
    preferredChild: read(options.preferredChild) ?? null,
    trap: read(options.trap),
    count: read(options.count),
    active: read(options.active) !== false,
    getRect: () => {
      const custom = options.getRect;
      return custom ? custom() : (getElement()?.getBoundingClientRect() ?? null);
    },
    get neighbors() {
      return options.neighbors;
    },
    onFocus: (reason) => {
      setFlag(true);
      getElement()?.setAttribute(attribute, '');
      options.onFocus?.(reason);
    },
    onBlur: () => {
      setFlag(false);
      getElement()?.removeAttribute(attribute);
      options.onBlur?.();
    },
    get onSelect() {
      return options.onSelect;
    },
    get onLongSelect() {
      return options.onLongSelect;
    },
    get canSelect() {
      return options.canSelect;
    },
    get onDirection() {
      return options.onDirection;
    },
    get onBack() {
      return options.onBack;
    },
    get onRevealIndex() {
      return options.onRevealIndex;
    },
    get visibleRange() {
      return options.visibleRange;
    },
    get onChildFocus() {
      return options.onChildFocus;
    },
    get onWheel() {
      return options.onWheel;
    },
  };
}

/**
 * Registers a focusable leaf in the nearest group. Registration happens
 * immediately, removal on cleanup. Callbacks are read live from `options`.
 */
export function createFocusable(options: FocusableOptions = {}): Focusable {
  const manager = useFocusManager();
  const parent = useFocusParent();
  const [focused, setFocused] = createSignal(false);
  let element: Element | undefined;
  const node = manager.createLeaf(
    parent,
    coreOptions(options, () => element, setFocused, 'data-focused'),
  );
  watch(options.disabled, (disabled) => {
    node.update({ disabled: disabled === true });
  });
  watch(options.index, (index) => {
    node.update({ index });
  });
  onCleanup(() => {
    node.remove();
    bindElement(node, null);
    element = undefined;
  });
  return {
    ref(el) {
      element = el;
      bindElement(node, el);
      if (node.hasFocus) el.setAttribute('data-focused', '');
      if (DEV) checkPlacement(node, el);
    },
    focused,
    focus: () => node.focus(),
    node,
  };
}

export interface FocusGroup<N extends FocusContainer = FocusContainer> {
  /** Attach to the group's element; it gets `data-focus-within` while focus is inside. */
  ref: (element: Element) => void;
  /** Focus is somewhere inside this group. Fine-grained. */
  focusWithin: Accessor<boolean>;
  focus: () => boolean;
  focusIndex: (index: number) => boolean;
  node: N;
  /** Wrap the group's children in this so that they register inside the group. */
  Provider: (props: { children?: JSX.Element }) => JSX.Element;
}

/**
 * Development check for a forgotten `group.Provider`: the element is rendered
 * inside a group's element, but the node registered in an ancestor of it.
 */
function checkPlacement(node: FocusNode, el: Element): void {
  queueMicrotask(() => {
    if (!node.alive || !el.isConnected) return;
    const owner = nodeFromElement(el.parentElement);
    if (!owner || owner === node.parent || owner.kind !== 'container') return;
    for (let p = owner.parent; p; p = p.parent) {
      if (p === node.parent) {
        devWarn(
          "a focusable is rendered inside a group's element but registered outside the group – wrap the children in `group.Provider`.",
        );
        return;
      }
    }
  });
}

function setupGroup<N extends FocusContainer>(
  options: FocusScopeOptions,
  create: (opts: CoreScopeOptions) => N,
  isScope: boolean,
): FocusGroup<N> {
  const [focusWithin, setFocusWithin] = createSignal(false);
  let element: Element | undefined;
  let observer: MutationObserver | undefined;
  let observed: Element | undefined;
  const node = create(coreOptions(options, () => element, setFocusWithin, 'data-focus-within'));

  // A keyed <For> moves DOM nodes without re-registering them: re-sort lazily.
  // Only mutations of the group's own DOM (between the group element and its
  // children's elements) can change the order; mutations inside a child
  // (e.g. a card showing its title) never invalidate. Virtualized groups are
  // ordered by `index` and need no observer at all.
  const onMutations = (records: MutationRecord[]): void => {
    for (const record of records) {
      const t = record.target;
      if (t === element || (t instanceof Element && nodeFromElement(t) === node)) {
        node.invalidateOrder();
        return;
      }
    }
  };
  const syncObserver = (): void => {
    const el = node.count === undefined ? element : undefined;
    if (el === observed) return;
    observer?.disconnect();
    observed = el;
    if (!el) return;
    observer ??= new MutationObserver(onMutations);
    observer.observe(el, { childList: true, subtree: true });
  };

  watch(options.disabled, (disabled) => {
    node.update({ disabled: disabled === true });
  });
  watch(options.index, (index) => {
    node.update({ index });
  });
  watch(options.orientation, (orientation) => {
    node.update({ orientation });
  });
  watch(options.columns, (columns) => {
    node.update({ columns });
  });
  watch(options.rememberLast, (rememberLast) => {
    node.update({ rememberLast });
  });
  watch(options.preferredChild, (preferredChild) => {
    node.update({ preferredChild: preferredChild ?? null });
  });
  watch(options.trap, (trap) => {
    node.update({ trap });
  });
  watch(options.count, (count) => {
    node.update({ count });
    syncObserver();
  });

  if (DEV) {
    onMount(() => {
      if (!element) {
        devWarn(
          'a focus group has no `ref`: it gets no data-focus-within, no rect and no DOM ordering of its children.',
        );
      }
    });
  }

  onCleanup(() => {
    observer?.disconnect();
    observer = undefined;
    observed = undefined;
    node.remove();
    bindElement(node, null);
    element = undefined;
  });

  const Provider = (props: { children?: JSX.Element }): JSX.Element => (
    <ParentContext.Provider value={node}>{props.children}</ParentContext.Provider>
  );

  return {
    ref(el) {
      element = el;
      bindElement(node, el);
      if (node.hasFocus) el.setAttribute('data-focus-within', '');
      syncObserver();
      if (DEV && !isScope) checkPlacement(node, el);
    },
    focusWithin,
    focus: () => node.focus(),
    focusIndex: (index) => node.focusIndex(index),
    node,
    Provider,
  };
}

/** Registers a focus container in the nearest group. See `FocusGroup` for a component. */
export function createFocusGroup(options: FocusGroupOptions = {}): FocusGroup {
  const manager = useFocusManager();
  const parent = useFocusParent();
  return setupGroup(options, (opts) => manager.createContainer(parent, opts), false);
}

/**
 * Registers a focus scope (layer). While active it is on the scope stack and
 * receives focus; when deactivated or removed, focus returns exactly to where
 * it was before. `trap` defaults to `true` (modal); use `trap: false` for
 * screens that should keep e.g. the top bar reachable. Modal scopes register
 * in the topmost active scope unless `parent` is given.
 */
export function createFocusScope(options: FocusScopeOptions = {}): FocusGroup<FocusScope> {
  const manager = useFocusManager();
  const modal = read(options.trap) !== false;
  const parent = options.parent ?? (modal ? manager.activeScope() : useFocusParent());
  const group = setupGroup(options, (opts) => manager.createScope(parent, opts), true);
  watch(options.active, (active) => {
    group.node.setActive(active !== false);
  });
  return group;
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

type DivAttributes = Omit<
  JSX.HTMLAttributes<HTMLDivElement>,
  'ref' | 'children' | 'id' | 'onFocus' | 'onBlur' | 'onSelect' | 'onWheel'
>;

/** Props of `<FocusGroup>`: group options as plain (reactive) props, plus any div attribute. */
export interface FocusGroupProps extends DivAttributes {
  id?: string;
  disabled?: boolean;
  index?: number;
  orientation?: Orientation;
  columns?: number;
  rememberLast?: boolean;
  preferredChild?: NodeRef | number | null;
  trap?: boolean;
  count?: number;
  neighbors?: FocusNodeOptions['neighbors'];
  getRect?: () => Rect | null;
  onFocus?: (reason: FocusReason) => void;
  onBlur?: () => void;
  onSelect?: (target: FocusLeaf) => void;
  onLongSelect?: (target: FocusLeaf) => void;
  onDirection?: FocusNodeOptions['onDirection'];
  onBack?: FocusNodeOptions['onBack'];
  onRevealIndex?: FocusContainerOptions['onRevealIndex'];
  visibleRange?: FocusContainerOptions['visibleRange'];
  onChildFocus?: FocusContainerOptions['onChildFocus'];
  onWheel?: FocusContainerOptions['onWheel'];
  ref?: (element: HTMLDivElement) => void;
  children?: JSX.Element;
}

export interface FocusScopeProps extends FocusGroupProps {
  /** Default `true`. */
  active?: boolean;
  /** See `FocusScopeOptions.parent`. Read once. */
  parent?: FocusContainer;
}

const GROUP_KEYS = [
  'id',
  'disabled',
  'index',
  'orientation',
  'columns',
  'rememberLast',
  'preferredChild',
  'trap',
  'count',
  'neighbors',
  'getRect',
  'onFocus',
  'onBlur',
  'onSelect',
  'onLongSelect',
  'onDirection',
  'onBack',
  'onRevealIndex',
  'visibleRange',
  'onChildFocus',
  'onWheel',
] as const;

function propsToOptions(p: FocusScopeProps, defaultTrap: boolean): FocusScopeOptions {
  return {
    id: untrack(() => p.id),
    disabled: () => p.disabled,
    index: () => p.index,
    orientation: () => p.orientation ?? 'vertical',
    columns: () => p.columns ?? 1,
    rememberLast: () => p.rememberLast ?? true,
    preferredChild: () => p.preferredChild,
    trap: () => p.trap ?? defaultTrap,
    count: () => p.count,
    active: () => p.active ?? true,
    parent: untrack(() => p.parent),
    get neighbors() {
      return p.neighbors;
    },
    get getRect() {
      return p.getRect;
    },
    get onFocus() {
      return p.onFocus;
    },
    get onBlur() {
      return p.onBlur;
    },
    get onSelect() {
      return p.onSelect;
    },
    get onLongSelect() {
      return p.onLongSelect;
    },
    get onDirection() {
      return p.onDirection;
    },
    get onBack() {
      return p.onBack;
    },
    get onRevealIndex() {
      return p.onRevealIndex;
    },
    get visibleRange() {
      return p.visibleRange;
    },
    get onChildFocus() {
      return p.onChildFocus;
    },
    get onWheel() {
      return p.onWheel;
    },
  };
}

/** A `<div>` that is a focus group; all other props go to the div. */
export function FocusGroup(props: FocusGroupProps): JSX.Element {
  const [local, groupProps, rest] = splitProps(props, ['ref', 'children'], GROUP_KEYS);
  const group = createFocusGroup(propsToOptions(groupProps, false));
  return (
    <div
      {...rest}
      ref={(el) => {
        group.ref(el);
        local.ref?.(el);
      }}
    >
      <group.Provider>{local.children}</group.Provider>
    </div>
  );
}

/** A `<div>` that is a focus scope (modal layer by default; `trap={false}` for screens). */
export function FocusScope(props: FocusScopeProps): JSX.Element {
  const [local, scopeProps, rest] = splitProps(
    props,
    ['ref', 'children'],
    [...GROUP_KEYS, 'active', 'parent'],
  );
  const scope = createFocusScope(propsToOptions(scopeProps, true));
  return (
    <div
      {...rest}
      ref={(el) => {
        scope.ref(el);
        local.ref?.(el);
      }}
    >
      <scope.Provider>{local.children}</scope.Provider>
    </div>
  );
}
