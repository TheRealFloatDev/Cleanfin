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
child (one batch of `getRect` reads; empty rects – zero width or height – are
ignored). If a move hits the edge of a container, it bubbles to the parent,
which moves to its next child and _enters_ it. Entering a container picks, in
this order: the remembered last child (`rememberLast`, default on) →
`preferredChild` → the geometrically nearest child (only when crossing the
container's axis, e.g. moving down into a row) → the first child (or the last,
when entering a row moving left / a column moving up). Disabled nodes and
containers without focusable content are skipped.

**Order.** Children are ordered by explicit `index` if given, else by DOM order.
The Solid bindings observe a group's own DOM (the elements between the group
element and its children's elements), so keyed `<For>` reordering and
conditional rendering are handled; DOM changes _inside_ a child never cause a
re-sort, and virtualized groups (ordered by `index`) are not observed at all.
Never rely on registration order.

**Virtualization.** A group with `count` addresses children by `index`;
children may be absent. Moving (or `focusIndex(n)`) to an absent index calls
`onRevealIndex(n)` – scroll there so the item mounts – and focus jumps to the
child as soon as it registers (synchronously if it mounts during the
callback). Until then the old item keeps focus, its handlers (`onBack`,
`onDirection`, `neighbors`, `onSelect`) stay in charge, and further presses
continue from the pending index, so holding a key in a 5000-item row never
stalls. **Focus belongs to the index, not to the DOM node:** if the focused
node is recycled to another `index`, focus does not travel with it (see "Never
lost"). Entering a virtual group without memory lands on its `visibleRange()`
(first, or last when entering from the end), else on the first/last _mounted_
child, else index 0 – never on a far-away `count - 1`.

**Layers (scopes).** Scopes form a stack. Activating a scope moves focus into
it (its last focused leaf if it had one) as soon as it has focusable content –
a screen whose content loads asynchronously is entered when the content
arrives, unless the user navigated elsewhere in the meantime. Deactivating or
unmounting a scope returns focus exactly to the leaf that was focused when it
was activated (also when sibling modals are closed out of order). A trapping
scope (`trap`, default for scopes) is modal: navigation, pointer hover, wheel,
`focus()` and the bubbling of `onDirection`, `onBack`, `onSelect` and `onWheel`
stop at its boundary. A scope only counts while all its ancestor scopes
are active: a sheet inside a screen that the router deactivates stops trapping.
Screens of the stack router are non-trapping scopes (`trap={false}`): an
inactive screen is unreachable but remembers its focus. Scope changes are
resolved in a microtask, so the router may activate/deactivate in any order.

**Never lost.** When the focused node is removed, disabled or recycled, focus
moves at once to a _mounted_ replacement: the next focusable sibling (the item
that slides into its place), else the previous one, else up the tree, else into
the top scope. In a virtualized group the lost index is remembered (and
revealed if nothing is mounted at all, e.g. while items are refetched): when
it mounts again, focus returns there – unless the user navigated meanwhile.

**Reasons.** `onFocus(reason)` and `onChildFocus(index, child, reason)` tell why
focus moved: `'navigation'` (D-pad: animate scrolling), `'pointer'` (hover or
click: do **not** scroll, the content would slide away under the pointer),
`'restore'` (scope opened/closed, repair, remembered index re-mounted: jump
without animation), `'programmatic'` (`focus()` / `focusIndex()`).

**Logical rects.** Geometric decisions (entering a row from above/below without
memory, `free` groups) read `getRect()`. By default that is
`getBoundingClientRect()`, which is distorted by running `translate3d`
animations and by the focus scale. Virtualized rows should pass a `getRect`
that returns the _final_ layout position (index × pitch − target scroll offset),
see the examples.

**Input.** The input controller repeats held D-pad keys itself (initial delay,
then accelerating down to a minimum interval; OS repeats are ignored except as
proof that the key is still held) and runs at most one focus move per
animation frame. OK fires `onSelect` on release; held ≥ 500 ms it fires
`onLongSelect` instead (if there is one). Select, long select and back bubble
from the focused leaf outwards (up to the modal boundary). Media keys go to a
handler stack. Lost `keyup` events are survived: a held direction stops when
OS repeats stop arriving (or after `maxHold` on remotes without OS repeat),
everything resets on window `blur` and when the document becomes hidden (no
long press fires in the background), and OK/back/media accept a new press
after a lost keyup.

**`preventDefault` policy.** D-pad and OK keys are **always** prevented
(keydown and keyup), even when focus cannot move or nothing handles OK: on the
TV they must never scroll the page or activate a native element. Back and
media keys are prevented only when handled (including their OS repeats and
keyup), so an unhandled Back reaches the platform. A click is prevented only
if a select handler ran; the wheel only if an `onWheel` returned `true`.

**Pointer.** The pointer controller focuses what the pointer moves over – but
after D-pad input only once the pointer really moved (so scrolling content
under a resting Magic Remote cursor never steals focus); click = focus +
select; the wheel is offered to the nearest group with `onWheel`. A Magic
Remote sends keydown(OK) → click → keyup(OK) for one press while its cursor is
visible: the click is ignored (the key press selects / long-selects), as is a
click up to 100 ms after the OK key was released.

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
  type FocusReason,
  type Rect,
} from '@cleanfin/focus';
```

### `<FocusProvider>`

```ts
interface FocusProviderProps {
  manager?: FocusManager; // default: a new one
  mapKey?: (event: KeyboardEvent) => InputAction | null; // platform.mapKey; no keys without it
  input?: Omit<InputControllerOptions, 'mapKey'>; // repeat, watchdog, longPressMs, onUnhandledBack …
  pointer?: PointerControllerOptions | false; // false = no pointer handling
  children?: JSX.Element;
}
```

Wrap the app once: `<FocusProvider mapKey={platform.mapKey} input={{ onUnhandledBack: showExitDialog }}>`.
Props are read once.

### `createFocusable(options?) → Focusable`

```ts
interface FocusableOptions {
  id?: string; // global id (neighbors, manager.focus('id')); should be unique
  disabled?: MaybeAccessor<boolean | undefined>;
  index?: MaybeAccessor<number | undefined>; // required inside virtualized groups
  neighbors?: Partial<Record<Direction, NeighborOverride>>; // node | id | null (= block) | () => …
  getRect?: () => Rect | null; // default: ref element's getBoundingClientRect(); see "Logical rects"
  onFocus?: (reason: FocusReason) => void;
  onBlur?: () => void;
  onSelect?: (target: FocusLeaf) => void; // OK released / clicked
  onLongSelect?: (target: FocusLeaf) => void; // OK held ≥ 500 ms (then no onSelect)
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
type FocusReason = 'navigation' | 'pointer' | 'restore' | 'programmatic';
interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
} // DOMRect fits
```

Registers immediately in the nearest group, unregisters (and releases its
element) on cleanup. Callbacks are read live, so you can pass `props` getters
(`get onSelect() { return props.onSelect; }`).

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
  visibleRange?: () => { first: number; last: number } | null | undefined; // virtualized: entry point
  onChildFocus?: (index: number, child: FocusNode, reason: FocusReason) => void; // scroll-in-view hook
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
enters/leaves its subtree. `onChildFocus` fires when the focused child changes
(and when focus enters the group): `index` is the explicit `index` in
virtualized groups, else the position in order; it is never negative.
`onSelect` / `onLongSelect` / `onBack` / `onDirection` of a group are
**bubbling** handlers: they run for focused descendants without their own
handler, `target.index` tells which card – one handler per row instead of one
closure per card. `onSelect`/`onLongSelect`: the first handler found handles
it; `onBack`/`onDirection`: bubbling continues until one returns `true`.

With `createFocusGroup`, put `ref` on the group element and wrap the children
in `<group.Provider>` – otherwise they register in the parent (development
builds warn about both).

### `<FocusScope>` / `createFocusScope(options?)`

Same as a group plus:

```ts
interface FocusScopeOptions extends FocusGroupOptions {
  active?: MaybeAccessor<boolean>; // default true
  parent?: FocusContainer; // read once; see below
}
```

`trap` defaults to `true` (modal). Mount it (or set `active`) to open, unmount
(or `active={false}`) to close; focus restoration is automatic. **Modal scopes
register in the topmost active scope** (`manager.activeScope()`), not where
they are declared: a sheet opened from a card never becomes a child of the
card's row (no slot in the row, no `onChildFocus`, and the row's bubbling
handlers do not apply inside it). Pass `parent` to place it explicitly.
Non-trapping scopes (screens: `<FocusScope trap={false} active={isTop()}>`)
register in the surrounding group. Portals are fine.

### Hooks

```ts
useFocusManager(): FocusManager
useFocusParent(): FocusContainer                 // nearest group (or root)
useInputMode(): Accessor<'keys' | 'pointer'>
useFocusedNode(): Accessor<FocusLeaf | null>     // changes on every move – avoid in hot UI
useMediaHandler(handler: (action: MediaAction) => unknown): void // true = handled; lifetime of owner
```

`MediaAction` = `'play' | 'pause' | 'playPause' | 'stop' | 'fastForward' | 'rewind'`.

#### Text input mode

```ts
useTextInput(onEdit: (edit: TextEdit) => unknown, options?: { owner?: FocusNode }): void
// TextEdit = { type: 'insert'; text: string } | { type: 'delete' }
```

While a handler is registered, physical typing reaches it **wherever the focus is**,
without a native `<input>` or the system IME: printable keys and Space insert,
Backspace/Delete delete. These keys (and their keyups) are consumed before
navigation, so Backspace edits instead of going back; Escape / webOS Back (461),
arrows and Enter keep working as usual. A handler is active only while its owner
(default: the nearest group) is inside the topmost active scope: a screen pushed
on top or a modal menu silences it. The newest active handler wins. Modifier
chords, IME composition (`keyCode 229`) and native editable targets are ignored.
Core: `manager.pushTextInput({ owner, onEdit }) → dispose`, `isTextInputActive()`,
`textInput(edit)`; `textEditFromKey(event)` maps a `KeyboardEvent`.

### CSS hooks

| Attribute                         | Where                                 |
| --------------------------------- | ------------------------------------- |
| `data-focused`                    | element of the focused leaf           |
| `data-focus-within`               | every group/scope element on the path |
| `data-input-mode="keys\|pointer"` | `<html>` (configurable `modeElement`) |

Show focus-dependent parts (titles, buttons) with these attributes and CSS
(`opacity`, `transform`), **never** by rendering different DOM on focus
(`<Show when={focused()}>`): that costs a DOM insertion per move on a slow TV
and makes the layout jump.

## Core API (framework-agnostic, no DOM)

```ts
createFocusManager(options?: {
  compareOrder?: (a: FocusNode, b: FocusNode) => number; // default creation order
  schedule?: (cb: () => void) => void;                   // default queueMicrotask
  rootOrientation?: Orientation;                         // default 'vertical'
  onNavigate?: (event: NavigateEvent) => void;           // feedback hook, see below
}): FocusManager

