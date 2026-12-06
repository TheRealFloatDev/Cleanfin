import { Lru } from '../util/lru';

/** Minimal image surface the preloader needs (an HTMLImageElement in the browser). */
export interface LoadableImage {
  src: string;
  decoding?: string;
  decode?: () => Promise<void>;
  onload: ((this: GlobalEventHandlers, ev: Event) => unknown) | null;
  onerror: OnErrorEventHandler;
  removeAttribute(name: string): void;
}

export interface ImagePreloaderOptions {
  /** Parallel network loads (default 4: the α7 decodes slowly, the server is often remote). */
  maxConcurrent?: number;
  /** Number of recently decoded URLs remembered (default 150). */
  cacheSize?: number;
  createImage?: () => LoadableImage;
}

export interface LoadOptions {
  signal?: AbortSignal;
  /** `high` jumps the queue (visible artwork); `low` for speculative preloads. */
  priority?: 'high' | 'low';
}

export class AbortError extends Error {
  override name = 'AbortError';
  constructor() {
    super('Image load aborted');
  }
}

export class ImageLoadError extends Error {
  override name = 'ImageLoadError';
  constructor(readonly src: string) {
    super(`Failed to load image ${src}`);
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

interface Consumer {
  resolve: () => void;
  reject: (error: Error) => void;
}

interface Entry {
  src: string;
  state: 'queued' | 'loading';
  priority: 'high' | 'low';
  consumers: Set<Consumer>;
  image?: LoadableImage;
}

/**
 * Loads and decodes images with a cap on parallel requests, a two-level
 * priority queue, de-duplication of identical URLs and an LRU of URLs that
 * are known to be decoded (so views can skip the fade-in for them).
 *
 * Aborting the last consumer of a URL removes it from the queue or cancels
 * the running request (by clearing `src`), freeing the slot at once.
 */
export class ImagePreloader {
  private readonly maxConcurrent: number;
  private readonly createImage: () => LoadableImage;
  private readonly decoded: Lru<string, true>;
  private readonly entries = new Map<string, Entry>();
  private readonly queue: { high: Entry[]; low: Entry[] } = { high: [], low: [] };
  private running = 0;

  constructor(options: ImagePreloaderOptions = {}) {
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 4);
    this.decoded = new Lru(options.cacheSize ?? 150);
    this.createImage = options.createImage ?? (() => new Image());
  }

  /** Number of requests currently loading. */
  get active(): number {
    return this.running;
  }

  /** Number of requests waiting for a slot. */
  get pending(): number {
    return this.queue.high.length + this.queue.low.length;
  }

  /** True if `src` was decoded recently (likely still in the browser's image cache). */
  isDecoded(src: string): boolean {
    return this.decoded.has(src);
  }

  /** Recently decoded URLs, least recent first. */
  decodedUrls(): string[] {
    return this.decoded.keys();
  }

  /** Resolves once `src` is loaded and decoded; rejects with ImageLoadError or AbortError. */
  load(src: string, options: LoadOptions = {}): Promise<void> {
    const { signal } = options;
    const priority = options.priority ?? 'high';
    if (signal?.aborted) return Promise.reject(new AbortError());
    if (this.decoded.get(src)) return Promise.resolve();

    let entry = this.entries.get(src);
    if (!entry) {
      entry = { src, state: 'queued', priority, consumers: new Set() };
      this.entries.set(src, entry);
      this.queue[priority].push(entry);
    } else if (entry.state === 'queued' && priority === 'high' && entry.priority === 'low') {
      removeFrom(this.queue.low, entry);
      entry.priority = 'high';
      this.queue.high.push(entry);
    }
    const target = entry;

    const promise = new Promise<void>((resolve, reject) => {
      const consumer: Consumer = {
        resolve: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      };
      const onAbort = (): void => {
        if (!target.consumers.delete(consumer)) return;
        reject(new AbortError());
        if (target.consumers.size === 0) this.cancel(target);
      };
      target.consumers.add(consumer);
      signal?.addEventListener('abort', onAbort);
    });
    this.pump();
    return promise;
  }

  /** Fire-and-forget low-priority preload (e.g. the next tiles of a row). */
  preload(src: string): void {
    this.load(src, { priority: 'low' }).catch(() => undefined);
  }

  private pump(): void {
    while (this.running < this.maxConcurrent) {
      const next = this.queue.high.shift() ?? this.queue.low.shift();
      if (!next) return;
      this.start(next);
    }
  }

  private start(entry: Entry): void {
    entry.state = 'loading';
    this.running++;
    const image = this.createImage();
    entry.image = image;
    let settled = false;
    const done = (ok: boolean): void => {
      if (settled || this.entries.get(entry.src) !== entry || entry.image !== image) return;
      settled = true;
      image.onload = null;
      image.onerror = null;
      this.entries.delete(entry.src);
      this.running--;
      if (ok) this.decoded.set(entry.src, true);
      const consumers = Array.from(entry.consumers);
      entry.consumers.clear();
      for (const consumer of consumers) {
        if (ok) consumer.resolve();
        else consumer.reject(new ImageLoadError(entry.src));
      }
      this.pump();
    };
    image.decoding = 'async';
    if (typeof image.decode === 'function') {
      image.src = entry.src;
      image.decode().then(
        () => {
          done(true);
        },
        () => {
          done(false);
        },
      );
    } else {
      image.onload = () => {
        done(true);
      };
      image.onerror = () => {
        done(false);
      };
      image.src = entry.src;
    }
  }

  private cancel(entry: Entry): void {
    if (this.entries.get(entry.src) !== entry) return;
    this.entries.delete(entry.src);
    if (entry.state === 'queued') {
      removeFrom(this.queue[entry.priority], entry);
      return;
    }
    const image = entry.image;
    entry.image = undefined;
    if (image) {
      image.onload = null;
      image.onerror = null;
      // Clearing src makes Chromium drop the pending request.
      image.removeAttribute('src');
    }
    this.running--;
    this.pump();
  }
}

function removeFrom(list: Entry[], entry: Entry): void {
  const index = list.indexOf(entry);
  if (index >= 0) list.splice(index, 1);
}

/** Shared app-wide preloader. */
export const imagePreloader = new ImagePreloader();
