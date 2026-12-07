import { createContext, useContext } from 'solid-js';
import type { StageOrigin } from './context';

/** What a list remembers per section while it is unmounted. */
export interface SectionMemory {
  /** Last focused item index. */
  index: number;
  /** Horizontal scroll offset (px). */
  offset: number;
  /** The rail's `resetKey` when this was remembered (stale memory is ignored). */
  resetKey?: unknown;
}

/**
 * Provided by `RailList` to each section it renders. A `Rail` inside uses it
 * for its logical rects (the section's untransformed position), to restore
 * its position after being re-mounted, and to report the focused item.
 */
export interface SectionContext {
  /** Section index in the list. */
  index: number;
  /** Logical client origin of the section's top-left (final layout, no running animation). */
  origin(): StageOrigin | null;
  memory(): SectionMemory | undefined;
  remember(state: SectionMemory): void;
  /** The focused item of this section changed (the list debounces it). */
  report(item: unknown, itemIndex: number): void;
}

export const SectionContext = createContext<SectionContext>();

export function useSection(): SectionContext | undefined {
  return useContext(SectionContext);
}
