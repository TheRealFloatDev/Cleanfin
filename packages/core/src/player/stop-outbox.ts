// Stop reports that must not get lost: recorded before they are sent, kept
// when sending fails (offline, server restarting) and sent again later.
import { HttpError, NetworkError } from '../http/errors';
import type { PlaybackState } from '../playback/reporting';
import type { KeyValueStorage } from '../storage';

/** What a stop report carries (as `PlayerApi.reportStopped` takes it). */
export type StopReportState = PlaybackState & { readonly failed?: boolean | undefined };

/** A stop report waiting to be sent (or sent again). */
export interface PendingStop {
  readonly id: string;
  readonly state: StopReportState;
  /** `now()` when it was recorded (ms). */
  readonly createdAt: number;
  /** Failed sends so far. */
  readonly attempts: number;
}

export interface StopReportOutboxOptions {
  /**
   * Sends one stop report. Should use a keepalive request (`reportPlaybackStopped(…,
   * { keepalive: true })`, the default `PlayerApi.reportStopped`) so it survives the page closing.
   */
  readonly send: (state: StopReportState) => Promise<void>;
  /** Persists pending reports (e.g. per profile) so they are sent after an app restart. Default: memory only. */
  readonly storage?: KeyValueStorage | undefined;
  /** Storage key. Default `cleanfin.player.pendingStops`. */
  readonly key?: string | undefined;
  /** At most this many reports are kept (oldest dropped). Default 20. */
  readonly maxEntries?: number | undefined;
  /** Reports older than this are dropped (ms). Default 3 days. */
  readonly maxAgeMs?: number | undefined;
  /** A report is dropped after this many failed sends. Default 8. */
  readonly maxAttempts?: number | undefined;
  readonly now?: (() => number) | undefined;
  readonly log?: ((message: string, detail?: unknown) => void) | undefined;
}

/**
 * Outbox for `POST /Sessions/Playing/Stopped`: {@link add} records the report
 * (and persists it) synchronously, so even if the page closes before the
 * report queue reaches it, {@link flush} – called on `pagehide` – or the next
 * app start still sends it. Failed sends with a transient cause (network,
 * 5xx, 408, 429) stay pending and are retried by {@link flush} (connectivity
 * back, next successful report); other errors (400, 401, 404 …) drop the
 * report. Bounded by count, age and attempts.
 */
export interface StopReportOutbox {
  /** Records a stop report; returns its id. */
  add(state: StopReportState): string;
  /** Sends one recorded report now unless it is already sent or in flight. Never rejects. */
  send(id: string): Promise<void>;
  /** Sends every pending report that is not in flight. Never rejects. */
  flush(): Promise<void>;
  /** Pending reports (sent ones are gone), oldest first. */
  pending(): readonly PendingStop[];
}

const DEFAULT_KEY = 'cleanfin.player.pendingStops';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether sending again later can succeed. */
export function isRetryableReportError(error: unknown): boolean {
  if (error instanceof HttpError) {
    return error.status >= 500 || error.status === 408 || error.status === 429;
  }
  return error instanceof NetworkError || error instanceof TypeError;
}

function isPendingStop(value: unknown): value is PendingStop {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Partial<PendingStop>;
  return (
    typeof entry.id === 'string' &&
    typeof entry.createdAt === 'number' &&
    typeof entry.attempts === 'number' &&
    typeof entry.state === 'object' &&
    // Persisted data: may be anything despite the type.
    (entry.state as unknown) !== null &&
    typeof entry.state.itemId === 'string'
  );
}

export function createStopReportOutbox(options: StopReportOutboxOptions): StopReportOutbox {
  const now = options.now ?? (() => Date.now());
  const key = options.key ?? DEFAULT_KEY;
  const maxEntries = Math.max(1, options.maxEntries ?? 20);
  const maxAge = options.maxAgeMs ?? 3 * DAY_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 8);
  const log = options.log ?? (() => undefined);
  const inFlight = new Set<string>();
  let counter = 0;

  const load = (): PendingStop[] => {
    if (!options.storage) return [];
    try {
      const raw = options.storage.get(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { version?: unknown; entries?: unknown };
      if (parsed.version !== 1 || !Array.isArray(parsed.entries)) return [];
      return parsed.entries.filter(isPendingStop);
    } catch {
      return [];
    }
  };

  let entries: PendingStop[] = load();

  const persist = (): void => {
    if (!options.storage) return;
    try {
      if (entries.length === 0) options.storage.remove(key);
      else options.storage.set(key, JSON.stringify({ version: 1, entries }));
    } catch (error) {
      log('pending stop reports could not be saved', error);
    }
  };

  const prune = (): void => {
    const limit = now() - maxAge;
    const kept = entries.filter((e) => e.createdAt >= limit && e.attempts < maxAttempts);
    entries = kept.length > maxEntries ? kept.slice(kept.length - maxEntries) : kept;
  };

  const remove = (id: string): void => {
    entries = entries.filter((e) => e.id !== id);
    persist();
  };

  const send = async (id: string): Promise<void> => {
    const entry = entries.find((e) => e.id === id);
    if (!entry || inFlight.has(id)) return;
    inFlight.add(id);
    try {
      await options.send(entry.state);
      remove(id);
    } catch (error) {
      if (!isRetryableReportError(error)) {
        log('stop report rejected; dropped', error);
        remove(id);
        return;
      }
      entries = entries.map((e) => (e.id === id ? { ...e, attempts: e.attempts + 1 } : e));
      prune();
      persist();
      log('stop report failed; kept for later', error);
    } finally {
      inFlight.delete(id);
    }
  };

  return {
    add(state) {
      counter++;
      const id = `${String(now())}-${String(counter)}-${state.itemId}`;
      entries = [...entries, { id, state, createdAt: now(), attempts: 0 }];
      prune();
      persist();
      return id;
    },
    send,
    async flush() {
      prune();
      const ids = entries.filter((e) => !inFlight.has(e.id)).map((e) => e.id);
      await Promise.all(ids.map((id) => send(id)));
    },
    pending: () => entries,
  };
}
