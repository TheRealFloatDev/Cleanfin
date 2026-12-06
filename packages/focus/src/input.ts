import type { FocusManager } from './manager';
import type { Direction, InputAction } from './types';

/** Self-managed key repeat for held D-pad keys (the OS repeat is ignored). */
export interface KeyRepeatOptions {
  /** Delay before the first repeat, ms. Default 400. */
  initialDelay: number;
  /** First repeat interval, ms. Default 150. */
  interval: number;
  /** Each further interval is multiplied by this (< 1 accelerates). Default 0.85. */
  acceleration: number;
  /** Lower bound for the interval, ms. Default 50. */
  minInterval: number;
}

export const DEFAULT_KEY_REPEAT: Readonly<KeyRepeatOptions> = {
  initialDelay: 400,
  interval: 150,
  acceleration: 0.85,
  minInterval: 50,
};

export interface InputControllerOptions {
  /** Maps a key event to an action, or `null` to leave the event alone. */
  mapKey: (event: KeyboardEvent) => InputAction | null;
  /** Where `keydown`/`keyup` are listened for. Default `document`. */
  target?: EventTarget;
  /** Window whose `blur` cancels held keys. Default `window`. */
  window?: EventTarget;
  repeat?: Partial<KeyRepeatOptions>;
  /** Hold time of OK that triggers `onLongSelect`, ms. Default 500. */
  longPressMs?: number;
  /** Called when no node handled back. Return `true` to mark the key as handled. */
  onUnhandledBack?: () => unknown;
  /** Frame scheduler. Default `requestAnimationFrame`. */
  requestFrame?: (callback: () => void) => unknown;
}

export interface InputController {
  /** Stop listening and cancel timers. */
  dispose(): void;
}

function isDirection(action: InputAction): action is Direction {
  return action === 'up' || action === 'down' || action === 'left' || action === 'right';
}

/** At most this many discrete presses are queued while a frame is pending. */
const MAX_QUEUED_MOVES = 2;

/**
 * Keyboard/remote input: D-pad with own key repeat, OK with long press, back,
 * and media keys. Focus moves are coupled to animation frames: at most one
 * move per frame, so a slow TV never builds up a backlog of moves.
 */
export function createInputController(
  manager: FocusManager,
  options: InputControllerOptions,
): InputController {
  const target = options.target ?? document;
  const win = options.window ?? (typeof window === 'undefined' ? null : window);
  const repeat: KeyRepeatOptions = { ...DEFAULT_KEY_REPEAT, ...options.repeat };
  const longPressMs = options.longPressMs ?? 500;
  const requestFrame =
    options.requestFrame ??
    ((callback: () => void) => {
      requestAnimationFrame(callback);
    });

  // ---- frame-coupled moves ----
  let frameBusy = false;
  const queue: Direction[] = [];

  const onFrame = (): void => {
    frameBusy = false;
    const next = queue.shift();
    if (next) runMove(next);
  };

  function runMove(dir: Direction): void {
    frameBusy = true;
    requestFrame(onFrame);
    manager.move(dir);
  }

  function requestMove(dir: Direction): void {
    if (!frameBusy) runMove(dir);
    else if (queue.length < MAX_QUEUED_MOVES) queue.push(dir);
  }

  // ---- key repeat ----
  let held: Direction | null = null;
  let repeatTimer: ReturnType<typeof setTimeout> | undefined;
  let currentInterval = repeat.interval;

  const onRepeatFrame = (): void => {
    if (!held) return;
    // Skip (do not queue) if a move is still waiting for its frame.
    if (!frameBusy) runMove(held);
    repeatTimer = setTimeout(onRepeatTimer, currentInterval);
    currentInterval = Math.max(repeat.minInterval, currentInterval * repeat.acceleration);
  };

  function onRepeatTimer(): void {
    repeatTimer = undefined;
    if (held) requestFrame(onRepeatFrame);
  }

  function startRepeat(dir: Direction): void {
    stopRepeat();
    held = dir;
    currentInterval = repeat.interval;
    repeatTimer = setTimeout(onRepeatTimer, repeat.initialDelay);
  }

  function stopRepeat(): void {
    held = null;
    if (repeatTimer !== undefined) clearTimeout(repeatTimer);
    repeatTimer = undefined;
  }

  // ---- select / long select ----
  let selectDown = false;
  let longFired = false;
  let longTimer: ReturnType<typeof setTimeout> | undefined;

  const onLongPress = (): void => {
    longTimer = undefined;
    if (selectDown && manager.longSelect()) longFired = true;
  };

  function cancelSelect(): void {
    selectDown = false;
    if (longTimer !== undefined) clearTimeout(longTimer);
    longTimer = undefined;
  }

  // ---- back / media: ignore OS repeats ----
  const down = new Set<InputAction>();

  const onKeyDown = (event: Event): void => {
    const e = event as KeyboardEvent;
    if (e.defaultPrevented) return;
    const action = options.mapKey(e);
    if (!action) return;
    manager.setInputMode('keys');

    if (isDirection(action)) {
      e.preventDefault();
      if (held === action) return; // OS auto-repeat: we repeat ourselves
      requestMove(action);
      startRepeat(action);
      return;
    }

    if (action === 'select') {
      e.preventDefault();
      if (selectDown) return;
      selectDown = true;
      longFired = false;
      longTimer = setTimeout(onLongPress, longPressMs);
      return;
    }

    const repeated = e.repeat || down.has(action);
    down.add(action);
    if (action === 'back') {
      if (repeated) {
        e.preventDefault();
        return;
      }
      if (manager.back() || options.onUnhandledBack?.() === true) e.preventDefault();
      return;
    }

    if (repeated) {
      e.preventDefault();
      return;
    }
    if (manager.media(action)) e.preventDefault();
  };

  const onKeyUp = (event: Event): void => {
    const e = event as KeyboardEvent;
    const action = options.mapKey(e);
    if (!action) return;
    if (isDirection(action)) {
      e.preventDefault();
      if (held === action) stopRepeat();
      return;
    }
    if (action === 'select') {
      e.preventDefault();
      if (!selectDown) return;
      const fire = !longFired;
      cancelSelect();
      if (fire) manager.select();
      return;
    }
    down.delete(action);
  };

  const onBlur = (): void => {
    stopRepeat();
    cancelSelect();
    down.clear();
  };

  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  win?.addEventListener('blur', onBlur);

  return {
    dispose() {
      onBlur();
      queue.length = 0;
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      win?.removeEventListener('blur', onBlur);
    },
  };
}