interface FocusManager {
  readonly root: FocusScopeNode;                           // always active, trapping
  readonly focused: Subscribable<FocusLeaf | null>;
  readonly inputMode: Subscribable<'keys' | 'pointer'>;
  createLeaf(parent: FocusContainer | null, options?: FocusNodeOptions): FocusLeaf;
  createContainer(parent: FocusContainer | null, options?: FocusContainerOptions): FocusContainer;
  createScope(parent: FocusContainer | null, options?: CoreFocusScopeOptions): FocusScopeNode;
  getById(id: string): FocusNode | undefined;   // duplicates: the latest registered wins
  activeScope(): FocusScopeNode;                // topmost active scope (root if none)
  focus(target: FocusNode | string, reason?: FocusReason): boolean;   // default 'programmatic'
  focusIndex(container: FocusContainer, index: number, reason?: FocusReason): boolean;
  move(dir: Direction, options?: { repeat?: boolean }): boolean;
  select(): boolean;                // bubbling onSelect
  longSelect(): boolean;            // bubbling onLongSelect; false if none
  back(fallback?: () => unknown): boolean; // fallback: true = handled, BACK_SWALLOWED = consumed
  media(action: MediaAction): boolean;
  wheel(target: FocusNode | null, input: WheelInput): boolean; // null = focused leaf
  dispatch(action: InputAction): boolean;
  pushMediaHandler(handler: MediaHandler): () => void;   // returns remove()
  setInputMode(mode: InputMode): void;
  setSelectKeyDown(down: boolean): void;          // input controller → pointer controller
  isSelectKeyActive(graceMs?: number): boolean;   // OK down or released < graceMs (100) ago
  setOrderComparator(compare: (a: FocusNode, b: FocusNode) => number): void;
  flush(): void;                    // run deferred resolution now (tests)
}

