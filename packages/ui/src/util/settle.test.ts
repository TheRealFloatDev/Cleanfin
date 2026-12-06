import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettler } from './settle';

afterEach(() => {
  vi.useRealTimers();
});

describe('createSettler', () => {
  it('delivers only the last value after the rest period', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const s = createSettler(300, fn);
    s.push(1);
    vi.advanceTimersByTime(200);
    s.push(2);
    vi.advanceTimersByTime(299);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('drops a value equal to the last delivered one', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const s = createSettler(300, fn, (a: { id: number }, b) => a.id === b.id);
    s.push({ id: 1 });
    vi.advanceTimersByTime(300);
    s.push({ id: 2 });
    vi.advanceTimersByTime(100);
    s.push({ id: 1 });
    vi.advanceTimersByTime(300);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('flush delivers at once, cancel drops the pending value', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const s = createSettler(300, fn);
    s.push('a');
    s.flush();
    expect(fn).toHaveBeenCalledWith('a');
    s.push('b');
    s.cancel();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
