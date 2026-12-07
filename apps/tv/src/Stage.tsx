import { createSignal, onCleanup, onMount, type JSX, type ParentProps } from 'solid-js';

/** Design resolution. All UI is laid out in px for this size. */
export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;

/** Uniform scale factor that fits the stage into the viewport (letterboxed). */
export function stageScale(viewportWidth: number, viewportHeight: number): number {
  return Math.min(viewportWidth / STAGE_WIDTH, viewportHeight / STAGE_HEIGHT);
}

/**
 * Fixed 1920×1080 stage, scaled to the viewport with a CSS transform and
 * centred. On a 1080p TV the scale is exactly 1.
 */
export function Stage(props: ParentProps): JSX.Element {
  const [viewport, setViewport] = createSignal({
    width: window.innerWidth,
    height: window.innerHeight,
  });

  onMount(() => {
    const onResize = (): void => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    onCleanup(() => {
      window.removeEventListener('resize', onResize);
    });
  });

  const transform = (): string => {
    const { width, height } = viewport();
    const scale = stageScale(width, height);
    const x = (width - STAGE_WIDTH * scale) / 2;
    const y = (height - STAGE_HEIGHT * scale) / 2;
    return `translate(${String(x)}px, ${String(y)}px) scale(${String(scale)})`;
  };

  return (
    <div class="stage" style={{ transform: transform() }}>
      {props.children}
    </div>
  );
}
