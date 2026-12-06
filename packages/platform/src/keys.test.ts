import { describe, expect, it } from 'vitest';
import { createBrowserPlatform } from './browser';
import { editableKind, mapKeyEvent, TIZEN_KEY_CODES } from './keys';
import { keyEvent } from './test-utils';
import { createTizenPlatform } from './tizen';
import { createWebosPlatform } from './webos';

function input(type = 'text'): HTMLInputElement {
  const el = document.createElement('input');
  el.type = type;
  return el;
}

describe('browser key mapping', () => {
  const platform = createBrowserPlatform({ window });
  const map = (init: Parameters<typeof keyEvent>[0]) => platform.mapKey(keyEvent(init));

  it.each([
    ['ArrowUp', 'up'],
    ['ArrowDown', 'down'],
    ['ArrowLeft', 'left'],
    ['ArrowRight', 'right'],
    ['Up', 'up'], // legacy key names
    ['Enter', 'select'],
    [' ', 'playPause'],
    ['Escape', 'back'],
    ['Backspace', 'back'],
    ['BrowserBack', 'back'],
    ['MediaPlayPause', 'playPause'],
    ['MediaPlay', 'play'],
    ['MediaPause', 'pause'],
    ['MediaStop', 'stop'],
    ['MediaFastForward', 'fastForward'],
    ['MediaRewind', 'rewind'],
    ['k', 'playPause'],
    ['j', 'rewind'],
    ['L', 'fastForward'],
  ])('maps key %j to %s', (key, action) => {
    expect(map({ key })).toBe(action);
  });

  it('falls back to keyCode when key is missing', () => {
    expect(map({ keyCode: 38 })).toBe('up');
    expect(map({ keyCode: 13 })).toBe('select');
    expect(map({ keyCode: 27 })).toBe('back');
    expect(map({ keyCode: 179 })).toBe('playPause');
  });

  it('ignores unknown keys and modifier combos', () => {
    expect(map({ key: 'a' })).toBeNull();
    expect(map({ key: 'F5' })).toBeNull();
    expect(map({ key: 'ArrowLeft', ctrlKey: true })).toBeNull();
    expect(map({ keyCode: 461 })).toBeNull(); // webOS Back is not a desktop key
  });

  describe('text field exception', () => {
    it('returns null for keys that edit text', () => {
      const target = input();
      for (const key of ['a', 'k', ' ', 'Backspace', 'ArrowLeft', 'ArrowRight', 'Enter']) {
        expect(map({ key, target })).toBeNull();
      }
    });

    it('keeps non-editing keys in single-line inputs', () => {
      const target = input('search');
      expect(map({ key: 'Escape', target })).toBe('back');
      expect(map({ key: 'ArrowDown', target })).toBe('down');
      expect(map({ key: 'ArrowUp', target })).toBe('up');
      expect(map({ key: 'MediaPlayPause', target })).toBe('playPause');
    });

    it('does not map Up/Down in textareas, selects and contenteditable', () => {
      const textarea = document.createElement('textarea');
      const select = document.createElement('select');
      const editable = document.createElement('div');
      Object.defineProperty(editable, 'isContentEditable', { value: true });
      for (const target of [textarea, select, editable]) {
        expect(map({ key: 'ArrowDown', target })).toBeNull();
        expect(map({ key: 'Escape', target })).toBe('back');
      }
    });

    it('treats non-text inputs like normal elements', () => {
      expect(map({ key: 'Enter', target: input('checkbox') })).toBe('select');
      expect(map({ key: ' ', target: input('button') })).toBe('playPause');
    });
  });
});

describe('editableKind', () => {
  it('classifies targets', () => {
    expect(editableKind(input())).toBe('single-line');
    expect(editableKind(input('password'))).toBe('single-line');
    expect(editableKind(input('range'))).toBeNull();
    expect(editableKind(document.createElement('textarea'))).toBe('multi-line');
    expect(editableKind(document.createElement('button'))).toBeNull();
    expect(editableKind(null)).toBeNull();
    expect(editableKind(window)).toBeNull();
  });
});

describe('webOS key mapping', () => {
  const platform = createWebosPlatform({ window });
  const map = (init: Parameters<typeof keyEvent>[0]) => platform.mapKey(keyEvent(init));

  it.each([
    [37, 'left'],
    [38, 'up'],
    [39, 'right'],
    [40, 'down'],
    [13, 'select'],
    [461, 'back'],
    [415, 'play'],
    [19, 'pause'],
    [413, 'stop'],
    [417, 'fastForward'],
    [412, 'rewind'],
    [179, 'playPause'],
  ])('maps keyCode %i to %s', (keyCode, action) => {
    expect(map({ keyCode })).toBe(action);
  });

  it('prefers the remote keyCode over the reported key name', () => {
    // webOS reports odd `key` values for remote buttons; keyCode decides.
    expect(map({ key: 'Unidentified', keyCode: 461 })).toBe('back');
    expect(map({ key: 'Pause', keyCode: 19 })).toBe('pause');
  });

  it('still understands a USB/BT keyboard', () => {
    expect(map({ key: 'Escape', keyCode: 27 })).toBe('back');
    expect(map({ key: ' ', keyCode: 32 })).toBe('playPause');
  });

  it('keeps Back but not OK/left/right in text fields', () => {
    const target = input();
    expect(map({ keyCode: 461, target })).toBe('back');
    expect(map({ keyCode: 13, key: 'Enter', target })).toBeNull();
    expect(map({ keyCode: 37, key: 'ArrowLeft', target })).toBeNull();
    expect(map({ keyCode: 40, key: 'ArrowDown', target })).toBe('down');
    expect(map({ keyCode: 32, key: ' ', target })).toBeNull();
    expect(map({ keyCode: 415, target })).toBe('play');
  });
});

describe('Tizen fallback key mapping', () => {
  it('maps the Tizen Back and play/pause keys', () => {
    const platform = createTizenPlatform({ window });
    expect(platform.id).toBe('tizen');
    expect(platform.mapKey(keyEvent({ keyCode: 10009 }))).toBe('back');
    expect(platform.mapKey(keyEvent({ keyCode: 10252 }))).toBe('playPause');
    expect(platform.mapKey(keyEvent({ key: 'ArrowUp', keyCode: 38 }))).toBe('up');
    expect(mapKeyEvent(keyEvent({ keyCode: 10009 }), TIZEN_KEY_CODES)).toBe('back');
    platform.dispose();
  });
});
