import type { FocusNode } from './manager';
import type { Rect } from './types';

const elementOf = new WeakMap<FocusNode, Element>();
const nodeOf = new WeakMap<Element, FocusNode>();

/** Associates a focus node with its DOM element (or clears it with `null`). */
export function bindElement(node: FocusNode, element: Element | null): void {
  const previous = elementOf.get(node);
  if (previous && nodeOf.get(previous) === node) nodeOf.delete(previous);
  if (element) {
    elementOf.set(node, element);
    nodeOf.set(element, node);
  } else {
    elementOf.delete(node);
  }
}

export function getElement(node: FocusNode): Element | undefined {
  return elementOf.get(node);
}

/** Nearest focus node bound to `element` or one of its ancestors. */
export function nodeFromElement(element: Element | null): FocusNode | null {
  for (let el = element; el; el = el.parentElement) {
    const node = nodeOf.get(el);
    if (node?.alive) return node;
  }
  return null;
}

/** `getRect` implementation for a bound node. Reads layout; never writes. */
export function elementRect(node: FocusNode): Rect | null {
  const el = elementOf.get(node);
  return el ? el.getBoundingClientRect() : null;
}

/**
 * Order comparator by document position of the bound elements. Nodes without
 * a connected element compare equal (the manager then falls back to creation
 * order). `compareDocumentPosition` does not force layout.
 */
export function compareDomOrder(a: FocusNode, b: FocusNode): number {
  const ea = elementOf.get(a);
  const eb = elementOf.get(b);
  if (!ea || !eb || ea === eb) return 0;
  const position = ea.compareDocumentPosition(eb);
  if (position & Node.DOCUMENT_POSITION_DISCONNECTED) return 0;
  if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
  if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
  return 0;
}
