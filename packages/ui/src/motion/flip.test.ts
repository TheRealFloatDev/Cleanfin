import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeAnimate } from '../test-utils';
import {
  IDENTITY,
  computeFlip,
  correctedRadius,
  defaultClone,
  flipKeyframes,
  flipToString,
  parseFlip,
  sharedElementTransition,
  toLocalRect,
  whenImagesReady,
  type Rect,
} from './flip';

function lastFrame(
  animation: { keyframes: { transform?: string; borderRadius?: string }[] } | undefined,
) {
  return animation?.keyframes[animation.keyframes.length - 1];
}

const card: Rect = { left: 90, top: 600, width: 248, height: 372 };
const detail: Rect = { left: 150, top: 200, width: 496, height: 744 };

function setRect(el: HTMLElement, rect: Rect): void {
  el.getBoundingClientRect = () => ({
    ...rect,
    x: rect.left,
    y: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON: () => rect,
  });
}

describe('FLIP math', () => {
  it('maps the base rect onto the target (stretch)', () => {
    const t = computeFlip(card, detail);
    expect(t).toEqual({ x: -60, y: 400, scaleX: 0.5, scaleY: 0.5 });
    // Applying t (origin 0 0) to `detail` yields `card`.
    expect(detail.left + t.x).toBe(card.left);
    expect(detail.top + t.y).toBe(card.top);
    expect(detail.width * t.scaleX).toBe(card.width);
    expect(detail.height * t.scaleY).toBe(card.height);
  });

  it('is the identity for equal rects and inverts for the back direction', () => {
    expect(computeFlip(card, card)).toEqual(IDENTITY);
    const forward = computeFlip(card, detail);
    const back = computeFlip(detail, card);
    expect(back.scaleX).toBeCloseTo(1 / forward.scaleX);
    expect(back.x).toBe(detail.left - card.left);
  });

  it('uses one scale and centres in uniform mode', () => {
    const square: Rect = { left: 0, top: 0, width: 100, height: 100 };
    const wide: Rect = { left: 0, top: 0, width: 200, height: 100 };
    const t = computeFlip(wide, square, 'uniform');
    expect(t.scaleX).toBe(2);
    expect(t.scaleY).toBe(2);
    expect(t.x).toBe(0);
    expect(t.y).toBe(-50);
  });

  it('converts client rects into scaled stage coordinates', () => {
    // Stage scaled to 0.5 and offset by (10, 20) in the viewport.
    const layer: Rect = { left: 10, top: 20, width: 0, height: 0 };
    expect(toLocalRect({ left: 60, top: 70, width: 124, height: 186 }, layer, 0.5)).toEqual({
      left: 100,
      top: 100,
      width: 248,
      height: 372,
    });
  });

  it('formats transforms', () => {
    expect(flipToString({ x: 1.23456, y: 0, scaleX: 0.5, scaleY: 2 })).toBe(
      'translate(1.235px, 0px) scale(0.5, 2)',
    );
  });

  it('counter-scales the radius per axis', () => {
    expect(correctedRadius(12, 0.5, 0.25)).toBe('24px / 48px');
    expect(correctedRadius(12, 1, 1)).toBe('12px / 12px');
  });

  it('samples radius keyframes so the visual radius interpolates linearly', () => {
    const start = computeFlip(card, detail);
    const frames = flipKeyframes(start, IDENTITY, { fromRadius: 12, toRadius: 24, steps: 4 });
    expect(frames).toHaveLength(5);
    expect(frames[0]?.offset).toBe(0);
    expect(frames[4]?.offset).toBe(1);
    expect(frames[0]?.borderRadius).toBe('24px / 24px'); // 12 visual at scale 0.5
    expect(frames[4]?.borderRadius).toBe('24px / 24px'); // 24 visual at scale 1
    // Midpoint: scale 0.75, visual radius 18 → css 24.
    expect(frames[2]?.borderRadius).toBe('24px / 24px');
    expect(frames[2]?.transform).toBe('translate(-30px, 200px) scale(0.75, 0.75)');
  });

  it('omits radius frames when no radius is given', () => {
    const frames = flipKeyframes(computeFlip(card, detail), IDENTITY);
    expect(frames).toHaveLength(2);
    expect(frames[0]?.borderRadius).toBeUndefined();
  });
});

