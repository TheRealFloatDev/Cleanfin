import { createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { timing } from '../tokens/tokens';
import {
  focusedElement,
  mountWithFocus,
  must,
  press,
  pressN,
  tick,
  type Harness,
} from '../test/focus-harness';
import { OnScreenKeyboard, physicalKeyEdit, TextField } from './Keyboard';
import { appendText, deleteLast, KEYBOARD_LAYOUTS, keyWidth, shiftChar } from './layouts';

let h: Harness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
  vi.useRealTimers();
});

describe('layouts', () => {
  it('every row of every layout fills exactly `columns` units', () => {
    for (const [name, modes] of Object.entries(KEYBOARD_LAYOUTS)) {
      for (const [mode, layout] of Object.entries(modes)) {
        for (const row of layout.rows) {
          const units = row.reduce((sum, spec) => sum + keyWidth(spec), 0);
          expect(units, `${name}/${mode}`).toBe(layout.columns);
        }
      }
    }
  });

  it('German letters contain the umlauts and ß; the URL layout starts with digits', () => {
    const chars = (rows: typeof KEYBOARD_LAYOUTS.de.letters.rows): string =>
      rows
        .flat()
        .map((s) => (s.type === 'char' ? s.char : ''))
        .join('');
    expect(chars(KEYBOARD_LAYOUTS.de.letters.rows)).toContain('äöüß');
    expect(
      chars(KEYBOARD_LAYOUTS.url.letters.rows[0] ? [KEYBOARD_LAYOUTS.url.letters.rows[0]] : []),
    ).toMatch(/^1234567890$/);
    const urlChars = chars(KEYBOARD_LAYOUTS.url.letters.rows);
    for (const c of ['.', ':', '/', '-']) expect(urlChars).toContain(c);
  });

  it('text helpers', () => {
    expect(shiftChar('ä')).toBe('Ä');
    expect(shiftChar('ß')).toBe('ß');
    expect(deleteLast('Grüße😀')).toBe('Grüße');
    expect(deleteLast('')).toBe('');
    expect(appendText('abc', 'de', 4)).toBe('abcd');
    expect(
      physicalKeyEdit({
        key: 'a',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        isComposing: false,
      }),
    ).toEqual({
      insert: 'a',
    });
    expect(
      physicalKeyEdit({
        key: 'Backspace',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        isComposing: false,
      }),
    ).toBe('delete');
    expect(
      physicalKeyEdit({
        key: 'ArrowLeft',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        isComposing: false,
      }),
    ).toBeNull();
    expect(
      physicalKeyEdit({
        key: 'c',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        isComposing: false,
      }),
    ).toBeNull();
  });
});

function mountKeyboard(initial = '', layout: 'de' | 'en' | 'url' = 'de') {
  const [value, setValue] = createSignal(initial);
  const onDone = vi.fn();
  h = mountWithFocus(() => (
    <>
      <TextField value={value()} label="Suche" />
      <OnScreenKeyboard
        id="kb"
        value={value()}
        onInput={setValue}
        layout={layout}
        onDone={onDone}
      />
    </>
  ));
  return { value, onDone };
}

