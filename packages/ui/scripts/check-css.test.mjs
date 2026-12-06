import { describe, expect, it } from 'vitest';
import { checkCss } from './check-css.mjs';

const messages = (css) => checkCss(css).map((i) => `${i.line}: ${i.message.split(' ')[0]}`);

describe('check-css', () => {
  it('accepts Chromium 79 CSS', () => {
    const css = `
      .a { display: grid; grid-gap: 8px; transform: scale(1.06) translate3d(0, 0, 0); }
      .b:hover { margin-inline-start: 4px; width: calc(100% - 8px); height: clamp(1px, 2px, 3px); }
      @media (prefers-reduced-motion: reduce) { .c { overflow: hidden; } }
      .d { background: url(data:image/png;base64,AAA); --gap: 4px; }
      /* gap: 3px; aspect-ratio: 1; */
    `;
    expect(checkCss(css)).toEqual([]);
  });

  it('reports unsupported properties, values and selectors with line numbers', () => {
    const css = [
      '.a {',
      '  display: flex;',
      '  gap: 12px;',
      '  aspect-ratio: 16 / 9;',
      '  inset: 0;',
      '  overflow: clip;',
      '  height: 100dvh;',
      '}',
      '.b:focus-visible { color: red; }',
      ':is(.c, .d) { scale: 1.1; }',
      '@container (min-width: 10px) { .e { color: red; } }',
      '.f { & .g { color: red; } }',
    ].join('\n');
    const found = checkCss(css);
    expect(found.map((f) => f.line)).toEqual([3, 4, 5, 6, 7, 9, 10, 10, 11, 12]);
    expect(messages(css)[0]).toBe('3: flex');
  });

  it('honours the allow marker', () => {
    expect(checkCss('.a { gap: 4px; /* cf-css-allow */ }')).toEqual([]);
  });
});
