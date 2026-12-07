import type { InputAction } from './types';

/**
 * Key mapping shared by all adapters.
 *
 * TV remotes are identified by `keyCode` (LG and Samsung document key codes,
 * not `key` values); desktop keyboards by `key`, with `keyCode` as fallback.
 */

/** The subset of `KeyboardEvent` the mappers read (easy to fake in tests). */
export interface KeyLike {
  readonly key?: string;
  readonly keyCode?: number;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly target?: EventTarget | null;
  /** Preferred over `target` when present (sees into shadow roots). */
  composedPath?(): EventTarget[];
}

/** Reads the legacy `keyCode` without tripping deprecation lint at call sites. */
export function legacyKeyCode(event: KeyLike): number {
  return typeof event.keyCode === 'number' ? event.keyCode : 0;
}

export type KeyCodeMap = Readonly<Record<number, InputAction>>;

/**
 * LG webOS remote. Verified against webostv.developer.lge.com
 * ("Magic Remote" guide, key code tables) except where noted.
 */
export const WEBOS_KEY_CODES: KeyCodeMap = {
  37: 'left',
  38: 'up',
  39: 'right',
  40: 'down',
  13: 'select', // OK
  461: 'back', // 0x1CD
  415: 'play',
  19: 'pause',
  413: 'stop',
  417: 'fastForward',
  412: 'rewind',
  // NOT in LG's tables: combined play/pause as sent by some BT/CEC devices
  // (Chromium VKEY_MEDIA_PLAY_PAUSE). Harmless if never sent.
  179: 'playPause',
};

/**
 * Samsung Tizen remote (Back 10009, MediaPlayPause 10252). Media keys only
 * arrive after `tizen.tvinputdevice.registerKey()`, which the Tizen adapter
 * does at start (see tizen.ts).
 */
export const TIZEN_KEY_CODES: KeyCodeMap = {
  37: 'left',
  38: 'up',
  39: 'right',
  40: 'down',
  13: 'select',
  10009: 'back',
  10252: 'playPause',
  415: 'play',
  19: 'pause',
  413: 'stop',
  417: 'fastForward',
  412: 'rewind',
};

/** Desktop keyboard by `KeyboardEvent.key` (incl. pre-standard IE/old names). */
const KEYBOARD_KEYS: Readonly<Record<string, InputAction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Up: 'up',
  Down: 'down',
  Left: 'left',
  Right: 'right',
  Enter: 'select',
  // Space toggles playback (as in YouTube/Netflix web) instead of acting as a
  // second "select": a context-free mapping cannot know whether a player is
  // open. Outside the player, consumers may treat `playPause` like `select`.
  ' ': 'playPause',
  Spacebar: 'playPause',
  Escape: 'back',
  Esc: 'back',
  Backspace: 'back',
  BrowserBack: 'back',
  GoBack: 'back',
  MediaPlayPause: 'playPause',
  MediaPlay: 'play',
  MediaPause: 'pause',
  MediaStop: 'stop',
  MediaFastForward: 'fastForward',
  MediaRewind: 'rewind',
  // Letter shortcuts (YouTube convention). Never active in text fields.
  k: 'playPause',
  K: 'playPause',
  j: 'rewind',
  J: 'rewind',
  l: 'fastForward',
  L: 'fastForward',
};

/** Desktop keyboard by `keyCode`, used only when `key` is missing/unknown. */
const KEYBOARD_KEY_CODES: KeyCodeMap = {
  37: 'left',
  38: 'up',
  39: 'right',
  40: 'down',
  13: 'select',
  32: 'playPause',
  27: 'back',
  8: 'back',
  166: 'back', // BrowserBack
  179: 'playPause', // MediaPlayPause
  178: 'stop', // MediaStop
};

/**
 * Actions that stay active while a text field has focus: they cannot edit
 * text (Back closes the field/keyboard, media keys control playback).
 * Up/Down additionally work in single-line inputs to leave the field.
 */
const ACTIONS_IN_TEXT_FIELD = new Set<InputAction>([
  'back',
  'playPause', // Space and letter shortcuts are excluded via TEXT_EDITING_KEYS
  'play',
  'pause',
  'stop',
  'fastForward',
  'rewind',
]);

