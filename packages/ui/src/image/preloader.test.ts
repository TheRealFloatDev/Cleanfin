import { describe, expect, it } from 'vitest';
import { deferred, flushPromises, type Deferred } from '../test-utils';
import { ImageLoadError, ImagePreloader, isAbortError, type LoadableImage } from './preloader';

interface FakeImage extends LoadableImage {
  decoding?: string;
  decodeCall?: Deferred<void>;
  cleared: boolean;
}

function setup(maxConcurrent = 2, cacheSize = 3) {
  const images: FakeImage[] = [];
  const preloader = new ImagePreloader({
    maxConcurrent,
    cacheSize,
    createImage: () => {
      const img: FakeImage = {
        src: '',
        onload: null,
        onerror: null,
        cleared: false,
        decode() {
          this.decodeCall = deferred();
          return this.decodeCall.promise;
        },
        removeAttribute(name: string) {
          if (name === 'src') {
            this.cleared = true;
            this.src = '';
          }
        },
      };
      images.push(img);
      return img;
    },
  });
  const started = (): string[] => images.map((i) => i.src).filter(Boolean);
  const finish = (src: string, ok = true): void => {
    const img = images.find((i) => i.src === src);
    if (!img) throw new Error(`${src} not started`);
    if (ok) img.decodeCall?.resolve();
    else img.decodeCall?.reject(new Error('decode failed'));
  };
  return { preloader, images, started, finish };
}

describe('ImagePreloader', () => {
  it('limits parallel loads and drains the queue', async () => {
    const { preloader, started, finish } = setup(2);
    const results = ['a', 'b', 'c', 'd'].map((src) => preloader.load(src));
    expect(started()).toEqual(['a', 'b']);
    expect(preloader.active).toBe(2);
    expect(preloader.pending).toBe(2);

    finish('a');
    await flushPromises();
    expect(started()).toEqual(['a', 'b', 'c']);
    finish('b');
    finish('c');
    await flushPromises();
    finish('d');
    await Promise.all(results);
    expect(preloader.active).toBe(0);
    expect(preloader.pending).toBe(0);
  });

  it('serves high priority before low priority', async () => {
    const { preloader, started, finish } = setup(1);
    void preloader.load('first');
    preloader.preload('low');
    void preloader.load('high', { priority: 'high' });
    finish('first');
    await flushPromises();
    expect(started()).toEqual(['first', 'high']);
  });

  it('de-duplicates identical URLs', async () => {
    const { preloader, images, finish } = setup(2);
    const a = preloader.load('same');
    const b = preloader.load('same');
    expect(images).toHaveLength(1);
    finish('same');
    await Promise.all([a, b]);
  });

  it('cancels a running load when its last consumer aborts and frees the slot', async () => {
    const { preloader, images, started } = setup(1);
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = preloader.load('x', { signal: c1.signal });
    const p2 = preloader.load('x', { signal: c2.signal });
    void preloader.load('next');

    c1.abort();
    await expect(p1).rejects.toSatisfy(isAbortError);
    expect(images[0]?.cleared).toBe(false); // still wanted by the second consumer

    c2.abort();
    await expect(p2).rejects.toSatisfy(isAbortError);
    expect(images[0]?.cleared).toBe(true);
    await flushPromises();
    expect(started()).toEqual(['next']);
  });

  it('drops aborted requests from the queue without loading them', async () => {
    const { preloader, started, finish } = setup(1);
    void preloader.load('busy');
    const controller = new AbortController();
    const queued = preloader.load('queued', { signal: controller.signal });
    controller.abort();
    await expect(queued).rejects.toSatisfy(isAbortError);
    finish('busy');
    await flushPromises();
    expect(started()).toEqual(['busy']);
    expect(preloader.pending).toBe(0);
  });

  it('remembers decoded URLs in an LRU', async () => {
    const { preloader, images, finish } = setup(4, 3);
    for (const src of ['a', 'b', 'c']) {
      const p = preloader.load(src);
      finish(src);
      await p;
    }
    expect(preloader.decodedUrls()).toEqual(['a', 'b', 'c']);

    // A cache hit resolves without a new request and refreshes recency.
    await preloader.load('a');
    expect(images).toHaveLength(3);
    expect(preloader.decodedUrls()).toEqual(['b', 'c', 'a']);

    const d = preloader.load('d');
    finish('d');
    await d;
    expect(preloader.isDecoded('b')).toBe(false); // evicted
    expect(preloader.decodedUrls()).toEqual(['c', 'a', 'd']);
  });

  it('rejects with ImageLoadError and does not cache failures', async () => {
    const { preloader, finish } = setup();
    const p = preloader.load('broken');
    finish('broken', false);
    await expect(p).rejects.toBeInstanceOf(ImageLoadError);
    expect(preloader.isDecoded('broken')).toBe(false);
    expect(preloader.active).toBe(0);
  });

  it('falls back to onload without decode()', async () => {
    const images: LoadableImage[] = [];
    const preloader = new ImagePreloader({
      createImage: () => {
        const img: LoadableImage = {
          src: '',
          onload: null,
          onerror: null,
          removeAttribute: () => undefined,
        };
        images.push(img);
        return img;
      },
    });
    const p = preloader.load('legacy');
    images[0]?.onload?.call(window, new Event('load'));
    await p;
    expect(preloader.isDecoded('legacy')).toBe(true);
  });
});

