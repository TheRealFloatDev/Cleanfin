import { createRoot } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInputController, textEditFromKey, type InputController } from './input';
import { createFocusManager, type FocusManager, type TextEdit } from './manager';
import { FocusProvider, useFocusParent, useTextInput } from './solid';
import type { InputAction } from './types';

const KEYS: Record<string, InputAction> = {
  ArrowRight: 'right',
  Enter: 'select',
  Escape: 'back',
  Backspace: 'back',
  ' ': 'playPause',
  k: 'playPause',
};
const mapKey = (e: KeyboardEvent): InputAction | null => KEYS[e.key] ?? null;

function key(
  type: 'keydown' | 'keyup',
  k: string,
  init: KeyboardEventInit = {},
  target: EventTarget = document,
): KeyboardEvent {
  const event = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function press(k: string, init?: KeyboardEventInit): KeyboardEvent {
  const down = key('keydown', k, init);
  key('keyup', k, init);
  return down;
}

describe('textEditFromKey', () => {
  const base = { ctrlKey: false, metaKey: false, altKey: false, isComposing: false };
  it('maps printable keys, Space, Backspace and Delete', () => {
    expect(textEditFromKey({ ...base, key: 'a' })).toEqual({ type: 'insert', text: 'a' });
    expect(textEditFromKey({ ...base, key: 'Ä' })).toEqual({ type: 'insert', text: 'Ä' });
    expect(textEditFromKey({ ...base, key: ' ' })).toEqual({ type: 'insert', text: ' ' });
    expect(textEditFromKey({ ...base, key: 'Spacebar' })).toEqual({ type: 'insert', text: ' ' });
    expect(textEditFromKey({ ...base, key: '😀' })).toEqual({ type: 'insert', text: '😀' });
    expect(textEditFromKey({ ...base, key: 'Backspace' })).toEqual({ type: 'delete' });
    expect(textEditFromKey({ ...base, key: 'Delete' })).toEqual({ type: 'delete' });
  });

  it('ignores navigation, remote keys, shortcuts, IME composition and native fields', () => {
    for (const k of ['Enter', 'Escape', 'ArrowLeft', 'Unidentified', 'GoBack', 'Tab', '']) {
      expect(textEditFromKey({ ...base, key: k })).toBeNull();
    }
    expect(textEditFromKey({ ...base, key: 'a', ctrlKey: true })).toBeNull();
    expect(textEditFromKey({ ...base, key: 'a', metaKey: true })).toBeNull();
    expect(textEditFromKey({ ...base, key: 'a', altKey: true })).toBeNull();
    expect(textEditFromKey({ ...base, key: 'a', isComposing: true })).toBeNull();
    expect(textEditFromKey({ ...base, key: 'a', keyCode: 229 })).toBeNull();
    const input = document.createElement('input');
    expect(textEditFromKey({ ...base, key: 'a', target: input })).toBeNull();
  });
});

describe('FocusManager text input', () => {
  function screens() {
    const fm = createFocusManager({ schedule: () => undefined });
    const nav = fm.createContainer(null, { orientation: 'horizontal' });
    fm.createLeaf(nav, { id: 'nav' });
    const search = fm.createScope(null, { trap: false });
    const body = fm.createContainer(search);
    fm.createLeaf(body, { id: 'key-a' });
    fm.flush();
    const edits: TextEdit[] = [];
    const remove = fm.pushTextInput({
      owner: body,
      onEdit: (edit) => {
        edits.push(edit);
        return true;
      },
    });
    return { fm, nav, search, body, edits, remove };
  }

  it('offers edits to the handler while its layer is on top, wherever focus is', () => {
    const { fm, edits } = screens();
    expect(fm.isTextInputActive()).toBe(true);
    expect(fm.textInput({ type: 'insert', text: 'x' })).toBe(true);
    // Focus outside the owner (e.g. the top bar of the same screen): still typing.
    fm.focus('nav');
    expect(fm.textInput({ type: 'delete' })).toBe(true);
    expect(edits).toEqual([{ type: 'insert', text: 'x' }, { type: 'delete' }]);
  });

  it('is inactive while the screen is covered or a modal is open, and after removal', () => {
    const { fm, search, edits, remove } = screens();
    const detail = fm.createScope(null, { trap: false });
    fm.createLeaf(detail, {});
    search.setActive(false);
    fm.flush();
    expect(fm.isTextInputActive()).toBe(false);
    expect(fm.textInput({ type: 'insert', text: 'x' })).toBe(false);
    detail.setActive(false);
    search.setActive(true);
    fm.flush();
    expect(fm.isTextInputActive()).toBe(true);

    // A context menu over the screen (modal scope inside the screen's scope).
    const menu = fm.createScope(search, { trap: true });
    fm.createLeaf(menu, {});
    fm.flush();
    expect(fm.isTextInputActive()).toBe(false);
    menu.remove();
    fm.flush();
    expect(fm.isTextInputActive()).toBe(true);

    remove();
    expect(fm.isTextInputActive()).toBe(false);
    expect(edits).toEqual([]);
  });

  it('the newest active handler wins', () => {
    const { fm, body, edits } = screens();
    const other: TextEdit[] = [];
    const remove = fm.pushTextInput({ owner: body, onEdit: (e) => other.push(e) > 0 });
    fm.textInput({ type: 'insert', text: 'a' });
    remove();
    fm.textInput({ type: 'insert', text: 'b' });
    expect(other).toEqual([{ type: 'insert', text: 'a' }]);
    expect(edits).toEqual([{ type: 'insert', text: 'b' }]);
  });
});

describe('input controller in text-input mode', () => {
  let input: InputController | undefined;
  afterEach(() => {
    input?.dispose();
    input = undefined;
  });

  function setup(onUnhandledBack = vi.fn(() => true)) {
    const fm: FocusManager = createFocusManager({ schedule: () => undefined });
    const row = fm.createContainer(null, { orientation: 'horizontal' });
    const onBack = vi.fn(() => true);
    const group = fm.createContainer(row, { orientation: 'horizontal', onBack });
    fm.createLeaf(group, { id: 'a' });
    fm.createLeaf(group, { id: 'b' });
    fm.flush();
    input = createInputController(fm, {
      mapKey,
      onUnhandledBack,
      requestFrame: (cb) => setTimeout(cb, 0),
    });
    let text = '';
    const remove = fm.pushTextInput({
      owner: group,
      onEdit: (edit) => {
        if (edit.type === 'insert') text += edit.text;
        else if (text === '') return false;
        else text = text.slice(0, -1);
        return true;
      },
    });
    return { fm, onBack, onUnhandledBack, text: () => text, remove };
  }

  it('types letters and Space, and Backspace deletes instead of going back', () => {
    const h = setup();
    expect(press('k').defaultPrevented).toBe(true);
    press('o');
    press(' ');
    press('a');
    expect(h.text()).toBe('ko a');
    const down = key('keydown', 'Backspace');
    const up = key('keyup', 'Backspace');
    expect(down.defaultPrevented).toBe(true);
    expect(up.defaultPrevented).toBe(true);
    expect(h.text()).toBe('ko ');
    expect(h.onBack).not.toHaveBeenCalled();
  });

  it('Backspace on empty text is consumed (never leaves the screen by accident)', () => {
    const h = setup();
    expect(press('Backspace').defaultPrevented).toBe(true);
    expect(h.onBack).not.toHaveBeenCalled();
    expect(h.onUnhandledBack).not.toHaveBeenCalled();
  });

  it('Escape still goes back; arrows and Enter still navigate/select', () => {
    const h = setup();
    press('Escape');
    expect(h.onBack).toHaveBeenCalledTimes(1);
    key('keydown', 'ArrowRight');
    expect(h.fm.focused.get()?.id).toBe('b');
    key('keyup', 'ArrowRight');
    expect(h.text()).toBe('');
  });

  it('without an active handler Backspace is back again', () => {
    const h = setup();
    h.remove();
    press('Backspace');
    expect(h.onBack).toHaveBeenCalledTimes(1);
  });

  it('leaves keys aimed at native text fields alone', () => {
    const h = setup();
    const field = document.createElement('input');
    document.body.appendChild(field);
    const event = key('keydown', 'x', {}, field);
    expect(event.defaultPrevented).toBe(false);
    expect(h.text()).toBe('');
    field.remove();
  });
});

describe('useTextInput', () => {
  it('registers for the lifetime of its owner, owned by the surrounding group', () => {
    const manager = createFocusManager({ schedule: () => undefined });
    const edits: TextEdit[] = [];
    let owner: unknown;
    const dispose = createRoot((d) => {
      FocusProvider({
        manager,
        pointer: false,
        get children() {
          owner = useFocusParent();
          useTextInput((edit) => edits.push(edit) > 0);
          return null;
        },
      });
      return d;
    });
    expect(owner).toBe(manager.root);
    expect(manager.textInput({ type: 'insert', text: 'q' })).toBe(true);
    expect(edits).toEqual([{ type: 'insert', text: 'q' }]);
    dispose();
    expect(manager.isTextInputActive()).toBe(false);
  });
});
