/**
 * Runtime media probing (`HTMLMediaElement.canPlayType`,
 * `MediaSource.isTypeSupported`) behind a small injectable interface.
 */
export interface MediaProbe {
  /** `true` if `<video>.canPlayType(mime)` returns `maybe` or `probably`. */
  canPlayType(mime: string): boolean;
  /** `true` if `MediaSource.isTypeSupported(mime)`; `false` without MSE. */
  isTypeSupported(mime: string): boolean;
}

/** `true` if any of the MIME types passes either probe. */
export function probeAny(probe: MediaProbe, mimes: readonly string[]): boolean {
  return mimes.some((mime) => probe.canPlayType(mime) || probe.isTypeSupported(mime));
}

interface ProbeWindow {
  readonly document?: Pick<Document, 'createElement'>;
  readonly MediaSource?: { isTypeSupported?: (mime: string) => boolean };
}

/** A probe that says no to everything (no DOM available). */
export const NULL_PROBE: MediaProbe = {
  canPlayType: () => false,
  isTypeSupported: () => false,
};

/** Builds a probe from a window; falls back to {@link NULL_PROBE} pieces. */
export function createMediaProbe(win: unknown): MediaProbe {
  const w = (win ?? {}) as ProbeWindow;
  let video: HTMLVideoElement | null = null;
  try {
    video = w.document ? w.document.createElement('video') : null;
  } catch {
    video = null;
  }
  const mse = w.MediaSource;
  return {
    canPlayType(mime) {
      if (!video || typeof video.canPlayType !== 'function') return false;
      try {
        return video.canPlayType(mime) !== '';
      } catch {
        return false;
      }
    },
    isTypeSupported(mime) {
      if (!mse || typeof mse.isTypeSupported !== 'function') return false;
      try {
        return mse.isTypeSupported(mime);
      } catch {
        return false;
      }
    },
  };
}
