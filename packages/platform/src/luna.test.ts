import { afterEach, describe, expect, it, vi } from 'vitest';
import { bridgeFactoryFromWindow, createLunaClient, LunaError } from './luna';
import { fakeBridgeFactory } from './test-utils';

const SYSPROP = 'luna://com.webos.service.tv.systemproperty/getSystemInfo';

describe('createLunaClient', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves successful calls and sends params as JSON', async () => {
    const fake = fakeBridgeFactory({
      [SYSPROP]: (params) => ({ returnValue: true, modelName: 'OLED55A19LA', echo: params }),
    });
    const luna = createLunaClient({ createBridge: fake.factory });
    const response = await luna.call('com.webos.service.tv.systemproperty', 'getSystemInfo', {
      keys: ['modelName'],
    });
    expect(response.modelName).toBe('OLED55A19LA');
    expect(fake.calls).toEqual([{ uri: SYSPROP, params: { keys: ['modelName'] } }]);
    expect(luna.available).toBe(true);
  });

  it('accepts luna:// service URIs', async () => {
    const fake = fakeBridgeFactory({ [SYSPROP]: () => ({ returnValue: true }) });
    const luna = createLunaClient({ createBridge: fake.factory });
    await luna.call('luna://com.webos.service.tv.systemproperty/', 'getSystemInfo');
    expect(fake.calls[0]?.uri).toBe(SYSPROP);
  });

  it('rejects with the service error on returnValue false', async () => {
    const fake = fakeBridgeFactory({
      [SYSPROP]: () => ({
        returnValue: false,
        errorCode: 'ERROR_06',
        errorText: 'Invalid argument',
      }),
    });
    const luna = createLunaClient({ createBridge: fake.factory });
    const error = await luna
      .call('com.webos.service.tv.systemproperty', 'getSystemInfo')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LunaError);
    expect(error).toMatchObject({
      kind: 'service',
      errorCode: 'ERROR_06',
      errorText: 'Invalid argument',
      uri: SYSPROP,
    });
  });

  it('rejects unparseable responses', async () => {
    const fake = fakeBridgeFactory({ [SYSPROP]: () => 'not json' });
    const luna = createLunaClient({ createBridge: fake.factory });
    await expect(
      luna.call('com.webos.service.tv.systemproperty', 'getSystemInfo'),
    ).rejects.toMatchObject({ kind: 'parse' });
  });

  it('cancels the bridge after a one-shot response (success or error)', async () => {
    const fake = fakeBridgeFactory({
      [SYSPROP]: () => ({ returnValue: true }),
      'luna://a.b/c': () => ({ returnValue: false, errorCode: 1 }),
    });
    const luna = createLunaClient({ createBridge: fake.factory });
    await luna.call('com.webos.service.tv.systemproperty', 'getSystemInfo');
    expect(fake.cancelled).toBe(1);
    await luna.call('a.b', 'c').catch(() => undefined);
    expect(fake.cancelled).toBe(2);
  });

  it('still resolves when cancel() throws after a response', async () => {
    const luna = createLunaClient({
      createBridge: () => {
        const bridge = {
          onservicecallback: null as ((m: string) => void) | null,
          call() {
            queueMicrotask(() => bridge.onservicecallback?.('{"returnValue":true,"x":1}'));
          },
          cancel() {
            throw new Error('already closed');
          },
        };
        return bridge;
      },
    });
    await expect(luna.call('a.b', 'c')).resolves.toMatchObject({ x: 1 });
  });

  it('times out and cancels a hanging call', async () => {
    vi.useFakeTimers();
    const fake = fakeBridgeFactory({ [SYSPROP]: 'hang' });
    const luna = createLunaClient({ createBridge: fake.factory, timeoutMs: 500 });
    const result = luna
      .call('com.webos.service.tv.systemproperty', 'getSystemInfo')
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(499);
    expect(fake.cancelled).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ kind: 'timeout' });
    expect(fake.cancelled).toBe(1);
  });

  it('honours a per-call timeout', async () => {
    vi.useFakeTimers();
    const fake = fakeBridgeFactory({ [SYSPROP]: 'hang' });
    const luna = createLunaClient({ createBridge: fake.factory, timeoutMs: 10_000 });
    const result = luna
      .call('com.webos.service.tv.systemproperty', 'getSystemInfo', {}, { timeoutMs: 50 })
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(50);
    expect(await result).toMatchObject({ kind: 'timeout' });
  });

  it('ignores late responses after a timeout', async () => {
    vi.useFakeTimers();
    let deliver: (() => void) | undefined;
    const luna = createLunaClient({
      timeoutMs: 10,
      createBridge: () => {
        const bridge = {
          onservicecallback: null as ((m: string) => void) | null,
          call() {
            const callback = bridge.onservicecallback;
            deliver = () => callback?.('{"returnValue":true}');
          },
          cancel() {
            // no-op
          },
        };
        return bridge;
      },
    });
    const result = luna.call('a.b', 'c').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    deliver?.();
    expect(await result).toMatchObject({ kind: 'timeout' });
  });

  it('rejects as unavailable without a bridge', async () => {
    const luna = createLunaClient({ createBridge: null });
    expect(luna.available).toBe(false);
    await expect(luna.call('a.b', 'c')).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('rejects as unavailable when the bridge throws', async () => {
    const luna = createLunaClient({
      createBridge: () => ({
        onservicecallback: null,
        call() {
          throw new Error('denied');
        },
        cancel() {
          // no-op
        },
      }),
    });
    await expect(luna.call('a.b', 'c')).rejects.toMatchObject({ kind: 'unavailable' });
  });
});

describe('bridgeFactoryFromWindow', () => {
  it('uses PalmServiceBridge when present', () => {
    class PalmServiceBridge {
      onservicecallback = null;
      call() {
        // no-op
      }
      cancel() {
        // no-op
      }
    }
    const factory = bridgeFactoryFromWindow({ PalmServiceBridge });
    expect(factory?.()).toBeInstanceOf(PalmServiceBridge);
    expect(bridgeFactoryFromWindow(window)).toBeNull();
    expect(bridgeFactoryFromWindow(undefined)).toBeNull();
  });
});