describe('ImagePreloader: speculative loads', () => {
  it('never lets low-priority preloads take all slots', async () => {
    const { preloader, started } = setup(4);
    for (const src of ['p1', 'p2', 'p3', 'p4', 'p5']) preloader.preload(src);
    await flushPromises();
    // 4 slots, 2 reserved for visible artwork.
    expect(started()).toEqual(['p1', 'p2']);
    void preloader.load('visible-1');
    void preloader.load('visible-2');
    await flushPromises();
    expect(started()).toEqual(['p1', 'p2', 'visible-1', 'visible-2']);
    expect(preloader.active).toBe(4);
  });

  it('aborts a speculative batch, freeing queue and slots', async () => {
    const { preloader, images, started } = setup(4);
    const batch = new AbortController();
    for (const src of ['p1', 'p2', 'p3']) preloader.preload(src, { signal: batch.signal });
    await flushPromises();
    expect(started()).toEqual(['p1', 'p2']);
    batch.abort();
    expect(preloader.active).toBe(0);
    expect(preloader.pending).toBe(0);
    expect(images.every((i) => i.cleared)).toBe(true);
  });

  it('caps the low queue, dropping the oldest requests', async () => {
    const { preloader } = new (class {
      preloader = new ImagePreloader({
        maxConcurrent: 1,
        maxLowQueued: 3,
        createImage: () => ({
          src: '',
          onload: null,
          onerror: null,
          decode: () => new Promise<void>(() => undefined),
          removeAttribute: () => undefined,
        }),
      });
    })();
    const dropped: string[] = [];
    for (const src of ['a', 'b', 'c', 'd', 'e', 'f']) {
      preloader.load(src, { priority: 'low' }).catch((error: unknown) => {
        if (isAbortError(error)) dropped.push(src);
      });
    }
    await flushPromises();
    // 'a' is loading; of b–f only the newest three wait.
    expect(preloader.pending).toBe(3);
    expect(dropped).toEqual(['b', 'c']);
  });

  it('promotes a running preload that becomes visible artwork', async () => {
    const { preloader, started, finish } = setup(3); // 1 low slot
    preloader.preload('p1');
    preloader.preload('p2');
    await flushPromises();
    expect(started()).toEqual(['p1']);
    // p1 is now needed on screen: it no longer counts against the low cap.
    void preloader.load('p1');
    await flushPromises();
    expect(started()).toEqual(['p1', 'p2']);
    finish('p1');
    await flushPromises();
    expect(preloader.isDecoded('p1')).toBe(true);
  });
});
