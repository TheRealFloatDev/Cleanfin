# @cleanfin/focus

Spatial navigation for Cleanfin: a framework-agnostic focus engine, DOM input
controllers (D-pad/keyboard, pointer/Magic Remote, wheel) and Solid bindings.

## Concept

**Focus is logical, not native.** The engine keeps a tree of focus nodes;
exactly one _leaf_ is focused. `element.focus()` is never called (slow, scrolls
on its own). The focused element gets the attribute `data-focused`, every
group containing it gets `data-focus-within`, and `<html>` carries
`data-input-mode="keys" | "pointer"`. Style focus with these attributes. In
Solid, `focused()` / `focusWithin()` are fine-grained: a move touches only the
old and the new node (plus groups whose "focus within" changes).

**Tree.** Leaves are focusable. Containers (groups) order their children and
decide navigation: `horizontal` (row), `vertical` (column) and `grid` move by
index in O(1) without measuring layout; `free` picks the geometrically nearest
child (one batch of `getBoundingClientRect` reads). If a move hits the edge of
a container, it bubbles to the parent, which moves to its next child and
_enters_ it. Entering a container picks, in this order: the remembered last
child (`rememberLast`, default on) → `preferredChild` → the geometrically
nearest child (only when crossing the container's axis, e.g. moving down into a
row) → the first child (or the last, when entering a row moving left / a column
moving up). Disabled nodes and containers without focusable content are
skipped.

**Order.** Children are ordered by explicit `index` if given, else by DOM order
(the Solid bindings observe their group element, so keyed `<For>` reordering
and conditional rendering are handled). Never rely on registration order.

**Virtualization.** A group with `count` addresses children by `index`;
children may be absent. Moving (or `focusIndex(n)`) to an absent index calls
`onRevealIndex(n)` – scroll there so the item mounts – and focus jumps to the
child as soon as it registers (synchronously if it mounts during the
callback). Until then the old item keeps focus, and further presses continue
from the pending index, so holding a key in a 5000-item row never stalls.

**Layers (scopes).** Scopes form a stack. Activating a scope moves focus into
it (its last focused leaf if it had one); deactivating or unmounting it returns
focus exactly to the leaf that was focused when it was activated. A trapping
scope (`trap`, default for scopes) is modal: navigation, pointer hover and
`focus()` cannot reach anything outside it. Screens of the stack router are
non-trapping scopes (`trap={false}`): an inactive screen is unreachable but
remembers its focus; reactivating it restores it. Scope changes are resolved in
a microtask, so the router may activate/deactivate in any order.

**Never lost.** When the focused node is removed or disabled, focus moves to
the next focusable sibling (the item that slides into its place), else the
previous one, else up the tree, else into the top scope.

**Input.** The input controller repeats held D-pad keys itself (initial delay,
then accelerating down to a minimum interval; OS repeats are ignored) and runs
at most one focus move per animation frame. OK fires `onSelect` on release;
held ≥ 500 ms it fires `onLongSelect` instead (if the focused leaf has one).
Back bubbles from the focused leaf outwards. Media keys go to a handler stack.
`preventDefault()` is only called for keys that were handled. The pointer
controller focuses what the pointer moves over – but after D-pad input only
once the pointer really moved (so scrolling content under a resting Magic
Remote cursor never steals focus); click = focus + select; the wheel is offered
to the nearest group with `onWheel`.

## Solid API

```ts
import {
  FocusProvider,
  FocusGroup,
  FocusScope,
  createFocusable,
  createFocusGroup,
  createFocusScope,
  useFocusManager,
  useFocusParent,
  useInputMode,
  useFocusedNode,
  useMediaHandler,
} from '@cleanfin/focus';
```

### `<FocusProvider>`

```ts
interface FocusProviderProps {
  manager?: FocusManager; // default: a new one
  mapKey?: (event: KeyboardEvent) => InputAction | null; // platform.mapKey; no keys without it
  input?: Omit<InputControllerOptions, 'mapKey'>; // repeat timing, longPressMs, onUnhandledBack …
  pointer?: PointerControllerOptions | false; // false = no pointer handling
  children?: JSX.Element;
}
```

Wrap the app once: `<FocusProvider mapKey={platform.mapKey} input={{ onUnhandledBack: showExitDialog }}>`.
Props are read once.

### `createFocusable(options?) → Focusable`

```ts
interface FocusableOptions {
  id?: string; // global id (neighbors, manager.focus('id'))
  disabled?: MaybeAccessor<boolean | undefined>;
  index?: MaybeAccessor<number | undefined>; // required inside virtualized groups
  neighbors?: Partial<Record<Direction, NeighborOverride>>; // node | id | null (= block) | () => …
  onFocus?: () => void;
  onBlur?: () => void;
  onSelect?: () => void; // OK released / clicked
  onLongSelect?: () => void; // OK held ≥ 500 ms (then no onSelect)
  onDirection?: (dir: Direction) => unknown; // return true to consume the move
  onBack?: () => unknown; // return true if handled (stops bubbling)
}
interface Focusable {
  ref: (el: Element) => void; // put on the element; it gets data-focused
  focused: Accessor<boolean>; // fine-grained
  focus: () => boolean;
  node: FocusLeaf;
}
type MaybeAccessor<T> = T | Accessor<T>;
```

