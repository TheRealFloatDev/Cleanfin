import { afterEach, describe, expect, it } from 'vitest';
import { deferred, flushPromises, type Deferred } from '../test-utils';
import { Crossfade } from './crossfade';

function setup(): {
  container: HTMLElement;
  crossfade: Crossfade;
  loads: Map<string, Deferred<void>>;
  signals: Map<string, AbortSignal>;
  visible: () => string | null;
} {
  const container = document.createElement('div');
  document.body.append(container);
  const loads = new Map<string, Deferred<void>>();
  const signals = new Map<string, AbortSignal>();
  const crossfade = new Crossfade(container, {
    load: (src, signal) => {
      const d = deferred();
      loads.set(src, d);
      signals.set(src, signal);
      return d.promise;
    },
  });
  // Topmost visible layer = last child with opacity 1.
  const visible = (): string | null => {
    const layers = Array.from(container.querySelectorAll('img'));
    const top = layers.reverse().find((img) => img.style.opacity === '1');
    return top?.getAttribute('src') ?? null;
  };
  return { container, crossfade, loads, signals, visible };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Crossfade', () => {
  it('shows an image only after it is decoded', async () => {
    const { crossfade, loads, visible } = setup();
    const shown = crossfade.show('a.jpg');
    await flushPromises();
    expect(visible()).toBeNull();
    loads.get('a.jpg')?.resolve();
    expect(await shown).toBe(true);
    expect(visible()).toBe('a.jpg');
    expect(crossfade.current).toBe('a.jpg');
  });

  it('discards a stale load that finishes after a newer request', async () => {
    const { crossfade, loads, signals, visible } = setup();
    const first = crossfade.show('slow.jpg');
    const second = crossfade.show('fast.jpg');
    expect(signals.get('slow.jpg')?.aborted).toBe(true);

    loads.get('fast.jpg')?.resolve();
    expect(await second).toBe(true);
    loads.get('slow.jpg')?.resolve();
    expect(await first).toBe(false);
    await flushPromises();
    expect(visible()).toBe('fast.jpg');
  });

  it('only shows the last of a quick burst', async () => {
    const { crossfade, loads, visible } = setup();
    const results = ['1.jpg', '2.jpg', '3.jpg', '4.jpg'].map((src) => crossfade.show(src));
    for (const d of loads.values()) d.resolve();
    expect(await Promise.all(results)).toEqual([false, false, false, true]);
    expect(visible()).toBe('4.jpg');
  });

  it('keeps the current image when loading fails', async () => {
    const { crossfade, loads, visible } = setup();
    const a = crossfade.show('a.jpg');
    loads.get('a.jpg')?.resolve();
    await a;
    const b = crossfade.show('broken.jpg');
    loads.get('broken.jpg')?.reject(new Error('404'));
    expect(await b).toBe(false);
    expect(visible()).toBe('a.jpg');
  });

  it('alternates layers and hides the old one', async () => {
    const { container, crossfade, loads } = setup();
    const a = crossfade.show('a.jpg');
    loads.get('a.jpg')?.resolve();
    await a;
    const b = crossfade.show('b.jpg');
    loads.get('b.jpg')?.resolve();
    await b;
    const imgs = Array.from(container.querySelectorAll('img'));
    expect(imgs).toHaveLength(2);
    expect(imgs[1]?.getAttribute('src')).toBe('b.jpg');
    expect(imgs[0]?.style.opacity).toBe('0');
    expect(imgs[0]?.hasAttribute('src')).toBe(false);
  });

  it('aborts and cleans up on dispose', async () => {
    const { container, crossfade, signals } = setup();
    const pending = crossfade.show('a.jpg');
    crossfade.dispose();
    expect(signals.get('a.jpg')?.aborted).toBe(true);
    expect(container.childElementCount).toBe(0);
    expect(await crossfade.show('b.jpg')).toBe(false);
    void pending;
  });
});
