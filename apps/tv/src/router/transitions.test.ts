import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedSharedElement, TransitionContext } from './router';
import { defaultTransitionDriver, SHARED_IMAGE_WAIT_MS } from './transitions';

interface FakeAnimation {
  el: HTMLElement;
  keyframes: Keyframe[];
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
  cancel(): void;
  finish(): void;
}

let animations: FakeAnimation[] = [];
// eslint-disable-next-line @typescript-eslint/unbound-method -- restored unchanged
const original = HTMLElement.prototype.animate;

beforeEach(() => {
  animations = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, keyframes: Keyframe[]) {
    const animation: FakeAnimation = {
      el: this,
      keyframes,
      onfinish: null,
      oncancel: null,
      cancel() {
        /* fake */
      },
      finish() {
        this.onfinish?.();
      },
    };
    animations.push(animation);
    return animation as unknown as Animation;
  };
});

afterEach(() => {
  HTMLElement.prototype.animate = original;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function rect(el: HTMLElement, left: number, top: number, width: number, height: number): void {
  el.getBoundingClientRect = () =>
    ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
    }) as DOMRect;
}

/** Detail screen with a backdrop image (`ready` = decoded) and a tile-sized rect stand-in. */
function setup(ready: boolean): {
  ctx: TransitionContext;
  img: HTMLImageElement;
  decode: { resolve: () => void };
  layer: HTMLElement;
  entering: HTMLElement;
} {
  const stage = document.createElement('div');
  const layer = document.createElement('div');
  const entering = document.createElement('div');
  const target = document.createElement('div');
  const img = document.createElement('img');
  img.src = 'https://example.test/backdrop.jpg';
  img.style.opacity = '0'; // fades in by class once loaded
  Object.defineProperty(img, 'complete', { get: () => ready });
  Object.defineProperty(img, 'naturalWidth', { get: () => (ready ? 1920 : 0) });
  const decode = { resolve: (): void => undefined };
  img.decode = () =>
    new Promise<void>((resolve) => {
      decode.resolve = () => {
        ready = true;
        resolve();
      };
    });
  target.appendChild(img);
  entering.appendChild(target);
  const source = document.createElement('div');
  stage.append(layer, source, entering);
  document.body.appendChild(stage);
  Object.defineProperty(layer, 'offsetParent', { value: stage });
  Object.defineProperty(stage, 'offsetWidth', { value: 1920 });
  rect(stage, 0, 0, 1920, 1080);
  rect(layer, 0, 0, 0, 0);
  rect(source, 90, 600, 400, 225);
  rect(target, 0, 0, 1920, 1080);
  const shared: ResolvedSharedElement = {
    source,
    target,
    sourceIsProxy: true,
    sourceRadius: 12,
    targetRadius: 0,
    mode: 'uniform',
  };
  const ctx: TransitionContext = {
    kind: 'push',
    direction: 'forward',
    entering,
    leaving: [],
    revealed: null,
    shared,
    layer,
    fromCurrent: false,
  };
  return { ctx, img, decode, layer, entering };
}

describe('defaultTransitionDriver: shared flight', () => {
  it('flies the decoded picture at full opacity from the first frame', () => {
    const { ctx, layer } = setup(true);
    defaultTransitionDriver(ctx);
    const clone = layer.firstElementChild as HTMLElement;
    expect(clone).toBeTruthy();
    expect(clone.querySelector('img')?.style.opacity).toBe('1');
  });

  it('waits for the picture to decode before the flight starts', async () => {
    const { ctx, layer, decode } = setup(false);
    const handle = defaultTransitionDriver(ctx);
    expect(layer.childElementCount).toBe(0); // no empty clone
    expect(animations).toHaveLength(0);
    decode.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const clone = layer.firstElementChild as HTMLElement;
    expect(clone.querySelector('img')?.style.opacity).toBe('1');
    for (const a of [...animations]) a.finish();
    await handle.done;
    expect(layer.childElementCount).toBe(0);
  });

  it('opens with the plain transition if the picture is not ready in time', async () => {
    vi.useFakeTimers();
    const { ctx, layer, entering } = setup(false);
    const handle = defaultTransitionDriver(ctx);
    await vi.advanceTimersByTimeAsync(SHARED_IMAGE_WAIT_MS + 10);
    expect(layer.childElementCount).toBe(0);
    const screen = animations.find((a) => a.el === entering);
    expect(screen?.keyframes[0]).toMatchObject({ opacity: 0, transform: 'scale(1.02)' });
    for (const a of [...animations]) a.finish();
    await handle.done;
  });

  it('flies the clone back from where it is when Back interrupts the flight', async () => {
    const { ctx, layer, entering } = setup(true);
    const handle = defaultTransitionDriver(ctx);
    const clone = layer.firstElementChild as HTMLElement;
    const start = animations.find((a) => a.el === clone)?.keyframes[0]?.transform;
    // Mid-flight: the held computed transform.
    clone.style.transform = 'matrix(0.6, 0, 0, 0.6, 50, 300)';
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      (el) =>
        ({
          transform: (el as HTMLElement).style.transform || 'none',
          opacity: (el as HTMLElement).style.opacity || '1',
        }) as CSSStyleDeclaration,
    );
    const back = handle.reverse?.();
    expect(back).toBeTruthy();
    expect(layer.firstElementChild).toBe(clone); // the same clone keeps flying
    const flights = animations.filter((a) => a.el === clone);
    const flight = flights[flights.length - 1];
    expect(flight?.keyframes[0]).toMatchObject({
      transform: 'translate(50px, 300px) scale(0.6, 0.6)',
    });
    expect(flight?.keyframes[flight.keyframes.length - 1]).toMatchObject({ transform: start });
    const fades = animations.filter((a) => a.el === entering);
    const fade = fades[fades.length - 1];
    expect(fade?.keyframes[fade.keyframes.length - 1]).toMatchObject({ opacity: 0 });
    for (const a of [...animations]) a.finish();
    await back?.done;
    expect(layer.childElementCount).toBe(0);
  });
});
