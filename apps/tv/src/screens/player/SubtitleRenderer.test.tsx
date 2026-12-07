import type { SubtitleCue } from '@cleanfin/core';
import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import { SubtitleRenderer } from './SubtitleRenderer';

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  document.body.innerHTML = '';
});

const cue = (
  text: string,
  spans: SubtitleCue['spans'],
  position: 'top' | 'bottom' = 'bottom',
): SubtitleCue => ({
  startSeconds: 0,
  endSeconds: 5,
  text,
  spans,
  position,
});

function mount(initial: readonly SubtitleCue[], raised = false) {
  const [cues, setCues] = createSignal(initial);
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(
    () => (
      <SubtitleRenderer
        cues={cues}
        style={{ size: 'large', color: 'yellow', background: 'box', position: 'high' }}
        raised={raised}
      />
    ),
    host,
  );
  return { host, setCues };
}

describe('SubtitleRenderer', () => {
  it('renders <i>/<b>/<u> runs and line breaks as text nodes', () => {
    const { host } = mount([
      cue('Hello world\nnext <script>', [
        { text: 'Hello ', italic: true, bold: false, underline: false },
        { text: 'world', italic: false, bold: true, underline: false },
        { text: '\nnext ', italic: false, bold: false, underline: false },
        { text: '<script>', italic: false, bold: false, underline: true },
      ]),
    ]);
    const text = host.querySelector('.subs__block--bottom .subs__text');
    expect(text?.querySelector('.subs__i')?.textContent).toBe('Hello ');
    expect(text?.querySelector('.subs__b')?.textContent).toBe('world');
    expect(text?.querySelector('.subs__u')?.textContent).toBe('<script>');
    expect(text?.querySelectorAll('br')).toHaveLength(1);
    expect(host.querySelector('script')).toBeNull();
  });

  it('applies the style setting and lifts above the OSD', () => {
    const { host } = mount([], true);
    const root = host.querySelector('[data-testid="player-subtitles"]');
    expect(root?.className).toContain('subs--large');
    expect(root?.className).toContain('subs--box');
    expect(root?.className).toContain('subs--yellow');
    expect(root?.className).toContain('subs--high');
    expect(root?.classList.contains('subs--raised')).toBe(true);
  });

  it('places top cues at the top and stacks several cues', () => {
    const plain = (t: string) => [{ text: t, italic: false, bold: false, underline: false }];
    const { host } = mount([
      cue('Sign', plain('Sign'), 'top'),
      cue('One', plain('One')),
      cue('Two', plain('Two')),
    ]);
    expect(host.querySelector('.subs__block--top')?.textContent).toBe('Sign');
    expect(host.querySelectorAll('.subs__block--bottom .subs__cue')).toHaveLength(2);
  });

  it('touches the DOM only when the set of cues changes', () => {
    const plain = [{ text: 'Same', italic: false, bold: false, underline: false }];
    const first = cue('Same', plain);
    const { host, setCues } = mount([first]);
    const node = host.querySelector('.subs__cue');
    setCues([first]); // new array, same cue (position update)
    expect(host.querySelector('.subs__cue')).toBe(node);
    setCues([]);
    expect(host.querySelector('.subs__cue')).toBeNull();
  });
});
