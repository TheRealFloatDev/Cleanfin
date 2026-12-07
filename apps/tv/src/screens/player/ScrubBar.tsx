import type { Chapter, MediaSegment, TrickplayInfo } from '@cleanfin/core';
import { createFocusable, type Direction } from '@cleanfin/focus';
import { For, Show, type JSX } from 'solid-js';
import { TrickplayPreview } from './TrickplayPreview';

/** Focus id of the bar (a pointer target; the D-pad works on the surface). */
export const SCRUB_BAR_ID = 'player-scrub-bar';

/** Width of the bar on the stage (safe area left and right). */
export const BAR_WIDTH = 1740;

export interface ScrubBarProps {
  /** Played fraction 0…1 (the scrub preview while scrubbing). */
  fraction: number;
  /** Buffered fraction 0…1. */
  buffered: number;
  /** Origin of a running scrub (ghost marker), 0…1. */
  origin: number | undefined;
  durationSeconds: number | undefined;
  chapters: readonly Chapter[];
  segments: readonly MediaSegment[];
  trickplay: TrickplayInfo | undefined;
  /** Preview position (scrub or pointer hover), seconds. */
  previewSeconds: number | undefined;
  previewLabel: string;
  /** Pointer over the bar: position in seconds (undefined = left). */
  onHover: (seconds: number | undefined) => void;
  /** OK / click while the pointer is over the bar. */
  onPointerSelect: (seconds: number) => void;
  /** OK with the D-pad while the bar happens to be focused (pointer left it there). */
  onSelect: () => void;
  onDirection: (dir: Direction) => boolean;
  /** Whether the pointer currently drives the UI. */
  pointerMode: () => boolean;
}

const clamp01 = (value: number): number => (value > 0 ? (value < 1 ? value : 1) : 0);

/**
 * The scrub bar: buffer and progress are `scaleX` transforms (no layout per
 * position update), chapter ticks and segment ranges are static. It is a
 * focus leaf only for the pointer: hovering previews (trickplay), OK/click
 * seeks to the hovered position.
 */
export function ScrubBar(props: ScrubBarProps): JSX.Element {
  let element: HTMLDivElement | undefined;
  let rect: { left: number; width: number } | undefined;
  let hoverSeconds: number | undefined;

  const secondsAt = (clientX: number): number | undefined => {
    const duration = props.durationSeconds;
    if (!rect || duration === undefined || !(duration > 0) || rect.width <= 0) return undefined;
    return clamp01((clientX - rect.left) / rect.width) * duration;
  };

  const focusable = createFocusable({
    id: SCRUB_BAR_ID,
    onSelect: () => {
      if (props.pointerMode() && hoverSeconds !== undefined) props.onPointerSelect(hoverSeconds);
      else props.onSelect();
    },
    onDirection: (dir) => props.onDirection(dir),
  });

  const pct = (seconds: number): number => {
    const duration = props.durationSeconds;
    return duration && duration > 0 ? clamp01(seconds / duration) * 100 : 0;
  };

  return (
    <div
      ref={(el) => {
        element = el;
        focusable.ref(el);
      }}
      class="scrub"
      data-testid="player-scrubbar"
      onMouseEnter={() => {
        // One layout read per hover (the stage may be scaled).
        const r = element?.getBoundingClientRect();
        rect = r ? { left: r.left, width: r.width } : undefined;
      }}
      onMouseMove={(e) => {
        hoverSeconds = secondsAt(e.clientX);
        props.onHover(hoverSeconds);
      }}
      onMouseLeave={() => {
        hoverSeconds = undefined;
        props.onHover(undefined);
      }}
    >
      <TrickplayPreview
        info={props.trickplay}
        seconds={props.previewSeconds}
        label={props.previewLabel}
        x={
          clamp01(
            props.previewSeconds !== undefined && props.durationSeconds
              ? props.previewSeconds / props.durationSeconds
              : 0,
          ) * BAR_WIDTH
        }
        barWidth={BAR_WIDTH}
      />
      <div class="scrub__track">
        <For each={props.segments}>
          {(segment) => (
            <div
              class="scrub__segment"
              style={{
                left: `${String(pct(segment.startSeconds))}%`,
                width: `${String(pct(segment.endSeconds) - pct(segment.startSeconds))}%`,
              }}
            />
          )}
        </For>
        <div
          class="scrub__buffer"
          style={{ transform: `scaleX(${String(clamp01(props.buffered))})` }}
        />
        <div
          class="scrub__fill"
          style={{ transform: `scaleX(${String(clamp01(props.fraction))})` }}
        />
        <For each={props.chapters.filter((c) => c.startSeconds > 1)}>
          {(chapter) => (
            <div class="scrub__chapter" style={{ left: `${String(pct(chapter.startSeconds))}%` }} />
          )}
        </For>
        <Show when={props.origin !== undefined}>
          <div
            class="scrub__origin"
            style={{
              transform: `translate3d(${String(clamp01(props.origin ?? 0) * BAR_WIDTH)}px, 0, 0)`,
            }}
          />
        </Show>
      </div>
      <div
        class="scrub__head"
        style={{ transform: `translate3d(${String(clamp01(props.fraction) * BAR_WIDTH)}px, 0, 0)` }}
      />
    </div>
  );
}
