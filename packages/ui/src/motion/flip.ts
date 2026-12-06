import type { MotionToken } from '../tokens/tokens';
import { animate, type MotionHandle, type MotionKeyframe, type MotionResult } from './animate';

/** Axis-aligned box in px. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** translate + scale with `transform-origin: 0 0`. */
export interface FlipTransform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}

export const IDENTITY: FlipTransform = { x: 0, y: 0, scaleX: 1, scaleY: 1 };

/**
 * Reads the client rects of several elements in one go. Do all measuring
 * through this (or before any style write) to avoid layout thrashing.
 */
export function measure(...elements: Element[]): Rect[] {
  return elements.map((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
}

/**
 * Converts a client rect into the local px space of `layer`. The stage is
 * scaled with a CSS transform, so client px ≠ stage px; `layerScale` is
 * client width / layout width of the layer's containing stage.
 */
export function toLocalRect(rect: Rect, layerRect: Rect, layerScale: number): Rect {
  const s = layerScale || 1;
  return {
    left: (rect.left - layerRect.left) / s,
    top: (rect.top - layerRect.top) / s,
    width: rect.width / s,
    height: rect.height / s,
  };
}

/**
 * Transform that makes an element laid out at `base` cover `target`
 * (origin 0 0).
 *
 * - `stretch`: independent X/Y scale, exact fit (distorts if aspect ratios differ).
 * - `uniform`: one scale (the larger, like `object-fit: cover`), centred on `target`.
 */
export function computeFlip(
  target: Rect,
  base: Rect,
  mode: 'stretch' | 'uniform' = 'stretch',
): FlipTransform {
  const sx = base.width > 0 ? target.width / base.width : 1;
  const sy = base.height > 0 ? target.height / base.height : 1;
  if (mode === 'uniform') {
    const s = Math.max(sx, sy);
    return {
      x: target.left + (target.width - base.width * s) / 2 - base.left,
      y: target.top + (target.height - base.height * s) / 2 - base.top,
      scaleX: s,
      scaleY: s,
    };
  }
  return { x: target.left - base.left, y: target.top - base.top, scaleX: sx, scaleY: sy };
}

export function flipToString(t: FlipTransform): string {
  return `translate(${round(t.x)}px, ${round(t.y)}px) scale(${round(t.scaleX, 5)}, ${round(t.scaleY, 5)})`;
}

/** Linear interpolation between two transforms. */
export function lerpFlip(a: FlipTransform, b: FlipTransform, p: number): FlipTransform {
  return {
    x: lerp(a.x, b.x, p),
    y: lerp(a.y, b.y, p),
    scaleX: lerp(a.scaleX, b.scaleX, p),
    scaleY: lerp(a.scaleY, b.scaleY, p),
  };
}

/**
 * CSS radius that *looks* like `visualRadius` on an element scaled by
 * (scaleX, scaleY): elliptical, inversely scaled per axis.
 */
export function correctedRadius(visualRadius: number, scaleX: number, scaleY: number): string {
  const rx = scaleX > 0 ? visualRadius / scaleX : visualRadius;
  const ry = scaleY > 0 ? visualRadius / scaleY : visualRadius;
  return `${round(rx)}px / ${round(ry)}px`;
}

export interface FlipKeyframeOptions {
  /** Visual corner radius at start/end; enables radius correction. */
  fromRadius?: number;
  toRadius?: number;
  /** Intermediate samples for radius correction (default 6). */
  steps?: number;
  /** Optional opacity at start/end. */
  fromOpacity?: number;
  toOpacity?: number;
}

/**
 * Keyframes from transform `start` to `end`. With radii given, the
 * transform is sampled at several offsets and every sample carries the
 * counter-scaled `border-radius`, so the corners keep their visual radius
 * while the element scales (radius changes linearly from → to).
 */
export function flipKeyframes(
  start: FlipTransform,
  end: FlipTransform,
  options: FlipKeyframeOptions = {},
): MotionKeyframe[] {
  const withRadius = options.fromRadius !== undefined || options.toRadius !== undefined;
  const steps = withRadius ? Math.max(1, options.steps ?? 6) : 1;
  const fromRadius = options.fromRadius ?? options.toRadius ?? 0;
  const toRadius = options.toRadius ?? fromRadius;
  const frames: MotionKeyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = i / steps;
    const t = lerpFlip(start, end, p);
    const frame: MotionKeyframe = { offset: p, transform: flipToString(t) };
    if (withRadius) {
      frame.borderRadius = correctedRadius(lerp(fromRadius, toRadius, p), t.scaleX, t.scaleY);
    }
    if (options.fromOpacity !== undefined || options.toOpacity !== undefined) {
      frame.opacity = lerp(options.fromOpacity ?? 1, options.toOpacity ?? 1, p);
    }
    frames.push(frame);
  }
  return frames;
}

/**
 * Classic in-place FLIP: `el` already sits at its final layout; `first` is
 * where it was (client px, measured before the layout change). Animates from
 * there back to identity.
 */
export function flip(
  el: HTMLElement,
  first: Rect,
  options: { token?: MotionToken; mode?: 'stretch' | 'uniform'; signal?: AbortSignal } & Pick<
    FlipKeyframeOptions,
    'fromRadius' | 'toRadius'
  > = {},
): MotionHandle {
  const [last] = measure(el);
  if (!last) return animate(el, [], options.token ?? 'shared');
  const start = computeFlip(first, last, options.mode);
  const previousOrigin = el.style.transformOrigin;
  el.style.transformOrigin = '0 0';
  const handle = animate(
    el,
    flipKeyframes(start, IDENTITY, { fromRadius: options.fromRadius, toRadius: options.toRadius }),
    options.token ?? 'shared',
    { signal: options.signal },
  );
  void handle.then(() => {
    el.style.transformOrigin = previousOrigin;
    el.style.transform = '';
    if (options.fromRadius !== undefined || options.toRadius !== undefined) {
      el.style.borderRadius = '';
    }
  });
  return handle;
}

export interface SharedElementOptions {
  /** Element on the screen we come from (e.g. the poster of a card). */
  source: HTMLElement;
  /** Matching element on the destination screen (e.g. the detail poster), already laid out. */
  target: HTMLElement;
  /**
   * Overlay layer the clone lives in during the transition. Must be inside the
   * scaled stage, positioned at its top-left (see `.cf-transition-layer`).
   */
  layer: HTMLElement;
  /** `forward`: source → target. `back`: target → source (same pair, reversed). */
  direction?: 'forward' | 'back';
  /** Visual corner radii of source and target. */
  sourceRadius?: number;
  targetRadius?: number;
  /** Which side to clone for the moving visual. Default: the side we leave. */
  cloneOf?: 'from' | 'to';
  /** Custom clone factory. Gets the element chosen by `cloneOf`. */
  createClone?: (el: HTMLElement) => HTMLElement;
  mode?: 'stretch' | 'uniform';
  token?: MotionToken;
  signal?: AbortSignal;
}

/**
 * Shared-element transition through a clone in an overlay layer.
 *
 * 1. Read: rects of both ends and of the layer (one batch, no writes between).
 * 2. Write: clone laid out at the cloned side's own size, both originals hidden.
 * 3. Animate the clone with transform only (plus counter-scaled radius).
 * 4. Clean up: remove the clone, reveal the originals — also on cancel/abort.
 */
export function sharedElementTransition(options: SharedElementOptions): MotionHandle {
  const back = options.direction === 'back';
  const fromEl = back ? options.target : options.source;
  const toEl = back ? options.source : options.target;
  const fromRadius = back ? options.targetRadius : options.sourceRadius;
  const toRadius = back ? options.sourceRadius : options.targetRadius;
  const cloneSide = options.cloneOf ?? 'from';
  const cloneSource = cloneSide === 'from' ? fromEl : toEl;

  // ---- read (all measurements before the first style write) ----
  const container = options.layer.offsetParent as HTMLElement | null;
  const [fromClient, toClient, layerClient, containerClient] = measure(
    fromEl,
    toEl,
    options.layer,
    container ?? options.layer,
  );
  const containerWidth = container ? container.offsetWidth : 0;
  if (!fromClient || !toClient || !layerClient || !containerClient) {
    return animate(options.layer, [], options.token ?? 'shared');
  }
  const scale = containerWidth > 0 ? containerClient.width / containerWidth : 1;
  const fromRect = toLocalRect(fromClient, layerClient, scale);
  const toRect = toLocalRect(toClient, layerClient, scale);
  const base = cloneSide === 'from' ? fromRect : toRect;
  const start = computeFlip(fromRect, base, options.mode);
  const end = computeFlip(toRect, base, options.mode);

  // ---- write ----
  const clone = (options.createClone ?? defaultClone)(cloneSource);
  const s = clone.style;
  s.position = 'absolute';
  s.left = `${round(base.left)}px`;
  s.top = `${round(base.top)}px`;
  s.width = `${round(base.width)}px`;
  s.height = `${round(base.height)}px`;
  s.margin = '0';
  s.transformOrigin = '0 0';
  s.overflow = 'hidden';
  s.transform = flipToString(start);
  s.opacity = '1';
  const hidden = [fromEl, toEl].map((el) => [el, el.style.visibility] as const);
  for (const [el] of hidden) el.style.visibility = 'hidden';
  options.layer.appendChild(clone);

  const handle = animate(
    clone,
    flipKeyframes(start, end, { fromRadius, toRadius }),
    options.token ?? 'shared',
    { signal: options.signal },
  );
  const cleanup = (result: MotionResult): MotionResult => {
    for (const [el, visibility] of hidden) el.style.visibility = visibility;
    clone.remove();
    return result;
  };
  return Object.assign(handle.then(cleanup), {
    cancel: (holdCurrent?: boolean) => {
      handle.cancel(holdCurrent);
    },
  });
}

function defaultClone(el: HTMLElement): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.setAttribute('aria-hidden', 'true');
  clone.style.visibility = 'visible';
  return clone;
}

function lerp(a: number, b: number, p: number): number {
  return a + (b - a) * p;
}

function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
