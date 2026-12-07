/**
 * Trailing debounce: `push(value)` restarts the timer; `fn` runs with the last
 * value once nothing was pushed for `ms`. A value equal (`equals`, default
 * `===`) to the last delivered one is dropped, so moving away and back to the
 * same item within the window never fires.
 */
export interface Settler<T> {
  push(value: T): void;
  /** Deliver the pending value now (if any). */
  flush(): void;
  cancel(): void;
}

export function createSettler<T>(
  ms: number,
  fn: (value: T) => void,
  equals: (a: T, b: T) => boolean = (a, b) => a === b,
): Settler<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { value: T } | undefined;
  let delivered: { value: T } | undefined;
  const deliver = (): void => {
    timer = undefined;
    const next = pending;
    pending = undefined;
    if (!next || (delivered && equals(delivered.value, next.value))) return;
    delivered = next;
    fn(next.value);
  };
  return {
    push(value) {
      pending = { value };
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(deliver, ms);
    },
    flush() {
      if (timer !== undefined) clearTimeout(timer);
      deliver();
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      pending = undefined;
    },
  };
}