Registers immediately in the nearest group, unregisters on cleanup. Callbacks
are read live, so you can pass `props` getters (`get onSelect() { return props.onSelect; }`).

### `<FocusGroup>` / `createFocusGroup(options?)`

```ts
interface FocusGroupOptions extends FocusableOptions {
  orientation?: MaybeAccessor<'horizontal' | 'vertical' | 'grid' | 'free'>; // default 'vertical'
  columns?: MaybeAccessor<number>; // grid only
  rememberLast?: MaybeAccessor<boolean>; // default true
  preferredChild?: MaybeAccessor<NodeRef | number | null | undefined>; // node, id or index
  trap?: MaybeAccessor<boolean>; // navigation never leaves the group
  count?: MaybeAccessor<number | undefined>; // virtualized: total items
  onRevealIndex?: (index: number) => void; // virtualized: mount/scroll to this index
  onChildFocus?: (index: number, child: FocusNode) => void; // scroll-in-view hook
  onWheel?: (input: WheelInput) => unknown; // return true if handled
}
interface FocusGroup<N extends FocusContainer = FocusContainer> {
  ref: (el: Element) => void; // group element; gets data-focus-within; observed for DOM reordering
  focusWithin: Accessor<boolean>;
  focus: () => boolean; // enter the group (memory/preferred/first)
  focusIndex: (index: number) => boolean;
  node: N;
  Provider: Component<{ children?: JSX.Element }>; // children inside register in this group
}
```

`<FocusGroup>` renders a `<div>`; it takes the same options as plain props
(`orientation="horizontal"`, `count={items.length}`, …) plus any div attribute
(`class`, `style`, `ref`, …). `onFocus`/`onBlur` of a group fire when focus
enters/leaves its subtree. `onChildFocus(index)` fires when the focused child
changes (and when focus enters the group): `index` is the explicit `index` in
virtualized groups, else the position in order.

### `<FocusScope>` / `createFocusScope(options?)`

Same as a group plus `active?: MaybeAccessor<boolean>` (default `true`).
`trap` defaults to `true` (modal). Mount it (or set `active`) to open, unmount
(or `active={false}`) to close; focus restoration is automatic. Use
`<FocusScope trap={false} active={isTopScreen()}>` per router screen. A scope
registers where it is declared in the component tree (portals are fine).

### Hooks

```ts
useFocusManager(): FocusManager
useFocusParent(): FocusContainer                 // nearest group (or root)
useInputMode(): Accessor<'keys' | 'pointer'>
useFocusedNode(): Accessor<FocusLeaf | null>     // changes on every move – avoid in hot UI
useMediaHandler(handler: (action: MediaAction) => unknown): void // true = handled; lifetime of owner
```

`MediaAction` = `'play' | 'pause' | 'playPause' | 'stop' | 'fastForward' | 'rewind'`.

### CSS hooks

| Attribute                         | Where                                 |
| --------------------------------- | ------------------------------------- |
| `data-focused`                    | element of the focused leaf           |
| `data-focus-within`               | every group/scope element on the path |
| `data-input-mode="keys\|pointer"` | `<html>` (configurable `modeElement`) |

## Core API (framework-agnostic, no DOM)

```ts
createFocusManager(options?: {
  compareOrder?: (a: FocusNode, b: FocusNode) => number; // default creation order
  schedule?: (cb: () => void) => void;                   // default queueMicrotask
  rootOrientation?: Orientation;                         // default 'vertical'
}): FocusManager

interface FocusManager {
  readonly root: FocusScopeNode;                           // always active, trapping
  readonly focused: Subscribable<FocusLeaf | null>;
  readonly inputMode: Subscribable<'keys' | 'pointer'>;
  createLeaf(parent: FocusContainer | null, options?: FocusNodeOptions): FocusLeaf;
  createContainer(parent: FocusContainer | null, options?: FocusContainerOptions): FocusContainer;
  createScope(parent: FocusContainer | null, options?: CoreFocusScopeOptions): FocusScopeNode;
  getById(id: string): FocusNode | undefined;
  focus(target: FocusNode | string): boolean;
  focusIndex(container: FocusContainer, index: number): boolean;
  move(dir: Direction): boolean;
  select(): boolean;
  longSelect(): boolean;            // false if the leaf has no onLongSelect
  back(): boolean;
  media(action: MediaAction): boolean;
  dispatch(action: InputAction): boolean;
  pushMediaHandler(handler: MediaHandler): () => void;   // returns remove()
  setInputMode(mode: InputMode): void;
  setOrderComparator(compare: (a: FocusNode, b: FocusNode) => number): void;
  flush(): void;                    // run deferred resolution now (tests)
}

interface FocusNode {
  kind: 'leaf' | 'container'; id; parent; index; disabled; alive;
  hasFocus: boolean;                // leaf: focused; container: focus within
  options: FocusNodeOptions;        // callbacks are read from here live
  focus(): boolean;
  update(patch: { disabled?; index? }): void;
  remove(): void;
}
interface FocusContainer extends FocusNode {
  orientation; count; isScope; size;
  childAt(position: number): FocusNode | undefined;
  focusIndex(index: number): boolean;
  invalidateOrder(): void;          // child order changed without re-registration
  update(patch: { …; orientation?; columns?; rememberLast?; preferredChild?; trap?; count? }): void;
}
interface FocusScopeNode extends FocusContainer { active: boolean; setActive(active: boolean): void }
```

