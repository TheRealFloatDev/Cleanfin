import type { MotionToken } from '../tokens/tokens';
import { imagePreloader } from '../image/preloader';
import { animate, type MotionHandle } from './animate';

export interface CrossfadeOptions {
  /** Loads and decodes `src`; must reject (or never resolve) on abort. Default: shared preloader. */
  load?: (src: string, signal: AbortSignal) => Promise<void>;
  /** Fade duration token (default `hero`). */
  token?: MotionToken;
  /** CSS class for both layers (default `cf-crossfade__layer`). */
  layerClass?: string;
  /** Called after a new image is fully visible. */
  onShown?: (src: string | null) => void;
}

/**
 * Two stacked image layers for calm backdrop changes (hero).
 *
 * - A new image is shown only after it is loaded *and decoded* — no half-drawn frames.
 * - Each `show()` supersedes the previous one: its load is aborted and its result discarded.
 * - The new layer fades in on top of the fully opaque old one (no dark dip);
 *   the old layer is then hidden. A fade in progress is allowed to finish
 *   before the next image starts, so rapid changes never jump.
 */
export class Crossfade {
  private readonly layers: [HTMLImageElement, HTMLImageElement];
  private top: 0 | 1 = 0;
  private seq = 0;
  private controller: AbortController | null = null;
  private fade: MotionHandle | null = null;
  private currentSrc: string | null = null;
  private disposed = false;
  private readonly load: (src: string, signal: AbortSignal) => Promise<void>;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: CrossfadeOptions = {},
  ) {
    this.load =
      options.load ?? ((src, signal) => imagePreloader.load(src, { signal, priority: 'high' }));
    const make = (): HTMLImageElement => {
      const img = document.createElement('img');
      img.className = options.layerClass ?? 'cf-crossfade__layer';
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      img.style.opacity = '0';
      container.appendChild(img);
      return img;
    };
    this.layers = [make(), make()];
  }

  /** The source currently shown (or fading in), `null` for none. */
  get current(): string | null {
    return this.currentSrc;
  }

  /**
   * Requests `src` (or `null` to fade to black). Resolves `true` once shown,
   * `false` if superseded, failed or disposed.
   */
  async show(src: string | null): Promise<boolean> {
    if (this.disposed) return false;
    const seq = ++this.seq;
    this.controller?.abort();
    this.controller = null;

    if (src === this.currentSrc) return true;

    if (src !== null) {
      const controller = new AbortController();
      this.controller = controller;
      try {
        await this.load(src, controller.signal);
      } catch {
        return false; // failed or aborted: keep what is on screen
      }
      if (this.isStale(seq)) return false;
      this.controller = null;
    }

    // Let a running fade finish, then re-check that we are still the latest request.
    while (this.fade) {
      await this.fade;
      if (this.isStale(seq)) return false;
    }

    const nextIndex = this.top === 0 ? 1 : 0;
    const previous = this.layers[this.top];
    const next = this.layers[nextIndex];
    this.currentSrc = src;

    let fade: MotionHandle;
    if (src === null) {
      fade = animate(previous, [{ opacity: 1 }, { opacity: 0 }], this.options.token ?? 'hero');
    } else {
      next.src = src;
      next.style.opacity = '0';
      // Put `next` above `previous`.
      this.container.appendChild(next);
      this.top = nextIndex;
      fade = animate(next, [{ opacity: 0 }, { opacity: 1 }], this.options.token ?? 'hero');
    }
    this.fade = fade;
    const result = await fade;
    if (this.fade === fade) this.fade = null;
    if (result === 'finished' && src !== null) {
      previous.style.opacity = '0';
      previous.removeAttribute('src');
    }
    if (result === 'finished' && this.isAlive()) this.options.onShown?.(src);
    return result === 'finished' && seq === this.seq;
  }

  private isAlive(): boolean {
    return !this.disposed;
  }

  /** True once a newer request was made or the crossfade was disposed. */
  private isStale(seq: number): boolean {
    return seq !== this.seq || this.disposed;
  }

  /** Aborts loading and fading and removes the layers. */
  dispose(): void {
    this.disposed = true;
    this.seq++;
    this.controller?.abort();
    this.fade?.cancel(false);
    for (const layer of this.layers) layer.remove();
  }
}