/** Keys whose `back` meaning would delete text and must not fire in fields. */
const TEXT_EDITING_KEYS = new Set(['Backspace', ' ', 'Spacebar', 'k', 'K', 'j', 'J', 'l', 'L']);
const TEXT_EDITING_KEY_CODES = new Set([8, 32]);

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'reset',
  'submit',
]);

/**
 * Inputs whose value the arrow keys change (spin buttons, sliders, date
 * segments). Up/Down must stay with the control, so they are not mapped.
 */
const VALUE_INPUT_TYPES = new Set([
  'number',
  'range',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
]);

/** `contenteditable` attribute values that make an element editable. */
const CONTENT_EDITABLE_VALUES = new Set(['', 'true', 'plaintext-only']);

/**
 * - `single-line`: text input; Up/Down still leave the field.
 * - `multi-line`: textarea, contenteditable, multi-line textbox; arrows stay inside.
 * - `select`: arrows change the selection.
 * - `value`: number/range/date… inputs; arrows change the value.
 */
export type EditableKind = 'single-line' | 'multi-line' | 'select' | 'value';

/**
 * Classifies an event target as a control that consumes editing keys. Uses
 * tag names and properties instead of `instanceof` so it works across
 * windows/realms. Read-only and disabled form controls do not count.
 */
export function editableKind(target: EventTarget | null | undefined): EditableKind | null {
  if (!target || typeof target !== 'object') return null;
  const el = target as Partial<HTMLInputElement>;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    if (el.disabled === true) return null;
    if (tag !== 'SELECT' && el.readOnly === true) return null;
  }
  if (tag === 'INPUT') {
    const type = typeof el.type === 'string' ? el.type.toLowerCase() : 'text';
    if (VALUE_INPUT_TYPES.has(type)) return 'value';
    return NON_TEXT_INPUT_TYPES.has(type) ? null : 'single-line';
  }
  if (tag === 'TEXTAREA') return 'multi-line';
  if (tag === 'SELECT') return 'select';
  if (el.isContentEditable === true) return 'multi-line';
  const attr = (name: string): string | null =>
    typeof el.getAttribute === 'function' ? el.getAttribute(name) : null;
  const contentEditable = attr('contenteditable');
  if (contentEditable !== null && CONTENT_EDITABLE_VALUES.has(contentEditable.toLowerCase())) {
    return 'multi-line';
  }
  if (attr('role') === 'textbox') {
    return attr('aria-multiline') === 'true' ? 'multi-line' : 'single-line';
  }
  return null;
}

/** Own-property lookup, so keys like `toString` never hit `Object.prototype`. */
function lookup<K extends PropertyKey, V>(table: Readonly<Record<K, V>>, key: K): V | null {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
}

/**
 * `key` values that carry no information: empty, `Unidentified` (common for
 * TV remote buttons) and `Dead` (dead keys / IME). The keyCode decides then.
 */
const NO_KEY = new Set(['', 'Unidentified', 'Dead']);

/** The innermost target: `composedPath()[0]` sees through shadow roots. */
function originalTarget(event: KeyLike): EventTarget | null | undefined {
  if (typeof event.composedPath === 'function') {
    const [first] = event.composedPath();
    if (first) return first;
  }
  return event.target;
}

/**
 * Maps a key event using platform key codes first, then the desktop keyboard
 * table. Returns `null` for modifier combos (browser shortcuts) and for keys
 * that would edit text when the target is a text field.
 */
export function mapKeyEvent(event: KeyLike, platformCodes?: KeyCodeMap): InputAction | null {
  if (event.ctrlKey === true || event.altKey === true || event.metaKey === true) return null;

  const code = legacyKeyCode(event);
  const rawKey = event.key ?? '';
  const key = NO_KEY.has(rawKey) ? '' : rawKey;
  let action: InputAction | null = platformCodes ? lookup(platformCodes, code) : null;
  if (action === null && key) action = lookup(KEYBOARD_KEYS, key);
  if (action === null && !key) action = lookup(KEYBOARD_KEY_CODES, code);
  if (action === null) return null;

  const kind = editableKind(originalTarget(event));
  if (kind === null) return action;
  if (TEXT_EDITING_KEYS.has(key) || (!key && TEXT_EDITING_KEY_CODES.has(code))) return null;
  if (ACTIONS_IN_TEXT_FIELD.has(action)) return action;
  if (kind === 'single-line' && (action === 'up' || action === 'down')) return action;
  return null;
}