Core options are the `FocusableOptions` / `FocusGroupOptions` above with plain
values plus `getRect?: () => Rect | null` (used only for geometric decisions);
scopes additionally take `active?: boolean`.

DOM helpers: `createInputController(manager, { mapKey, target?, window?, repeat?, longPressMs?, onUnhandledBack?, requestFrame? })`,
`createPointerController(manager, { target?, modeElement?, moveThreshold? })`,
`bindElement(node, el)`, `nodeFromElement(el)`, `compareDomOrder`, `elementRect`,
`directionalScore(from, to, dir, strict?)`, `DEFAULT_KEY_REPEAT`
(`{ initialDelay: 400, interval: 150, acceleration: 0.85, minInterval: 50 }`).

## Examples

### A row of cards

```tsx
function Card(props: { item: Item; index: number }) {
  const f = createFocusable({
    index: () => props.index,
    onSelect: () => openDetail(props.item),
    onLongSelect: () => openContextMenu(props.item),
  });
  return (
    <div ref={f.ref} class="card">
      {' '}
      {/* .card[data-focused] { transform: scale(1.06) } */}
      <img src={props.item.poster} />
      <Show when={f.focused()}>
        <span class="title">{props.item.name}</span>
      </Show>
    </div>
  );
}

<FocusGroup orientation="horizontal" class="row">
  <For each={items()}>{(item, i) => <Card item={item} index={i()} />}</For>
</FocusGroup>;
```

### Vertical list of rows with scroll-into-view (rows virtualized horizontally)

```tsx
function Row(props: { row: RowData }) {
  const [offset, setOffset] = createSignal(0); // translate3d, never scrollLeft
  const scrollTo = (i: number) => setOffset(i * CARD_PITCH);
  const visible = createMemo(() => windowAround(offset(), props.row.items.length)); // indices to mount
  const group = createFocusGroup({
    orientation: 'horizontal',
    count: () => props.row.items.length, // children need `index`
    onChildFocus: scrollTo, // focused item → keep in view
    onRevealIndex: scrollTo, // not mounted yet → scroll so it mounts
  });
  return (
    <div ref={group.ref} class="row">
      <div class="track" style={{ transform: `translate3d(${-offset()}px,0,0)` }}>
        <group.Provider>
          <For each={visible()}>{(i) => <Card item={props.row.items[i]} index={i} />}</For>
        </group.Provider>
      </div>
    </div>
  );
}

function Home() {
  const [y, setY] = createSignal(0);
  return (
    <FocusGroup
      orientation="vertical"
      onChildFocus={(rowIndex) => setY(rowIndex * ROW_HEIGHT)} // focused row → into view
      onWheel={(w) => {
        setY((v) => clamp(v + w.deltaY));
        return true;
      }} // Magic Remote wheel
      style={{ transform: `translate3d(0,${-y()}px,0)` }}
    >
      <For each={rows()}>{(row) => <Row row={row} />}</For>
    </FocusGroup>
  );
}
```

Moving down from card 7 of row 1 restores row 2's last focused card, or (first
visit) the card nearest to card 7. The top bar is a sibling
`<FocusGroup orientation="horizontal">` above the list inside the screen scope;
up from the first row enters it, down returns to the same card.

### Modal sheet (long-press context menu)

```tsx
const [menuFor, setMenuFor] = createSignal<Item | null>(null);

<Show when={menuFor()}>
  {(item) => (
    <Portal>
      <FocusScope
        class="sheet"
        onBack={() => {
          setMenuFor(null);
          return true;
        }} // Back closes the sheet
      >
        <FocusGroup orientation="vertical">
          <MenuButton label="Play" onSelect={() => play(item())} />
          <MenuButton label="Mark as watched" onSelect={() => markWatched(item())} />
        </FocusGroup>
      </FocusScope>
    </Portal>
  )}
</Show>;
```

While open, focus cannot leave the sheet (D-pad, hover, `focus()`); when it
unmounts, focus returns to the card that opened it.

## Notes

- Deferred work (scope changes, removal of the focused node) is resolved in a
  microtask; `move/select/back/focus` flush it first. Tests can call `manager.flush()`.
- Layout is read only for geometric decisions (entering a row from above/below
  without memory, `free` groups), always all reads before any write. Give groups
  in `free` containers a `ref` so they have a rect.
- `onDirection` handlers bubble from the leaf outwards too; a player scrub bar
  can consume left/right while up/down still navigate.