interface FocusNode {
  kind: 'leaf' | 'container'; id; parent; index; disabled; alive;
  hasFocus: boolean;                // leaf: focused; container: focus within
  options: FocusNodeOptions;        // callbacks are read from here live
  focus(reason?: FocusReason): boolean;
  update(patch: { disabled?; index? }): void;
  remove(): void;
}
interface FocusContainer extends FocusNode {
  orientation; count; isScope; size;
  childAt(position: number): FocusNode | undefined;
  focusIndex(index: number, reason?: FocusReason): boolean;
  invalidateOrder(): void;          // child order changed without re-registration
  update(patch: { …; orientation?; columns?; rememberLast?; preferredChild?; trap?; count? }): void;
}
interface FocusScopeNode extends FocusContainer { active: boolean; setActive(active: boolean): void }
```

`onNavigate` reports what a command did, after it took effect, as
`{ type, inputMode, repeat, direction? }` (UI sounds use it):

| `type`    | when                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `move`    | `move()` moved focus or requested a reveal; a consuming `onDirection` only if focus changed                               |
| `blocked` | a move hit a real edge (nothing there, trap, `null` neighbour) – not when nothing is focused or a modal waits for content |
| `select`  | a select / long-select handler ran (not when `canSelect` swallowed it)                                                    |
| `back`    | a node's `onBack` or the `back()` fallback handled Back (not `BACK_SWALLOWED`)                                            |

`inputMode` is `pointer` for clicks; `repeat` is set by the input controller
for moves of a held key.

Core options are the `FocusableOptions` / `FocusGroupOptions` above with plain
values (`getRect`, `visibleRange`, `onRevealIndex` and all `on…` callbacks are
read live); scopes additionally take `active?: boolean`. The core never
chooses a scope's parent: `createScope(parent, …)` registers exactly there.

DOM helpers:

```ts
createInputController(manager, {
  mapKey, target?, window?, document?, repeat?, watchdog?, longPressMs?, onUnhandledBack?, requestFrame?,
}): { dispose() }
createPointerController(manager, { target?, modeElement?, moveThreshold? }): { dispose() }
DEFAULT_KEY_REPEAT   // { initialDelay: 400, interval: 150, acceleration: 0.85, minInterval: 50 }
DEFAULT_KEY_WATCHDOG // { factor: 4, minTimeout: 250, maxHold: 10000, staleAfter: 1000 }
SELECT_KEY_CLICK_GRACE_MS // 100
bindElement(node, el), nodeFromElement(el), getElement(node), compareDomOrder, elementRect(node),
directionalScore(from, to, dir, strict?)
```

Watchdog: once OS repeat keydowns were seen for a held direction, it counts as
released when none arrived for `factor` × the measured OS repeat interval (at
least `minTimeout` ms); without OS repeats it repeats for at most `maxHold` ms.
On platforms that do not set `KeyboardEvent.repeat`, a second keydown of
OK/back/media without keyup counts as a new press after `staleAfter` ms.

## Examples

### Card and virtualized row (logical rects, reasons, one handler per row)

```tsx
const PITCH = 260; // card width + gap
const CARD_W = 240;
const CARD_H = 360;
const PAD_LEFT = 96;
const VISIBLE = 7; // cards fully on screen