describe('OnScreenKeyboard', () => {
  it('types with OK, toggles shift and switches to digits', async () => {
    const { value } = mountKeyboard();
    await tick();
    expect(focusedElement()?.getAttribute('data-key')).toBe('a');
    await pressN('ArrowRight', 1);
    press('Enter'); // b
    h?.fm.focus('kb-shift');
    press('Enter');
    h?.fm.focus('kb-mode');
    await pressN('ArrowUp', 1);
    expect(focusedElement()?.textContent).toMatch(/^[A-ZÄÖÜ]/);
    press('Enter');
    expect(value()).toMatch(/^b[A-ZÄÖÜß]$/);

    h?.fm.focus('kb-mode');
    press('Enter');
    await tick();
    // Digits page; focus stays on the mode key.
    expect(focusedElement()?.getAttribute('data-key')).toBe('mode');
    expect(document.querySelector('[data-key="1"]')).not.toBeNull();
    expect(document.querySelector('[data-key="a"]')).toBeNull();
  });

  it('deletes repeatedly while OK is held on ⌫ and stops on release', async () => {
    vi.useFakeTimers();
    const { value } = mountKeyboard('abcdefghij');
    await vi.advanceTimersByTimeAsync(0);
    h?.fm.focus('kb-delete');
    // Long OK (the input controller reports it after the hold threshold).
    h?.fm.longSelect();
    expect(value()).toBe('abcdefghi');
    await vi.advanceTimersByTimeAsync(timing.deleteRepeat * 3);
    expect(value()).toBe('abcdef');
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    await vi.advanceTimersByTimeAsync(timing.deleteRepeat * 5);
    expect(value()).toBe('abcdef');
  });

  it('deletes repeatedly while the pointer holds ⌫', async () => {
    vi.useFakeTimers();
    const { value } = mountKeyboard('abcdefghij');
    await vi.advanceTimersByTimeAsync(0);
    const del = must(document.querySelector<HTMLElement>('[data-key="delete"]'));
    del.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(timing.holdDelay - 1);
    expect(value()).toBe('abcdefghij');
    await vi.advanceTimersByTimeAsync(1 + timing.deleteRepeat * 2);
    expect(value()).toBe('abcdefg');
    window.dispatchEvent(new MouseEvent('mouseup'));
    // The click after the hold must not delete once more.
    del.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(timing.deleteRepeat * 5);
    expect(value()).toBe('abcdefg');
  });

  it('accepts physical typing without a native input (Backspace edits, not Back)', async () => {
    const { value } = mountKeyboard();
    await tick();
    for (const key of ['M', 'a', 't', 'r', 'i', 'x', ' ', 'ü']) press(key);
    expect(value()).toBe('Matrix ü');
    press('Backspace');
    press('Backspace');
    expect(value()).toBe('Matrix');
    // Arrows still move focus.
    await pressN('ArrowDown', 1);
    expect(focusedElement()?.getAttribute('data-key')).toBe('g');
    expect(document.querySelector('input, textarea')).toBeNull();
    expect(document.querySelector('.cf-textfield')?.textContent).toContain('Matrix');
  });
});

describe('TextField', () => {
  it('masks passwords', () => {
    h = mountWithFocus(() => <TextField value="geheim" masked label="Passwort" />);
    const text = document.querySelector('.cf-textfield')?.textContent ?? '';
    expect(text).not.toContain('geheim');
    expect(text).toContain('••••••');
  });
});

describe('OnScreenKeyboard geometry and labels', () => {
  it('reads its stage origin per decision, not once (it may still be moving in)', async () => {
    const [value, setValue] = createSignal('');
    h = mountWithFocus(() => (
      <OnScreenKeyboard id="kb" value={value()} onInput={setValue} layout="en" />
    ));
    await tick();
    let left = 100;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      left,
      top: 0,
      right: left + 1000,
      bottom: 400,
      width: 1000,
      height: 400,
      x: left,
      y: 0,
      toJSON: () => ({}),
    }));
    const leaf = must(h.fm.focused.get(), 'focused') as unknown as {
      options: { getRect: () => { left: number } };
    };
    // Mid enter animation (translated by 100 px) at the first geometry read …
    expect(leaf.options.getRect().left).toBe(100);
    // … then the keyboard arrives at its final place.
    left = 0;
    await tick();
    expect(leaf.options.getRect().left).toBe(0);
    spy.mockRestore();
  });

  it('has English key labels by default and takes translations', async () => {
    const [value, setValue] = createSignal('');
    h = mountWithFocus(() => <OnScreenKeyboard value={value()} onInput={setValue} layout="en" />);
    await tick();
    const space = must(document.querySelector('[data-key="space"]'), 'space');
    expect(space.getAttribute('aria-label')).toBe('Space');
    expect(document.querySelector('[data-key="delete"]')?.getAttribute('aria-label')).toBe(
      'Delete',
    );
    h.dispose();
    h = mountWithFocus(() => (
      <OnScreenKeyboard
        value={value()}
        onInput={setValue}
        layout="de"
        labels={{ space: 'Leerzeichen', delete: 'Löschen' }}
      />
    ));
    await tick();
    expect(document.querySelector('[data-key="space"]')?.getAttribute('aria-label')).toBe(
      'Leerzeichen',
    );
    expect(document.querySelector('[data-key="space"]')?.textContent).toContain('Leerzeichen');
    expect(document.querySelector('[data-key="delete"]')?.getAttribute('aria-label')).toBe(
      'Löschen',
    );
    expect(document.querySelector('[data-key="done"]')?.getAttribute('aria-label')).toBe('Done');
  });
});
