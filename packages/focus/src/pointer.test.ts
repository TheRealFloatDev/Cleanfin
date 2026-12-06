import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindElement } from './dom';
import { createFocusManager, type FocusContainerOptions, type FocusManager } from './manager';
import { createPointerController, type PointerController } from './pointer';

let controller: PointerController | undefined;

afterEach(() => {
  controller?.dispose();
  controller = undefined;
  document.body.innerHTML = '';
});

function el(parent: Element, id: string): HTMLElement {
  const e = document.createElement('div');
  e.id = id;
  parent.appendChild(e);
  return e;
}

function setup(rowOptions: FocusContainerOptions = {}) {
  const fm = createFocusManager({ schedule: () => undefined });
  const rowEl = el(document.body, 'row');
  const row = fm.createContainer(null, { orientation: 'horizontal', ...rowOptions });
  bindElement(row, rowEl);
  const onSelect = vi.fn();
  const elements: HTMLElement[] = [];
  for (let i = 0; i < 3; i++) {
    const e = el(rowEl, `item${i}`);
    el(e, `inner${i}`); // a child element, e.g. the poster image
    const node = fm.createLeaf(row, { id: `item${i}`, onSelect });
    bindElement(node, e);
    elements.push(e);
  }
  fm.flush();
  controller = createPointerController(fm);
  return { fm, row, elements, onSelect };
}

function mouse(target: Element, type: string, x: number, y: number): MouseEvent {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

const focusedId = (fm: FocusManager) => fm.focused.get()?.id;

describe('pointer', () => {
  it('hover focuses the leaf under the pointer and switches to pointer mode', () => {
    const { fm } = setup();
    expect(document.documentElement.getAttribute('data-input-mode')).toBe('keys');
    mouse(document.getElementById('inner2') as Element, 'mousemove', 300, 10);
    expect(focusedId(fm)).toBe('item2');
    expect(fm.inputMode.get()).toBe('pointer');
    expect(document.documentElement.getAttribute('data-input-mode')).toBe('pointer');
  });

  it('after D-pad input a resting pointer does not steal focus', () => {
    const { fm, elements } = setup();
    mouse(elements[1] as Element, 'mousemove', 200, 10);
    expect(focusedId(fm)).toBe('item1');
    // D-pad input (the input controller does this on every mapped key).
    fm.setInputMode('keys');
    fm.move('right');
    expect(focusedId(fm)).toBe('item2');
    // Content scrolled under the resting pointer: the browser reports a
    // mousemove at the same position over another element.
    mouse(elements[0] as Element, 'mousemove', 200, 10);
    expect(focusedId(fm)).toBe('item2');
    // Jitter below the threshold is ignored too.
    mouse(elements[0] as Element, 'mousemove', 202, 11);
    expect(focusedId(fm)).toBe('item2');
    expect(fm.inputMode.get()).toBe('keys');
    // A real movement takes over again.
    mouse(elements[0] as Element, 'mousemove', 230, 10);
    expect(focusedId(fm)).toBe('item0');
    expect(fm.inputMode.get()).toBe('pointer');
  });

  it('in pointer mode, a synthetic mousemove without movement is ignored', () => {
    const { fm, elements } = setup();
    mouse(elements[1] as Element, 'mousemove', 200, 10);
    mouse(elements[2] as Element, 'mousemove', 200, 10);
    expect(focusedId(fm)).toBe('item1');
    mouse(elements[2] as Element, 'mousemove', 201, 10);
    expect(focusedId(fm)).toBe('item2');
  });

  it('click focuses and selects', () => {
    const { fm, elements, onSelect } = setup();
    const event = mouse(document.getElementById('inner1') as Element, 'click', 0, 0);
    expect(focusedId(fm)).toBe('item1');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    // Clicking outside any focusable does nothing.
    const outside = mouse(document.body, 'click', 0, 0);
    expect(outside.defaultPrevented).toBe(false);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(elements).toHaveLength(3);
  });

  it('does not focus nodes behind a modal scope', () => {
    const { fm, elements } = setup();
    const sheet = fm.createScope(null);
    fm.createLeaf(sheet, { id: 'sheet' });
    fm.flush();
    mouse(elements[2] as Element, 'mousemove', 300, 10);
    expect(focusedId(fm)).toBe('sheet');
  });

  it('offers wheel events to the nearest container with onWheel', () => {
    const outerWheel = vi.fn(() => true);
    const fm = createFocusManager({ schedule: () => undefined });
    const outerEl = el(document.body, 'outer');
    const outer = fm.createContainer(null, { onWheel: outerWheel });
    bindElement(outer, outerEl);
    const rowEl = el(outerEl, 'row');
    const rowWheel = vi.fn(() => false);
    const row = fm.createContainer(outer, { orientation: 'horizontal', onWheel: rowWheel });
    bindElement(row, rowEl);
    const itemEl = el(rowEl, 'item');
    bindElement(fm.createLeaf(row, { id: 'item' }), itemEl);
    fm.flush();
    controller = createPointerController(fm);

    const event = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    itemEl.dispatchEvent(event);
    expect(rowWheel).toHaveBeenCalledWith({ deltaX: 0, deltaY: 120, deltaMode: 0 });
    expect(outerWheel).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });
});
