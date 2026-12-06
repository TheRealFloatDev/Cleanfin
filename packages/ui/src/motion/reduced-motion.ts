import { createSignal, type Accessor } from 'solid-js';
import { duration, durationReduced, type MotionToken } from '../tokens/tokens';

/** Attribute on <html> that switches CSS tokens to the reduced set. */
export const REDUCED_MOTION_ATTRIBUTE = 'data-cf-motion';
export const REDUCED_MOTION_VALUE = 'reduced';

const [reduced, setReduced] = createSignal(false);

/** Reactive: is "reduce motion" active? */
export const reducedMotion: Accessor<boolean> = reduced;

/** Non-reactive read, for imperative motion helpers. */
export function isReducedMotion(): boolean {
  return reduced();
}

/**
 * Turns "reduce motion" on or off: updates the signal and the root attribute,
 * which makes every CSS transition a short fade (no scale, no travel).
 */
export function setReducedMotion(on: boolean, root: HTMLElement | null = defaultRoot()): void {
  setReduced(on);
  if (!root) return;
  if (on) root.setAttribute(REDUCED_MOTION_ATTRIBUTE, REDUCED_MOTION_VALUE);
  else root.removeAttribute(REDUCED_MOTION_ATTRIBUTE);
}

/**
 * Applies an explicit user setting, or follows `prefers-reduced-motion` when the
 * setting is `undefined`. Returns a disposer for the media-query listener.
 */
export function initReducedMotion(userSetting?: boolean): () => void {
  if (userSetting !== undefined) {
    setReducedMotion(userSetting);
    return () => undefined;
  }
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    setReducedMotion(false);
    return () => undefined;
  }
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  const apply = (): void => {
    setReducedMotion(query.matches);
  };
  apply();
  // MediaQueryList is an EventTarget since Chromium 45.
  query.addEventListener('change', apply);
  return () => {
    query.removeEventListener('change', apply);
  };
}

/** Duration in ms for a motion token, honouring "reduce motion". */
export function motionDuration(token: MotionToken): number {
  return reduced() ? durationReduced[token] : duration[token];
}

function defaultRoot(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.documentElement;
}
