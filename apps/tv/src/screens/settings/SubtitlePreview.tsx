import type { SubtitleCue } from '@cleanfin/core';
import { Artwork } from '@cleanfin/ui';
import { createMemo, Show, type JSX } from 'solid-js';
import type { SubtitleStyle } from '../../settings';
import { SubtitleRenderer } from '../player/SubtitleRenderer';

/** Width of the preview frame; the 1920×1080 player layer is scaled down into it. */
export const PREVIEW_WIDTH = 720;
const PREVIEW_HEIGHT = Math.round((PREVIEW_WIDTH * 9) / 16);
const SCALE = PREVIEW_WIDTH / 1920;

export interface SubtitlePreviewProps {
  style: SubtitleStyle;
  text: string;
  /** Still image behind the line (a backdrop from the library), if any. */
  image?: string;
}

/**
 * The player's own subtitle renderer at full stage size, scaled into a 16:9
 * frame over a still image – so the preview is exactly what the player
 * shows (size, colour, background, position).
 */
export function SubtitlePreview(props: SubtitlePreviewProps): JSX.Element {
  const cues = createMemo<readonly SubtitleCue[]>(() => [
    {
      startSeconds: 0,
      endSeconds: 1,
      text: props.text,
      spans: [{ text: props.text, italic: false, bold: false, underline: false }],
      position: 'bottom',
    },
  ]);
  return (
    <div
      class="st-preview"
      style={{ width: `${String(PREVIEW_WIDTH)}px`, height: `${String(PREVIEW_HEIGHT)}px` }}
      data-testid="settings-subtitle-preview"
    >
      <Show when={props.image}>
        {(src) => (
          <Artwork
            src={src()}
            width={PREVIEW_WIDTH}
            height={PREVIEW_HEIGHT}
            radius={0}
            class="st-preview__image"
          />
        )}
      </Show>
      <div class="st-preview__shade" />
      <div class="st-preview__stage" style={{ transform: `scale(${String(SCALE)})` }}>
        <SubtitleRenderer cues={cues} style={props.style} raised={false} />
      </div>
    </div>
  );
}
