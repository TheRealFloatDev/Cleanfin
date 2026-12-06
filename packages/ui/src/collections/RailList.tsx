import { createFocusGroup, useInputMode } from '@cleanfin/focus';
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  untrack,
  type JSX,
} from 'solid-js';
import { stage, timing, tile } from '../tokens/tokens';
import { cx } from '../util/cx';
import { createSettler } from '../util/settle';
import { createOriginReader, type StageOrigin } from './context';
import { railHeight, type RailKind } from './Rail';
import { createAxisScroller, createLag } from './scroller';
import { SectionContext, type SectionMemory } from './section-context';
import { clamp, prefixOffsets, sectionWindow } from './virtual';
import './rail-list.css';

export interface RailListSection {
  /**
   * Stable, unique key. A section is mounted once per key: sections may be
   * inserted, removed or reordered and the others keep their DOM, focus and
   * scroll position.
   */
  key: string;
  /** Height in px including the spacing to the next section. */
  height: number;
  /** Content: a `Rail`, a hero area with buttons, anything focusable. Called once per mount. */
  render: () => JSX.Element;
}

/** The (debounced) focus report of a `RailList`. */
export interface RailListFocus {
  sectionIndex: number;
  sectionKey: string;
  /** Item reported by a Rail in the section; `undefined` for other sections. */
  item: unknown;
  /** Index of the item in its rail, -1 for other sections. */
  itemIndex: number;
}

/** Imperative handle of a `RailList` (`apiRef`). */
export interface RailListApi {
  /**
   * Scrolls to the very top and focuses the first section (default `focus:
   * true`). Returns `false` if there is nothing to focus.
   */
  scrollToTop(options?: { focus?: boolean; animate?: boolean }): boolean;
  /**
   * Scrolls the section with `key` to the anchor and (default) focuses it.
   * Returns `false` for an unknown key.
   */
  scrollToSection(key: string, options?: { focus?: boolean; animate?: boolean }): boolean;
  /** Key of the focused (or last focused) section. */
  focusedKey(): string | undefined;
}

export interface RailListProps {
  sections: readonly RailListSection[];
  /** y (px from the list top) where the focused section's top is held (default 480). Section 0 always sits at 0. */
  anchor?: number;
  /** Visible height (default stage height 1080). */
  viewportHeight?: number;
  /** Extra px rendered above/below the viewport (default 400). */
  overscan?: number;
  /** Fade out sections that scrolled above the anchor (default true; e.g. under a hero text). */
  fadeAbove?: boolean;
  /** Focused section/item after `settleMs` of focus rest (hero updates without flicker). */
  onFocusSettled?: (focus: RailListFocus) => void;
  /** Focus moved (not debounced). */
  onFocusChange?: (focus: RailListFocus) => void;
  /** Debounce of `onFocusSettled` (default token `timing.settle` = 300 ms). */
  settleMs?: number;
  /** The list is scrolled to the very top (show the top bar) – called on change. */
  onAtTopChange?: (atTop: boolean) => void;
  /** Receives the imperative API (scroll to top / to a section). */
  apiRef?: (api: RailListApi) => void;
  id?: string;
  class?: string;
  style?: JSX.CSSProperties;
}

/** Height of a rail section in a RailList (rail + row gap). */
export function railSectionHeight(kind: RailKind, hasTitle = true): number {
  return railHeight(kind, hasTitle) + tile.rowGap;
}

const WHEEL_THROTTLE_MS = 220;

/**
 * Vertical, virtualized list of sections (rails, a hero area, …). Scrolls with
 * a translated track; the focused section is held at a fixed anchor height.
 * Only sections near the viewport are mounted (keyed by `section.key`); each
 * section's focused index and horizontal offset are remembered while it is
 * unmounted. Reports the focused item debounced (`onFocusSettled`) and
 * whether the list is at the top.
 */
