/** A child element (`<source>`) appended to the fake video; `target` receives its events. */
export interface FakeChild {
  tag: string;
  attrs: Record<string, string>;
  removed: boolean;
  target: EventTarget;
}

/**
 * A scriptable stand-in for `HTMLVideoElement` (tests only): the test sets
 * the media state and fires the element events itself.
 */
export class FakeVideo extends EventTarget {
  src = '';
  currentSrc = '';
  autoplay = true;
  preload = '';
  playbackRate = 1;
  readyState = 0;
  paused = true;
  ended = false;
  seeking = false;
  duration = NaN;
  videoWidth = 0;
  videoHeight = 0;
  error: { code: number; message: string } | null = null;
  buffered: { length: number; start(i: number): number; end(i: number): number } = {
    length: 0,
    start: () => 0,
    end: () => 0,
  };
  audioTracks:
    | (({ enabled: boolean; id?: string; language?: string; label?: string } | undefined)[] & {
        addEventListener?(type: 'change', listener: () => void): void;
        removeEventListener?(type: 'change', listener: () => void): void;
      })
    | undefined;
  /** MIME types `canPlayType` answers with `maybe`. */
  playable = new Set<string>(['video/mp4']);
  /** What `play()` does; default: resolves. */
  playResult: () => Promise<void> | undefined = () => Promise.resolve();
  readonly children: FakeChild[] = [];
  readonly calls: string[] = [];
  readonly listenerCount = new Map<string, number>();
  private time = 0;

  get currentTime(): number {
    return this.time;
  }

  set currentTime(value: number) {
    this.calls.push(`seek:${String(value)}`);
    this.time = value;
    this.seeking = true;
  }

  /** Sets the time as playback would (no seek). */
  advance(to: number): void {
    this.time = to;
  }

  readonly ownerDocument = {
    createElement: (tag: string) => {
      const attrs: Record<string, string> = {};
      const target = new EventTarget();
      const entry: FakeChild = { tag, attrs, removed: false, target };
      return Object.assign(target, {
        setAttribute: (name: string, value: string) => {
          attrs[name] = value;
        },
        remove: () => {
          entry.removed = true;
        },
        entry,
      });
    },
  };

  appendChild(child: { entry: FakeChild }): void {
    this.children.push(child.entry);
  }

  querySelectorAll(selector: string): { remove(): void }[] {
    return this.children
      .filter((c) => c.tag === selector && !c.removed)
      .map((c) => ({
        remove: () => {
          c.removed = true;
        },
      }));
  }

  canPlayType(type: string): string {
    return this.playable.has(type) ? 'maybe' : '';
  }

  play(): Promise<void> | undefined {
    this.calls.push('play');
    return this.playResult();
  }

  pause(): void {
    this.calls.push('pause');
    this.paused = true;
  }

  load(): void {
    this.calls.push('load');
  }

  removeAttribute(name: string): void {
    this.calls.push(`removeAttribute:${name}`);
    if (name === 'src') this.src = '';
  }

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void {
    this.listenerCount.set(type, (this.listenerCount.get(type) ?? 0) + 1);
    super.addEventListener(type, listener, options);
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ): void {
    this.listenerCount.set(type, (this.listenerCount.get(type) ?? 0) - 1);
    super.removeEventListener(type, listener, options);
  }

  fire(type: string): void {
    if (type === 'seeked') this.seeking = false;
    if (type === 'playing') this.paused = false;
    this.dispatchEvent(new Event(type));
  }

  asElement(): HTMLVideoElement {
    return this as unknown as HTMLVideoElement;
  }
}
