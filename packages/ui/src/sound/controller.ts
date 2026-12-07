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
  /**
   * Minimum time between two ticks (`move` / `blocked`), ms. Default 45:
   * below the fastest key repeat of the focus input (50 ms, ~67 ms once
   * aligned to frames, single steps at ~61 ms while accelerating), so a held
   * key ticks on every repeat and the rhythm stays even.
   */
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
  engine: Pick<UiSoundEngine, 'play' | 'resume'>,
  options: UiSoundControllerOptions = {},
): UiSoundController {
  const isMuted = options.isMuted ?? (() => false);
  const now = options.now ?? Date.now;
  const minInterval = options.minInterval ?? 45;
  const repeatGain = options.repeatGain ?? 0.6;

  /** Muted state when the current key went down; `null` before any key. */
  let mutedAtPress: boolean | null = null;
  let lastTick = -Infinity;
  let lastType: NavigateEvent['type'] | null = null;

  /**
   * Silence in the player wins: also the blip of the OK that opens it is
   * dropped (the engine stops it if it was already scheduled).
   */
  function muted(): boolean {
    return mutedAtPress === true || isMuted();
  }

  function handle(event: NavigateEvent): void {
    const previous = lastType;
    lastType = event.type;
    if (event.inputMode !== 'keys' || muted()) return;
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
