import type { NavigateEvent } from '@cleanfin/focus';
import type { UiSoundEngine } from './engine';

export interface UiSoundControllerOptions {
  /**
   * While this returns `true` everything is silent (e.g. the player screen is
   * active). A key pressed while it was `true` stays silent even if the
   * screen changes during the press (Back out of the player).
   */
  isMuted?: () => boolean;
  /** Clock (ms). Default `Date.now`. */
  now?: () => number;
  /** Minimum time between two ticks (`move` / `blocked`), ms. Default 70. */
  minInterval?: number;
  /** Gain of ticks while a key is held (key repeat). Default 0.6. */
  repeatGain?: number;
}

export interface UiSoundController {
  /** Feed `FocusManagerOptions.onNavigate` into this. */
  handle(event: NavigateEvent): void;
  /** A key went down: wakes the audio context and remembers whether we are muted. */
  keyDown(): void;
  /** Listens for `keydown` (capture phase) on `target`; returns `detach()`. */
  attach(target: EventTarget): () => void;
}

/**
 * The rules between focus events and sounds:
 * - only D-pad / keyboard input (`inputMode === 'keys'`) – pointer clicks and
 *   hover never make a sound;
 * - nothing while muted (player screen);
 * - held keys: ticks at most every `minInterval` ms and quieter; running into
 *   an edge while holding a key thuds once, not on every repeat.
 */
export function createUiSoundController(
  engine: UiSoundEngine,
  options: UiSoundControllerOptions = {},
): UiSoundController {
  const isMuted = options.isMuted ?? (() => false);
  const now = options.now ?? Date.now;
  const minInterval = options.minInterval ?? 70;
  const repeatGain = options.repeatGain ?? 0.6;

  /** Muted state when the current key went down; `null` before any key. */
  let mutedAtPress: boolean | null = null;
  let lastTick = -Infinity;
  let lastType: NavigateEvent['type'] | null = null;

  function muted(event: NavigateEvent): boolean {
    if (mutedAtPress === true) return true;
    // OK on "Play" opens the player within the press: its blip still belongs
    // to the page it was pressed on.
    return event.type !== 'select' || mutedAtPress === null ? isMuted() : false;
  }

  function handle(event: NavigateEvent): void {
    const previous = lastType;
    lastType = event.type;
    if (event.inputMode !== 'keys' || muted(event)) return;
    if (event.type === 'move' || event.type === 'blocked') {
      if (event.type === 'blocked' && event.repeat && previous === 'blocked') return;
      const time = now();
      if (time - lastTick < minInterval) return;
      lastTick = time;
      engine.play(event.type, event.repeat ? repeatGain : 1);
      return;
    }
    engine.play(event.type);
  }

  function keyDown(): void {
    mutedAtPress = isMuted();
    if (!mutedAtPress) engine.resume();
  }

  return {
    handle,
    keyDown,
    attach(target) {
      const listener = (): void => {
        keyDown();
      };
      target.addEventListener('keydown', listener, true);
      return () => {
        target.removeEventListener('keydown', listener, true);
      };
    },
  };
}