function Card(props: { item: Item; index: number; rect: (index: number) => Rect }) {
  const f = createFocusable({
    index: () => props.index,
    getRect: () => props.rect(props.index), // logical: no layout read, no transform/scale
  });
  // .card[data-focused] { transform: scale(1.06) }
  // .card .title { opacity: 0 }  .card[data-focused] .title { opacity: 1 }   ← CSS, not <Show>
  return (
    <div ref={f.ref} class="card">
      <img src={props.item.poster} />
      <span class="title">{props.item.name}</span>
    </div>
  );
}

function Row(props: { row: RowData; top: () => number /* logical viewport top */ }) {
  const count = () => props.row.items.length;
  const maxFirst = () => Math.max(0, count() - VISIBLE);
  const [first, setFirst] = createSignal(0); // TARGET scroll position, in cards
  const [animate, setAnimate] = createSignal(true);
  const scrollTo = (i: number, reason: FocusReason) => {
    if (reason === 'pointer') return; // never slide the row under the pointer
    const target = Math.min(Math.max(i - 1, 0), maxFirst());
    if (i >= first() && i < first() + VISIBLE && reason !== 'restore') return; // already visible
    setAnimate(reason !== 'restore'); // restore: jump without animation
    setFirst(target);
  };
  const mounted = createMemo(() => {
    const from = Math.max(0, first() - 2);
    const to = Math.min(count(), first() + VISIBLE + 2);
    return Array.from({ length: to - from }, (_, k) => from + k);
  });
  const rect = (i: number): Rect => {
    const left = PAD_LEFT + (i - first()) * PITCH;
    const top = props.top();
    return { left, top, right: left + CARD_W, bottom: top + CARD_H };
  };
  const group = createFocusGroup({
    orientation: 'horizontal',
    count,
    onChildFocus: (i, _card, reason) => scrollTo(i, reason),
    onRevealIndex: (i) => scrollTo(i, 'navigation'), // mounts it (synchronously is fine)
    visibleRange: () => ({ first: first(), last: Math.min(count(), first() + VISIBLE) - 1 }),
    onSelect: (card) => openDetail(props.row.items[card.index ?? 0]),
    onLongSelect: (card) => openMenu(props.row.items[card.index ?? 0]),
    onWheel: (w) => {
      if (w.deltaX === 0) return false; // vertical wheel: let the list scroll
      setAnimate(true);
      setFirst((f) => Math.min(Math.max(f + Math.sign(w.deltaX), 0), maxFirst()));
      return true;
    },
  });
  return (
    <div ref={group.ref} class="row">
      <div
        class="track"
        classList={{ animate: animate() }} // .track.animate { transition: transform 200ms }
        style={{ transform: `translate3d(${-first() * PITCH}px,0,0)` }}
      >
        <group.Provider>
          <For each={mounted()}>
            {(i) => <Card item={props.row.items[i]} index={i} rect={rect} />}
          </For>
        </group.Provider>
      </div>
    </div>
  );
}
```

`<For each={mounted()}>` over indices creates one card per index, so a card's
`index` never changes. If you recycle a fixed pool of card components instead,
update their `index` – focus stays with the index (it moves to a visible card
and returns when the index is mounted again).

### Vertical list of rows

```tsx
const ROW_PITCH = 440;
const LIST_TOP = 180;

