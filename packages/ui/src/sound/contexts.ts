/**
 * Every `AudioContext` the sound code creates goes through one registry, so
 * that switching the sound backend (or opening the sound lab) can CLOSE them
 * – a suspended context that merely exists may already hold or mute the
 * page's audio output on a TV – and so that the diagnostics can say whether
 * one exists at all.
 */
import type { AudioContextLike } from './webaudio';

/** Whether an `AudioContext` exists: none, or the state of the newest one. */
export type AudioContextPresence = 'none' | 'running' | 'suspended' | 'closed' | (string & {});

export interface AudioContextRegistry {
  /** Wraps a factory: every context it creates is registered. */
  factory(base: () => AudioContextLike | null): () => AudioContextLike | null;
  /** Closes every registered context that is not closed yet (`close()`, guarded). */
  closeAll(): void;
  /** `none` if no context was ever created, else the state of the newest one. */
  presence(): AudioContextPresence;
  /** Contexts created and not closed by us. */
  readonly open: number;
}

interface Entry {
  readonly context: AudioContextLike;
  closed: boolean;
}

export function createAudioContextRegistry(): AudioContextRegistry {
  const entries: Entry[] = [];

  return {
    factory(base) {
      return () => {
        const context = base();
        if (context) {
          entries.push({ context, closed: false });
          // Only the newest few matter for `presence()`; closed ones can go.
          while (entries.length > 8 && entries[0]?.closed) entries.shift();
        }
        return context;
      };
    },
    closeAll() {
      for (const entry of entries) {
        if (entry.closed) continue;
        entry.closed = true;
        try {
          const close = (entry.context as { close?: () => unknown }).close;
          const result = typeof close === 'function' ? close.call(entry.context) : undefined;
          if (result && typeof (result as Promise<unknown>).then === 'function') {
            (result as Promise<unknown>).then(
              () => undefined,
              () => undefined,
            );
          }
        } catch {
          // gone already
        }
      }
    },
    presence() {
      const newest = entries[entries.length - 1];
      if (!newest) return 'none';
      if (newest.closed) return 'closed';
      try {
        return newest.context.state;
      } catch {
        return 'closed';
      }
    },
    get open() {
      return entries.filter((entry) => !entry.closed).length;
    },
  };
}

/** The registry the app's engine and the sound lab share. */
export const sharedAudioContexts: AudioContextRegistry = createAudioContextRegistry();
