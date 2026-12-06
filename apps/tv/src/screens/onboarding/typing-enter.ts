import { physicalKeyEdit } from '@cleanfin/ui';
import { onCleanup, onMount, type Accessor } from 'solid-js';

/**
 * Enter on a physical keyboard right after typing submits the form instead
 * of pressing the focused on-screen key.
 *
 * The on-screen keyboard takes printable keys from a physical keyboard, but
 * Enter stays "OK on the focused key" (a TV remote's OK is Enter as well).
 * Someone who just typed "jellyfin.local" and presses Enter means "go", not
 * "type the key under the focus". Remote users never type printable keys, so
 * for them nothing changes; any arrow key ends typing mode.
 */
export function useTypingEnter(options: {
  /** Whether focus is inside the on-screen keyboard (only then it applies). */
  active: Accessor<boolean>;
  onEnter: () => void;
}): void {
  onMount(() => {
    let typing = false;
    let swallowKeyUp = false;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!options.active()) {
        typing = false;
        return;
      }
      if (e.key === 'Enter') {
        if (!typing) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        swallowKeyUp = true;
        if (!e.repeat) options.onEnter();
        return;
      }
      if (physicalKeyEdit(e)) typing = true;
      else if (e.key.startsWith('Arrow') || e.key === 'Escape') typing = false;
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || !swallowKeyUp) return;
      swallowKeyUp = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    });
  });
}

/** Whether the focused element (`[data-focused]`) is inside `container`. */
export function focusInside(container: Element | undefined): boolean {
  if (!container) return false;
  const focused = container.ownerDocument.querySelector('[data-focused]');
  return focused !== null && container.contains(focused);
}
