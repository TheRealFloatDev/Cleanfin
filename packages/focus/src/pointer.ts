import { nodeFromElement } from './dom';
import type { FocusContainer, FocusManager, FocusNode } from './manager';

export interface PointerControllerOptions {
  /** Where mouse events are listened for. Default `document`. */
  target?: EventTarget;
  /** Element that receives `data-input-mode`. Default `document.documentElement`. */
  modeElement?: Element | null;
  /**
   * Minimum pointer travel (px) that counts as real movement after D-pad
   * input. Prevents a resting pointer from stealing focus. Default 4.
   */
  moveThreshold?: number;
}

export interface PointerController {
  dispose(): void;
}

function leafAt(target: EventTarget | null): FocusNode | null {
  const node = nodeFromElement(target instanceof Element ? target : null);
  return node?.kind === 'leaf' ? node : null;
}

/**
 * Pointer input (mouse, LG Magic Remote):
 * - moving the pointer switches to `pointer` mode and focuses the leaf under it;
 * - after D-pad input (`keys` mode) the pointer is ignored until it really moves
 *   (more than `moveThreshold` px), so content scrolling under a resting
 *   pointer never steals focus – hover is evaluated on `mousemove` only;
 * - click focuses and selects the leaf under the pointer;
 * - wheel is offered to the nearest container with `onWheel`;
 * - the input mode is mirrored as `data-input-mode` for CSS.
 */
export function createPointerController(
  manager: FocusManager,
  options: PointerControllerOptions = {},
): PointerController {
  const target = options.target ?? document;
  const modeElement =
    options.modeElement === undefined ? document.documentElement : options.modeElement;
  const threshold = options.moveThreshold ?? 4;
  let lastX = NaN;
  let lastY = NaN;

  const onMouseMove = (event: Event): void => {
    const e = event as MouseEvent;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    const distanceSq = dx * dx + dy * dy;
    if (manager.inputMode.get() === 'keys') {
      if (distanceSq < threshold * threshold) return; // NaN (first event) passes
    } else if (distanceSq === 0) {
      return; // synthetic move after layout change: pointer did not move
    }
    lastX = e.clientX;
    lastY = e.clientY;
    manager.setInputMode('pointer');
    const leaf = leafAt(e.target);
    if (leaf && !leaf.hasFocus) manager.focus(leaf);
  };

  const onClick = (event: Event): void => {
    const e = event as MouseEvent;
    const leaf = leafAt(e.target);
    if (!leaf) return;
    lastX = e.clientX;
    lastY = e.clientY;
    manager.setInputMode('pointer');
    if (leaf.hasFocus || manager.focus(leaf)) {
      e.preventDefault();
      manager.select();
    }
  };

  const onWheel = (event: Event): void => {
    const e = event as WheelEvent;
    let node: FocusNode | null =
      nodeFromElement(e.target instanceof Element ? e.target : null) ?? manager.focused.get();
    for (; node; node = node.parent) {
      if (node.kind !== 'container') continue;
      const handler = (node as FocusContainer).options.onWheel;
      if (handler?.({ deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode }) === true) {
        e.preventDefault();
        return;
      }
    }
  };

  const applyMode = (mode: string): void => {
    modeElement?.setAttribute('data-input-mode', mode);
  };
  applyMode(manager.inputMode.get());
  const unsubscribe = manager.inputMode.subscribe(applyMode);

  target.addEventListener('mousemove', onMouseMove);
  target.addEventListener('click', onClick);
  target.addEventListener('wheel', onWheel, { passive: false });

  return {
    dispose() {
      unsubscribe();
      target.removeEventListener('mousemove', onMouseMove);
      target.removeEventListener('click', onClick);
      target.removeEventListener('wheel', onWheel);
    },
  };
}
