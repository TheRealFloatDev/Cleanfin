/**
 * On-screen keyboard layouts. A layout is a grid of `columns` units; every row
 * adds up to exactly `columns` (tested). Keys are placed by unit, which gives
 * the focus engine exact logical rects.
 */

export type KeyAction = 'shift' | 'mode' | 'space' | 'delete' | 'done';

export type KeySpec =
  | { type: 'char'; char: string; width?: number }
  | { type: 'text'; text: string; label?: string; width?: number }
  | { type: KeyAction; width?: number };

export interface KeyboardLayout {
  columns: number;
  rows: readonly (readonly KeySpec[])[];
}

/** Base layouts selectable with the `layout` prop. */
export type KeyboardLayoutName = 'de' | 'en' | 'url';
/** Letters or digits/symbols page of a base layout. */
export type KeyboardMode = 'letters' | 'symbols';

const chars = (s: string): KeySpec[] => Array.from(s, (char) => ({ type: 'char', char }));

/** German: a–z plus ä ö ü ß, alphabetical (fast with a D-pad), 6 columns. */
const DE_LETTERS: KeyboardLayout = {
  columns: 6,
  rows: [
    chars('abcdef'),
    chars('ghijkl'),
    chars('mnopqr'),
    chars('stuvwx'),
    chars('yzäöüß'),
    [
      { type: 'shift' },
      { type: 'mode' },
      { type: 'space', width: 2 },
      { type: 'delete' },
      { type: 'done' },
    ],
  ],
};

const EN_LETTERS: KeyboardLayout = {
  columns: 6,
  rows: [
    chars('abcdef'),
    chars('ghijkl'),
    chars('mnopqr'),
    chars('stuvwx'),
    chars("yz-.,'"),
    [
      { type: 'shift' },
      { type: 'mode' },
      { type: 'space', width: 2 },
      { type: 'delete' },
      { type: 'done' },
    ],
  ],
};

const SYMBOLS: KeyboardLayout = {
  columns: 6,
  rows: [
    chars('123456'),
    chars('7890.,'),
    chars('-_/:@?'),
    chars('!&\'"()'),
    chars('#+=*%~'),
    [{ type: 'mode', width: 2 }, { type: 'space', width: 2 }, { type: 'delete' }, { type: 'done' }],
  ],
};

/**
 * Server addresses: digits on top, `.` `:` `/` `-` next to the letters,
 * shortcuts for the scheme. No space.
 */
const URL_LETTERS: KeyboardLayout = {
  columns: 10,
  rows: [
    chars('1234567890'),
    chars('abcdefghij'),
    chars('klmnopqrst'),
    chars('uvwxyz.:/-'),
    [
      { type: 'shift', width: 2 },
      { type: 'mode', width: 2 },
      { type: 'text', text: 'http://', width: 2 },
      { type: 'delete', width: 2 },
      { type: 'done', width: 2 },
    ],
  ],
};

const URL_SYMBOLS: KeyboardLayout = {
  columns: 10,
  rows: [
    chars('1234567890'),
    chars('.:/-_@?=&%'),
    chars('#~+!$*,;[]'),
    [
      { type: 'mode', width: 2 },
      { type: 'text', text: 'https://', width: 2 },
      { type: 'text', text: ':8096', width: 2 },
      { type: 'delete', width: 2 },
      { type: 'done', width: 2 },
    ],
  ],
};

export const KEYBOARD_LAYOUTS: Record<KeyboardLayoutName, Record<KeyboardMode, KeyboardLayout>> = {
  de: { letters: DE_LETTERS, symbols: SYMBOLS },
  en: { letters: EN_LETTERS, symbols: SYMBOLS },
  url: { letters: URL_LETTERS, symbols: URL_SYMBOLS },
};

export function keyWidth(spec: KeySpec): number {
  return spec.width ?? 1;
}

/** Upper-case form of a character key (ß stays ß, as on German keyboards' letter keys). */
export function shiftChar(char: string): string {
  if (char === 'ß') return char;
  const upper = char.toUpperCase();
  return upper.length === 1 ? upper : char;
}

/** Removes the last user-perceived character (surrogate pairs stay intact). */
export function deleteLast(value: string): string {
  const parts = Array.from(value);
  parts.pop();
  return parts.join('');
}

/** Appends `text`, respecting `maxLength` (in code points). */
export function appendText(value: string, text: string, maxLength?: number): string {
  if (maxLength === undefined) return value + text;
  const room = maxLength - Array.from(value).length;
  if (room <= 0) return value;
  return value + Array.from(text).slice(0, room).join('');
}
