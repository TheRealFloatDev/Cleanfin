import { describe, expect, it } from 'vitest';
import { HttpError, NetworkError } from '../http/errors';
import type { KeyValueStorage } from '../storage';
import { createStopReportOutbox, type StopReportState } from './stop-outbox';

const STATE: StopReportState = { itemId: 'i', method: 'directPlay', positionSeconds: 42 };

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: (key) => data.get(key) ?? null,
    set: (key, value) => {
      data.set(key, value);
    },
    remove: (key) => {
      data.delete(key);
    },
  };
}

describe('createStopReportOutbox', () => {
  it('records a report before sending and removes it once sent', async () => {
    const sent: StopReportState[] = [];
    const outbox = createStopReportOutbox({
      send: (state) => {
        sent.push(state);
        return Promise.resolve();
      },
    });
    const id = outbox.add(STATE);
    expect(outbox.pending()).toHaveLength(1);
    await outbox.send(id);
    expect(sent).toEqual([STATE]);
    expect(outbox.pending()).toEqual([]);
    // Sending again is a no-op.
    await outbox.send(id);
    expect(sent).toHaveLength(1);
  });

  it('keeps a report after a transient failure and resends it on flush', async () => {
    let online = false;
    const sent: StopReportState[] = [];
    const outbox = createStopReportOutbox({
      send: (state) => {
        if (!online) return Promise.reject(new NetworkError('offline'));
        sent.push(state);
        return Promise.resolve();
      },
    });
    const id = outbox.add(STATE);
    await outbox.send(id);
    expect(outbox.pending()).toMatchObject([{ attempts: 1 }]);
    online = true;
    await outbox.flush();
    expect(sent).toEqual([STATE]);
    expect(outbox.pending()).toEqual([]);
  });

  it('drops reports the server rejects for good, keeps 5xx', async () => {
    let status = 401;
    const outbox = createStopReportOutbox({
      send: () => Promise.reject(new HttpError(status, 'http://jf/Sessions/Playing/Stopped')),
    });
    await outbox.send(outbox.add(STATE));
    expect(outbox.pending()).toEqual([]);
    status = 503;
    await outbox.send(outbox.add(STATE));
    expect(outbox.pending()).toHaveLength(1);
  });

  it('does not send a report twice while it is in flight', async () => {
    let release: () => void = () => undefined;
    let calls = 0;
    const outbox = createStopReportOutbox({
      send: () => {
        calls++;
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
    const id = outbox.add(STATE);
    const first = outbox.send(id);
    await outbox.flush();
    expect(calls).toBe(1);
    release();
    await first;
    expect(outbox.pending()).toEqual([]);
  });

  it('persists pending reports per key and sends them after a restart', async () => {
    const storage = memoryStorage();
    const failing = createStopReportOutbox({
      storage,
      key: 'stops.p1',
      send: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    failing.add(STATE);
    expect(storage.data.has('stops.p1')).toBe(true);

    const sent: StopReportState[] = [];
    const restarted = createStopReportOutbox({
      storage,
      key: 'stops.p1',
      send: (state) => {
        sent.push(state);
        return Promise.resolve();
      },
    });
    expect(restarted.pending()).toHaveLength(1);
    await restarted.flush();
    expect(sent).toEqual([STATE]);
    expect(storage.data.has('stops.p1')).toBe(false);
  });

  it('is bounded by count, age and attempts and ignores corrupt storage', async () => {
    let now = 0;
    const storage = memoryStorage();
    storage.set('k', '{not json');
    const outbox = createStopReportOutbox({
      storage,
      key: 'k',
      now: () => now,
      maxEntries: 2,
      maxAgeMs: 1000,
      maxAttempts: 2,
      send: () => Promise.reject(new NetworkError('offline')),
    });
    expect(outbox.pending()).toEqual([]);
    outbox.add({ ...STATE, itemId: 'a' });
    outbox.add({ ...STATE, itemId: 'b' });
    outbox.add({ ...STATE, itemId: 'c' });
    expect(outbox.pending().map((e) => e.state.itemId)).toEqual(['b', 'c']);
    await outbox.flush();
    await outbox.flush();
    expect(outbox.pending()).toEqual([]); // two failed attempts each
    outbox.add(STATE);
    now = 5000;
    await outbox.flush();
    expect(outbox.pending()).toEqual([]); // too old
  });
});
