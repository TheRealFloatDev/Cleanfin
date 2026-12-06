import { createFocusGroup, FocusGroup, useInputMode } from '@cleanfin/focus';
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
import { createAxisScroller } from './scroller';
import { SectionContext, type SectionMemory } from './section-context';
import { clamp, prefixOffsets, sectionWindow } from './virtual';
import './rail-list.css';

export interface RailListSection {
  /** Stable key (memory of the scroll position survives re-mounting). */
  key: string;
  /** Height in px including the spacing to the next section. */
  height: number;
  /** Content: a `Rail`, a hero area with buttons, anything focusable. */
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
 * `translate3d`; the focused section is held at a fixed anchor height. Only
 * sections near the viewport are mounted; each section's focused index and
 * horizontal offset are remembered while it is unmounted. Reports the focused
 * item debounced (`onFocusSettled`) and whether the list is at the top.
 */
export function RailList(props: RailListProps): JSX.Element {
  const inputMode = useInputMode();
  const count = (): number => props.sections.length;
  const starts = createMemo(() => prefixOffsets(props.sections.map((s) => s.height)));
  const viewport = (): number => props.viewportHeight ?? stage.height;
  const anchor = (): number => props.anchor ?? 480;
  const memory = new Map<string, SectionMemory>();
  const lastItem = new Map<number, { item: unknown; index: number }>();

  const offsetFor = (i: number): number =>
    i <= 0 ? 0 : Math.max(0, (starts()[i] ?? 0) - anchor());
  const maxScroll = (): number => offsetFor(count() - 1);

  const scroller = createAxisScroller({ axis: 'y', initial: 0 });
  const [target, setTarget] = createSignal(0);
  const [lag, setLag] = createSignal(0);
  const [focusedSection, setFocusedSection] = createSignal(0);

  const scrollTo = (offset: number, animate: boolean): void => {
    const next = clamp(offset, 0, maxScroll());
    scroller.to(next, animate);
    batch(() => {
      setLag(clamp(scroller.lag(), -viewport(), viewport()));
      setTarget(next);
    });
  };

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
    (a, b) => a.sectionIndex === b.sectionIndex && a.item === b.item,
  );
  onCleanup(() => {
    settler.cancel();
  });

  const report = (sectionIndex: number): void => {
    const section = props.sections[sectionIndex];
    if (!section) return;
    const last = lastItem.get(sectionIndex);
    const focus: RailListFocus = {
      sectionIndex,
      sectionKey: section.key,
      item: last?.item,
      itemIndex: last?.index ?? -1,
    };
    props.onFocusChange?.(focus);
    settler.push(focus);
  };

  const mounted = createMemo(() => {
    const t = target();
    const l = lag();
    const over = props.overscan ?? 400;
    const w = sectionWindow(starts(), Math.min(t, t + l), viewport() + Math.abs(l), over, over);
    const out: number[] = [];
    for (let i = w.first; i <= w.last; i++) out.push(i);
    return out;
  });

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
      setFocusedSection(index);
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
            {(i) => {
              const section = (): RailListSection | undefined => props.sections[i];
              const ctx: SectionContext = {
                index: i,
                origin: () => originOf(i),
                memory: () => {
                  const key = section()?.key;
                  return key === undefined ? undefined : memory.get(key);
                },
                remember: (state) => {
                  const key = section()?.key;
                  if (key !== undefined) memory.set(key, state);
                },
                report: (item, itemIndex) => {
                  lastItem.set(i, { item, index: itemIndex });
                  if (focusedSection() === i) report(i);
                },
              };
              return (
                <div
                  class="cf-list__section"
                  data-above={isAbove(i) ? '' : undefined}
                  style={{
                    transform: `translate3d(0, ${String(starts()[i] ?? 0)}px, 0)`,
                    height: `${String(section()?.height ?? 0)}px`,
                  }}
                >
                  <SectionContext.Provider value={ctx}>
                    <FocusGroup index={i} orientation="vertical" class="cf-list__group">
                      {untrack(() => props.sections[i]?.render())}
                    </FocusGroup>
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
