import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import { flushPromises } from '../test-utils';
import { HeroInfo } from './Hero';

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

function mount(ui: () => ReturnType<typeof HeroInfo>): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(ui, host);
  return host;
}

const text = (host: HTMLElement, selector: string): string =>
  host.querySelector(selector)?.textContent ?? '';

describe('HeroInfo', () => {
  it('updates the same item in place when details arrive later (no fade)', () => {
    const [overview, setOverview] = createSignal<string | undefined>(undefined);
    const [meta, setMeta] = createSignal<string[]>(['2021']);
    const host = mount(() => (
      <HeroInfo title="Dune" contentKey="dune" overview={overview()} meta={meta()} />
    ));
    expect(host.querySelector('.cf-hero-info__overview')).toBeNull();
    setOverview('A noble family becomes embroiled in a war.');
    setMeta(['2021', '2 h 35 min']);
    // Synchronously, without waiting for a fade.
    expect(text(host, '.cf-hero-info__overview')).toContain('noble family');
    expect(text(host, '.cf-hero-info__facts')).toBe('2021 · 2 h 35 min');
    const content = host.querySelector<HTMLElement>('.cf-hero-info__content');
    expect(content?.style.opacity ?? '').toBe('');
  });

  it('updates in place when only the language changes', () => {
    const [title, setTitle] = createSignal('Der Pate');
    const host = mount(() => <HeroInfo title={title()} contentKey="godfather" />);
    setTitle('The Godfather');
    expect(text(host, '.cf-hero-info__title')).toBe('The Godfather');
  });

  it('swaps to another item with the latest props after the fade', async () => {
    const [key, setKey] = createSignal('a');
    const [title, setTitle] = createSignal('Alpha');
    const [overview, setOverview] = createSignal('first');
    const host = mount(() => <HeroInfo title={title()} contentKey={key()} overview={overview()} />);
    setKey('b');
    setTitle('Beta');
    // The old item stays until the fade-out finished …
    expect(text(host, '.cf-hero-info__title')).toBe('Alpha');
    // … and details of the new one that arrive meanwhile are not lost.
    setOverview('second');
    await flushPromises(10);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flushPromises(10);
    expect(text(host, '.cf-hero-info__title')).toBe('Beta');
    expect(text(host, '.cf-hero-info__overview')).toBe('second');
  });
});
