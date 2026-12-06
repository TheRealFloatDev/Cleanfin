import { afterEach, describe, expect, it, vi } from 'vitest';
import { duration, durationReduced, easing } from '../tokens/tokens';
import { fakeAnimate } from '../test-utils';
import { animate, reduceKeyframes } from './animate';
import {
  REDUCED_MOTION_ATTRIBUTE,
  initReducedMotion,
  isReducedMotion,
  motionDuration,
  reducedMotion,
  setReducedMotion,
} from './reduced-motion';

const rise = [
  { opacity: 0, transform: 'translate3d(0, 20px, 0)' },
  { opacity: 1, transform: 'translate3d(0, 0, 0)' },
];

afterEach(() => {
  setReducedMotion(false);
  vi.unstubAllGlobals();
});

describe('animate', () => {
  it('uses the token duration and easing and commits the final frame', async () => {
    const el = document.createElement('div');
    el.style.willChange = 'auto';
    const animations = fakeAnimate(el);
    const handle = animate(el, rise, 'screen');
    const animation = animations[0];
    expect(animation?.options.duration).toBe(duration.screen);
    expect(animation?.options.easing).toBe(easing.standard);
    expect(el.style.willChange).toBe('transform, opacity');

    animation?.finish();
    expect(await handle).toBe('finished');
    expect(el.style.opacity).toBe('1');
    expect(el.style.transform).toBe('translate3d(0px, 0px, 0px)');
    expect(el.style.willChange).toBe('auto');
    expect(animation?.cancelled).toBe(true); // fill effect dropped after commit
  });

  it('uses the spring curve for focus', () => {
    const el = document.createElement('div');
    const animations = fakeAnimate(el);
    void animate(el, [{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }], 'focus');
    expect(animations[0]?.options.easing).toBe(easing.spring);
  });

  it('can be cancelled and aborted', async () => {
    const el = document.createElement('div');
    const animations = fakeAnimate(el);
    const handle = animate(el, rise, 'screen');
    handle.cancel(false);
    expect(await handle).toBe('cancelled');
    expect(animations[0]?.cancelled).toBe(true);
    expect(el.style.opacity).toBe('');

    const controller = new AbortController();
    const second = animate(el, rise, 'screen', { signal: controller.signal });
    controller.abort();
    expect(await second).toBe('cancelled');
    // Finishing later is ignored.
    animations[1]?.finish();
    expect(el.style.transform).not.toBe('translate3d(0px, 0px, 0px)');
  });

  it('applies the end state immediately without element.animate', async () => {
    const el = document.createElement('div');
    expect(await animate(el, rise, 'hero')).toBe('finished');
    expect(el.style.opacity).toBe('1');
  });
});

describe('reduced motion', () => {
  it('toggles the root attribute and the signal', () => {
    setReducedMotion(true);
    expect(document.documentElement.getAttribute(REDUCED_MOTION_ATTRIBUTE)).toBe('reduced');
    expect(isReducedMotion()).toBe(true);
    expect(reducedMotion()).toBe(true);
    expect(motionDuration('hero')).toBe(durationReduced.hero);
    setReducedMotion(false);
    expect(document.documentElement.hasAttribute(REDUCED_MOTION_ATTRIBUTE)).toBe(false);
    expect(motionDuration('hero')).toBe(duration.hero);
  });

  it('turns animations into short opacity fades', async () => {
    setReducedMotion(true);
    const el = document.createElement('div');
    const animations = fakeAnimate(el);
    const handle = animate(el, rise, 'screen', { duration: 900 });
    expect(animations[0]?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(animations[0]?.options.duration).toBe(durationReduced.screen);
    animations[0]?.finish();
    await handle;
    // The final transform is still applied, just not animated.
    expect(el.style.transform).toBe('translate3d(0px, 0px, 0px)');
  });

  it('skips pure transform animations entirely', async () => {
    setReducedMotion(true);
    const el = document.createElement('div');
    const animations = fakeAnimate(el);
    const result = await animate(
      el,
      [{ transform: 'scale(1)' }, { transform: 'scale(2)' }],
      'focus',
    );
    expect(result).toBe('finished');
    expect(animations).toHaveLength(0);
    expect(el.style.transform).toBe('scale(2)');
  });

  it('reduces keyframes to opacity only', () => {
    expect(reduceKeyframes([{ transform: 'x' }, { transform: 'y' }])).toEqual([]);
    expect(reduceKeyframes([{ opacity: 1 }, { opacity: 1 }])).toEqual([]);
    expect(
      reduceKeyframes([
        { opacity: 0, offset: 0 },
        { opacity: 1, transform: 'y' },
      ]),
    ).toEqual([{ opacity: 0, offset: 0 }, { opacity: 1 }]);
  });

  it('follows prefers-reduced-motion unless the user decided', () => {
    let listener: (() => void) | undefined;
    const query = {
      matches: true,
      addEventListener: (_: string, cb: () => void) => {
        listener = cb;
      },
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('matchMedia', () => query);
    const dispose = initReducedMotion();
    expect(isReducedMotion()).toBe(true);
    query.matches = false;
    listener?.();
    expect(isReducedMotion()).toBe(false);
    dispose();
    expect(query.removeEventListener).toHaveBeenCalled();

    initReducedMotion(true);
    expect(isReducedMotion()).toBe(true);
  });
});