describe('sharedElementTransition', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function setup(): { source: HTMLElement; target: HTMLElement; layer: HTMLElement } {
    const stage = document.createElement('div');
    const layer = document.createElement('div');
    const source = document.createElement('div');
    source.id = 'poster';
    source.innerHTML = '<img alt="">';
    const target = document.createElement('div');
    stage.append(layer, source, target);
    document.body.append(stage);
    Object.defineProperty(layer, 'offsetParent', { value: stage });
    Object.defineProperty(stage, 'offsetWidth', { value: 1920 });
    setRect(stage, { left: 0, top: 0, width: 960, height: 540 }); // stage scaled 0.5
    setRect(layer, { left: 0, top: 0, width: 0, height: 0 });
    setRect(source, { left: 45, top: 300, width: 124, height: 186 });
    setRect(target, { left: 75, top: 100, width: 248, height: 372 });
    return { source, target, layer };
  }

  it('animates a clone from source to target and cleans up', async () => {
    const { source, target, layer } = setup();
    let animations: ReturnType<typeof fakeAnimate> = [];
    const handle = sharedElementTransition({
      source,
      target,
      layer,
      sourceRadius: 12,
      targetRadius: 24,
      createClone: (el) => {
        const clone = el.cloneNode(true) as HTMLElement;
        animations = fakeAnimate(clone);
        return clone;
      },
    });

    const clone = layer.firstElementChild as HTMLElement;
    expect(clone).toBeTruthy();
    // Clone laid out at the source size in stage px (client px / 0.5).
    expect(clone.style.left).toBe('90px');
    expect(clone.style.top).toBe('600px');
    expect(clone.style.width).toBe('248px');
    expect(clone.style.transformOrigin).toBe('0px 0px');
    expect(source.style.visibility).toBe('hidden');
    expect(target.style.visibility).toBe('hidden');

    const animation = animations[0];
    expect(animation?.keyframes[0]?.transform).toBe('translate(0px, 0px) scale(1, 1)');
    expect(lastFrame(animation)?.transform).toBe('translate(60px, -400px) scale(2, 2)');
    expect(animation?.keyframes[0]?.borderRadius).toBe('12px / 12px');
    expect(lastFrame(animation)?.borderRadius).toBe('12px / 12px'); // 24 visual at ×2

    animation?.finish();
    expect(await handle).toBe('finished');
    expect(layer.childElementCount).toBe(0);
    expect(source.style.visibility).toBe('');
    expect(target.style.visibility).toBe('');
  });

  it('runs the same pair backwards', async () => {
    const { source, target, layer } = setup();
    let animations: ReturnType<typeof fakeAnimate> = [];
    const handle = sharedElementTransition({
      source,
      target,
      layer,
      direction: 'back',
      createClone: (el) => {
        expect(el).toBe(target); // clone of the side we leave
        const clone = el.cloneNode(true) as HTMLElement;
        animations = fakeAnimate(clone);
        return clone;
      },
    });
    const clone = layer.firstElementChild as HTMLElement;
    expect(clone.style.left).toBe('150px');
    expect(lastFrame(animations[0])?.transform).toBe('translate(-60px, 400px) scale(0.5, 0.5)');
    handle.cancel(false);
    expect(await handle).toBe('cancelled');
    expect(layer.childElementCount).toBe(0);
    expect(source.style.visibility).toBe('');
  });
});