export function RailList(props: RailListProps): JSX.Element {
  const inputMode = useInputMode();
  const count = (): number => props.sections.length;
  const starts = createMemo(() => prefixOffsets(props.sections.map((s) => s.height)));
  const indexByKey = createMemo(() => {
    const map = new Map<string, number>();
    props.sections.forEach((s, i) => map.set(s.key, i));
    return map;
  });
  const indexOf = (key: string): number => indexByKey().get(key) ?? -1;
  const viewport = (): number => props.viewportHeight ?? stage.height;
  const anchor = (): number => props.anchor ?? 480;
  const memory = new Map<string, SectionMemory>();
  const lastItem = new Map<string, { item: unknown; index: number }>();

  const offsetFor = (i: number): number =>
    i <= 0 ? 0 : Math.max(0, (starts()[i] ?? 0) - anchor());
  const maxScroll = (): number => offsetFor(count() - 1);

  const scroller = createAxisScroller({ axis: 'y', initial: 0 });
  const [target, setTarget] = createSignal(0);
  const [lag, updateLag] = createLag(scroller);
  const [focusedKey, setFocusedKey] = createSignal<string | undefined>(
    untrack(() => props.sections[0]?.key),
  );
  const focusedSection = (): number => {
    const key = focusedKey();
    const i = key === undefined ? -1 : indexOf(key);
    return i < 0 ? 0 : i;
  };

  const scrollTo = (offset: number, animate: boolean): void => {
    const next = clamp(offset, 0, maxScroll());
    scroller.to(next, animate);
    batch(() => {
      updateLag(viewport());
      setTarget(next);
    });
  };

  // Sections inserted/removed/resized: keep the focused section where it is.
  createEffect(
    on(
      starts,
      () => {
        const key = untrack(focusedKey);
        const i = key === undefined ? -1 : untrack(() => indexOf(key));
        const offset = i < 0 ? Math.min(untrack(target), maxScroll()) : offsetFor(i);
        if (offset !== untrack(target)) scrollTo(offset, false);
      },
      { defer: true },
    ),
  );

  // At-top reporting (on change only).
  const atTop = createMemo(() => target() <= 0);
  createEffect(
    on(atTop, (top) => {
      props.onAtTopChange?.(top);
    }),
  );

  const settler = createSettler<RailListFocus>(
    untrack(() => props.settleMs ?? timing.settle),
    (focus) => props.onFocusSettled?.(focus),
    (a, b) => a.sectionKey === b.sectionKey && a.item === b.item,
  );
  onCleanup(() => {
    settler.cancel();
  });

  const report = (sectionIndex: number): void => {
    const section = props.sections[sectionIndex];
    if (!section) return;
    const last = lastItem.get(section.key);
    const focus: RailListFocus = {
      sectionIndex,
      sectionKey: section.key,
      item: last?.item,
      itemIndex: last?.index ?? -1,
    };
    props.onFocusChange?.(focus);
    settler.push(focus);
  };

  const mounted = createMemo(
    () => {
      const t = target();
      const l = lag();
      const over = props.overscan ?? 400;
      const w = sectionWindow(starts(), Math.min(t, t + l), viewport() + Math.abs(l), over, over);
      const out: string[] = [];
      for (let i = w.first; i <= w.last; i++) {
        const key = props.sections[i]?.key;
        if (key !== undefined) out.push(key);
      }
      return out;
    },
    [],
    { equals: sameKeys },
  );

  let listEl: HTMLElement | undefined;
  const listOrigin = createOriginReader(() => listEl);
  const originOf = (i: number): StageOrigin | null => {
    const o = listOrigin();
    if (!o) return null;
    return { left: o.left, top: o.top + ((starts()[i] ?? 0) - target()) * o.scale, scale: o.scale };
  };

  let lastWheel = -Infinity;
  const group = createFocusGroup({
    get id() {
      return props.id;
    },
    orientation: 'vertical',
    count,
    onChildFocus: (index, _child, reason) => {
      setFocusedKey(props.sections[index]?.key);
      report(index);
      if (reason === 'pointer') return;
      if (reason === 'restore') {
        if (inputMode() !== 'pointer') scrollTo(offsetFor(index), false);
        return;
      }
      scrollTo(offsetFor(index), true);
    },
    onRevealIndex: (index) => {
      scrollTo(offsetFor(index), true);
    },
    visibleRange: () => {
      const w = sectionWindow(starts(), target(), viewport(), 0, 0);
      return w.last >= w.first ? w : null;
    },
    onWheel: (input) => {
      if (Math.abs(input.deltaY) < Math.abs(input.deltaX) || input.deltaY === 0) return false;
      const now = performance.now();
      if (now - lastWheel < WHEEL_THROTTLE_MS) return true;
      lastWheel = now;
      const dir = Math.sign(input.deltaY);
      for (let i = focusedSection() + dir; i >= 0 && i < count(); i += dir) {
        if (group.focusIndex(i)) break;
      }
      return true;
    },
  });

  const api: RailListApi = {
    scrollToTop: (options = {}) => {
      if (options.focus !== false && count() > 0) {
        for (let i = 0; i < count(); i++) if (group.node.focusIndex(i, 'programmatic')) break;
      }
      scrollTo(0, options.animate !== false);
      return count() > 0;
    },
    scrollToSection: (key, options = {}) => {
      const i = indexOf(key);
      if (i < 0) return false;
      if (options.focus !== false) {
        setFocusedKey(key);
        group.node.focusIndex(i, 'programmatic');
      }
      scrollTo(offsetFor(i), options.animate !== false);
      return true;
    },
    focusedKey: () => focusedKey(),
  };
  // eslint-disable-next-line solid/reactivity -- handed out once, like a ref
  props.apiRef?.(api);

  const isAbove = (i: number): boolean =>
    i < focusedSection() && (starts()[i + 1] ?? 0) <= target() + anchor() + 1;

  return (
    <div
      ref={(el) => {
        listEl = el;
        group.ref(el);
      }}
      class={cx('cf-list', props.fadeAbove !== false && 'cf-list--fade', props.class)}
      style={{ height: `${String(viewport())}px`, ...props.style }}
    >
      <div
        ref={(el) => {
          scroller.attach(el);
        }}
        class="cf-list__track"
      >
        <group.Provider>
          <For each={mounted()}>
            {(key) => {
              const index = createMemo(() => indexOf(key));
              const section = (): RailListSection | undefined => props.sections[index()];
              const ctx: SectionContext = {
                get index() {
                  return index();
                },
                origin: () => originOf(index()),
                memory: () => memory.get(key),
                remember: (state) => {
                  memory.set(key, state);
                },
                report: (item, itemIndex) => {
                  lastItem.set(key, { item, index: itemIndex });
                  if (focusedKey() === key) report(index());
                },
              };
              // Keyed: when sections are inserted above, focus stays in this section.
              const sectionGroup = createFocusGroup({
                index,
                keyed: true,
                orientation: 'vertical',
              });
              return (
                <div
                  class="cf-list__section"
                  data-key={key}
                  data-above={isAbove(index()) ? '' : undefined}
                  style={{
                    transform: `translate(0, ${String(starts()[index()] ?? 0)}px)`,
                    height: `${String(section()?.height ?? 0)}px`,
                  }}
                >
                  <SectionContext.Provider value={ctx}>
                    <div ref={sectionGroup.ref} class="cf-list__group">
                      <sectionGroup.Provider>
                        {untrack(() => section()?.render())}
                      </sectionGroup.Provider>
                    </div>
                  </SectionContext.Provider>
                </div>
              );
            }}
          </For>
        </group.Provider>
      </div>
    </div>
  );
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
