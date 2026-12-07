interface IdleHandle {
  cancel(): void;
}

interface IdleWindow {
  requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
}

/**
 * Runs `task` when the main thread is idle (fallback: next macrotask), so
 * non-critical work (BlurHash decoding) never delays a focus move or a frame.
 */
export function whenIdle(task: () => void, timeout = 120): IdleHandle {
  const w = (typeof window === 'undefined' ? {} : window) as IdleWindow;
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(task, { timeout });
    return {
      cancel: () => {
        w.cancelIdleCallback?.(id);
      },
    };
  }
  const id = setTimeout(task, 0);
  return {
    cancel: () => {
      clearTimeout(id);
    },
  };
}
