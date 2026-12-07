import type { AccessCheck } from '@cleanfin/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTokenProbe } from './token-probe';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(results: AccessCheck[]) {
  const check = vi.fn(() => Promise.resolve(results.shift() ?? 'valid'));
  const onRejected = vi.fn();
  const probe = createTokenProbe({
    check,
    onRejected,
    debounceMs: 100,
    confirmDelayMs: 1000,
    cooldownMs: 10_000,
    now: () => Date.now(),
  });
  return { probe, check, onRejected };
}

describe('createTokenProbe', () => {
  it('signs out when the server is reachable but authenticated requests fail twice', async () => {
    const { probe, check, onRejected } = setup(['suspect', 'suspect']);
    probe.report();
    probe.report(); // a burst → one check
    probe.report();
    await vi.advanceTimersByTimeAsync(100);
    expect(check).toHaveBeenCalledTimes(1);
    expect(onRejected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(check).toHaveBeenCalledTimes(2);
    expect(onRejected).toHaveBeenCalledTimes(1);
    // Once rejected, nothing more happens.
    probe.report();
    await vi.advanceTimersByTimeAsync(5000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('a real 401 is enough', async () => {
    const { probe, onRejected } = setup(['unauthorized']);
    probe.report();
    await vi.advanceTimersByTimeAsync(100);
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it('never signs out when the server is unreachable (flaky network / offline)', async () => {
    const { probe, check, onRejected } = setup(['unreachable', 'unreachable', 'unreachable']);
    probe.report();
    await vi.advanceTimersByTimeAsync(2000);
    expect(check).toHaveBeenCalledTimes(1);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it('a single suspect result followed by a good answer keeps the session', async () => {
    const { probe, onRejected } = setup(['suspect', 'valid']);
    probe.report();
    await vi.advanceTimersByTimeAsync(2000);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it('a suspect result followed by an unreachable server keeps the session', async () => {
    const { probe, onRejected } = setup(['suspect', 'unreachable']);
    probe.report();
    await vi.advanceTimersByTimeAsync(2000);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it('ignores reports during the cooldown after an inconclusive check', async () => {
    const { probe, check } = setup(['valid', 'valid']);
    probe.report();
    await vi.advanceTimersByTimeAsync(200);
    expect(check).toHaveBeenCalledTimes(1);
    probe.report();
    await vi.advanceTimersByTimeAsync(5000);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6000);
    probe.report();
    await vi.advanceTimersByTimeAsync(200);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('a failing probe counts as inconclusive; dispose stops a pending check', async () => {
    const check = vi.fn(() => Promise.reject(new Error('boom')));
    const onRejected = vi.fn();
    const probe = createTokenProbe({ check, onRejected, debounceMs: 100 });
    probe.report();
    await vi.advanceTimersByTimeAsync(200);
    expect(onRejected).not.toHaveBeenCalled();

    const second = setup(['suspect', 'suspect']);
    second.probe.report();
    await vi.advanceTimersByTimeAsync(100);
    second.probe.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(second.onRejected).not.toHaveBeenCalled();
  });

  it('checkNow (a whole screen failed): one immediate check decides', async () => {
    const rejectedNow = setup(['suspect']);
    await expect(rejectedNow.probe.checkNow()).resolves.toBe(true);
    expect(rejectedNow.check).toHaveBeenCalledTimes(1);
    expect(rejectedNow.onRejected).toHaveBeenCalledTimes(1);
    // Already rejected: no further probes, the answer stays.
    await expect(rejectedNow.probe.checkNow()).resolves.toBe(true);
    expect(rejectedNow.check).toHaveBeenCalledTimes(1);

    const offline = setup(['unreachable']);
    await expect(offline.probe.checkNow()).resolves.toBe(false);
    expect(offline.onRejected).not.toHaveBeenCalled();
    const fine = setup(['valid']);
    await expect(fine.probe.checkNow()).resolves.toBe(false);
    expect(fine.onRejected).not.toHaveBeenCalled();
  });
});
