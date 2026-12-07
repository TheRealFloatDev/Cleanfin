import type { CueSpan, SubtitleCue } from '@cleanfin/core';
import { For, Show, type Accessor, type JSX } from 'solid-js';
import type { SubtitleStyle } from '../../settings';

export interface SubtitleRendererProps {
  /** Active cues (the controller keeps the same array while nothing changes). */
  cues: Accessor<readonly SubtitleCue[]>;
  style: SubtitleStyle;
  /** Lift above the OSD while it is visible. */
  raised: boolean;
  /** Keep bottom cues left of the next-up card while it is shown. */
  narrow?: boolean;
}

function Span(props: { span: CueSpan }): JSX.Element {
  // Text nodes only (never innerHTML): cue text is untrusted.
  const lines = (): string[] => props.span.text.split('\n');
  const content = (): JSX.Element => (
    <For each={lines()}>
      {(line, i) => (
        <>
          <Show when={i() > 0}>
            <br />
          </Show>
          {line}
        </>
      )}
    </For>
  );
  return (
    <Show when={props.span.italic || props.span.bold || props.span.underline} fallback={content()}>
      <span
        classList={{
          subs__i: props.span.italic,
          subs__b: props.span.bold,
          subs__u: props.span.underline,
        }}
      >
        {content()}
      </span>
    </Show>
  );
}

/**
 * Client-rendered text subtitles (WebVTT from the server). Bottom centre in
 * the safe area, top for cues positioned there; moves up (transform) while
 * the OSD is visible. The DOM only changes when the set of active cues does.
 */
export function SubtitleRenderer(props: SubtitleRendererProps): JSX.Element {
  const bottom = (): readonly SubtitleCue[] => props.cues().filter((c) => c.position !== 'top');
  const top = (): readonly SubtitleCue[] => props.cues().filter((c) => c.position === 'top');
  const block = (list: () => readonly SubtitleCue[], where: 'top' | 'bottom'): JSX.Element => (
    <div class={`subs__block subs__block--${where}`}>
      <For each={list()}>
        {(cue) => (
          <div class="subs__cue">
            <span class="subs__text">
              <For each={cue.spans}>{(span) => <Span span={span} />}</For>
            </span>
          </div>
        )}
      </For>
    </div>
  );
  return (
    <div
      class={`subs subs--${props.style.size} subs--${props.style.background} subs--${props.style.color} subs--${props.style.position}`}
      classList={{ 'subs--raised': props.raised, 'subs--narrow': props.narrow === true }}
      data-testid="player-subtitles"
      aria-live="off"
    >
      {block(top, 'top')}
      {block(bottom, 'bottom')}
    </div>
  );
}