describe('shared flight: clone content and reversal', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('parses its own transforms and computed matrices', () => {
    expect(parseFlip('translate(10px, -20px) scale(0.5, 2)')).toEqual({
      x: 10,
      y: -20,
      scaleX: 0.5,
      scaleY: 2,
    });
    expect(parseFlip('translate(10px, 20px) scale(0.5)')).toMatchObject({ scaleY: 0.5 });
    expect(parseFlip('matrix(0.6, 0, 0, 0.7, 50, 300)')).toEqual({
      x: 50,
      y: 300,
      scaleX: 0.6,
      scaleY: 0.7,
    });
    expect(parseFlip('none')).toBeNull();
  });

  it('shows loaded pictures of the clone at full opacity at once', () => {
    const el = document.createElement('div');
    const loaded = document.createElement('img');
    loaded.src = 'https://example.test/a.jpg';
    loaded.className = 'fades-in'; // opacity 0 until a class says loaded
    Object.defineProperty(loaded, 'complete', { value: true });
    Object.defineProperty(loaded, 'naturalWidth', { value: 100 });
    const pending = document.createElement('img');
    pending.src = 'https://example.test/b.jpg';
    Object.defineProperty(pending, 'complete', { value: false });
    el.append(loaded, pending);
    const clone = defaultClone(el);
    const [a, b] = Array.from(clone.querySelectorAll('img'));
    expect(a?.style.opacity).toBe('1');
    expect(a?.style.transition).toBe('none');
    expect(b?.style.opacity).toBe('');
  });

  it('waits for pictures to decode, with a time cap', async () => {
    vi.useFakeTimers();
    const el = document.createElement('div');
    const img = document.createElement('img');
    img.src = 'https://example.test/a.jpg';
    let decoded: () => void = () => undefined;
    img.decode = () =>
      new Promise<void>((resolve) => {
        decoded = resolve;
      });
    el.appendChild(img);
    const late = whenImagesReady(el, 150);
    await vi.advanceTimersByTimeAsync(151);
    expect(await late).toBe(false);
    const quick = whenImagesReady(el, 150);
    decoded();
    expect(await quick).toBe(true);
    expect(await whenImagesReady(document.createElement('div'), 150)).toBe(true);
    vi.useRealTimers();
  });

  it('reverse() flies the same clone back from where it is', async () => {
    const stage = document.createElement('div');
    const layer = document.createElement('div');
    const source = document.createElement('div');
    const target = document.createElement('div');
    stage.append(layer, source, target);
    document.body.append(stage);
    Object.defineProperty(layer, 'offsetParent', { value: stage });
    Object.defineProperty(stage, 'offsetWidth', { value: 1920 });
    setRect(stage, { left: 0, top: 0, width: 1920, height: 1080 });
    setRect(layer, { left: 0, top: 0, width: 0, height: 0 });
    setRect(source, { left: 100, top: 600, width: 200, height: 100 });
    setRect(target, { left: 0, top: 0, width: 1000, height: 500 });
    let animations: ReturnType<typeof fakeAnimate> = [];
    const handle = sharedElementTransition({
      source,
      target,
      layer,
      createClone: (el) => {
        const clone = el.cloneNode(true) as HTMLElement;
        animations = fakeAnimate(clone);
        return clone;
      },
    });
    const clone = layer.firstElementChild as HTMLElement;
    // Mid-flight, as held by cancel(true) in a browser.
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      transform: 'matrix(3, 0, 0, 3, -50, -300)',
      opacity: '1',
    } as CSSStyleDeclaration);
    const back = handle.reverse();
    expect(layer.firstElementChild).toBe(clone);
    expect(source.style.visibility).toBe('hidden');
    const way = animations[animations.length - 1];
    expect(way?.keyframes[0]?.transform).toBe('translate(-50px, -300px) scale(3, 3)');
    expect(lastFrame(way)?.transform).toBe('translate(0px, 0px) scale(1, 1)');
    way?.finish();
    expect(await back).toBe('finished');
    expect(await handle).toBe('cancelled');
    expect(layer.childElementCount).toBe(0);
    expect(source.style.visibility).toBe('');
    expect(target.style.visibility).toBe('');
    vi.restoreAllMocks();
  });
});