function Home() {
  const [y, setY] = createSignal(0); // target offset of the list, px
  const [animate, setAnimate] = createSignal(true);
  const list = createFocusGroup({
    orientation: 'vertical',
    onChildFocus: (rowIndex, _row, reason) => {
      if (reason === 'pointer') return;
      setAnimate(reason !== 'restore');
      setY(rowIndex * ROW_PITCH);
    },
    onWheel: (w) => {
      setAnimate(true);
      setY((v) => clamp(v + w.deltaY, 0, maxY()));
      return true;
    },
  });
  return (
    <div ref={list.ref} class="list">
      <div
        class="track"
        classList={{ animate: animate() }}
        style={{ transform: `translate3d(0,${-y()}px,0)` }}
      >
        <list.Provider>
          <For each={rows()}>
            {(row, i) => <Row row={row} top={() => LIST_TOP + i() * ROW_PITCH - y()} />}
          </For>
        </list.Provider>
      </div>
    </div>
  );
}
```

Moving down from card 7 of row 1 restores row 2's last focused card, or (first
visit) the card nearest to card 7 – computed from the logical rects, so a
running scroll animation or the focus scale cannot pick the wrong card.

### Top bar outside the screens (stack router)

```tsx
function App() {
  return (
    <FocusProvider mapKey={platform.mapKey} input={{ onUnhandledBack: showExitDialog }}>
      <FocusGroup orientation="horizontal" class="top-bar">
        <NavButton label="Home" onSelect={() => router.reset('home')} />
        <NavButton label="Search" onSelect={() => router.push('search')} />
      </FocusGroup>
      <For each={router.stack()}>
        {(entry, i) => (
          <FocusScope
            trap={false}
            active={i() === router.stack().length - 1}
            class="screen"
            onBack={() => router.pop()} // returns true if it popped
          >
            <Dynamic component={entry.component} {...entry.params} />
          </FocusScope>
        )}
      </For>
    </FocusProvider>
  );
}
```

The top bar and the screens are siblings in the (vertical) root: up from a
screen's first row enters the top bar, down returns to the same card; inactive
screens are skipped. Pushing a screen activates its scope; while its content
loads, focus stays where it was (if the old screen is removed, it moves to the
top bar), and focus enters the new screen as soon as its content registers –
unless the user navigated in the meantime. Popping restores the previous
screen's focus.

### Modal sheet (long-press context menu)

```tsx
function HomeScreen() {
  const [menuFor, setMenuFor] = createSignal<Item | null>(null);
  // Rows call setMenuFor from their onLongSelect (see the row example).
  return (
    <>
      <Rows onLongSelect={setMenuFor} />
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
      </Show>
    </>
  );
}
```

While open, focus cannot leave the sheet (D-pad, hover, wheel, `focus()`), and
`onDirection`/`onBack`/`onSelect` of the screen behind it do not run; when it
unmounts, focus returns to the card that opened it. Declaring the sheet inside
a card component works the same way (modal scopes register in the active
scope, not in the row).

## Notes

- Deferred work (scope changes, removal of the focused node) is resolved in a
  microtask; `move/select/back/focus` flush it first. Tests can call `manager.flush()`.
- Layout is read only for geometric decisions (entering a row from above/below
  without memory, `free` groups), always all reads before any write. Give
  groups in `free` containers a `ref` (or `getRect`) so they have a rect.
- `onDirection` handlers bubble from the leaf outwards too; a player scrub bar
  can consume left/right while up/down still navigate.
- Development builds (`import.meta.env.DEV`; the checks are removed from
  production bundles) warn about: duplicate ids, children without `index` in a
  group with `count`, a group without `ref`, and children rendered inside a
  group's element but registered outside it (forgotten `group.Provider`).
