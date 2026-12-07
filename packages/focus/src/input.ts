import type { FocusManager, TextEdit } from './manager';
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

/**
 * Protection against lost `keyup` events (system overlays, IME, remotes that
 * drop events). A held key is never trusted forever.
 */
export interface KeyWatchdogOptions {
  /**
   * Once OS auto-repeat keydowns have been seen for a held direction, the key
   * counts as released when no further OS repeat arrives for `factor` × the
   * measured OS repeat interval (at least `minTimeout`). Default 4.
   */
  factor: number;
  /** Lower bound of that timeout, ms. Default 250. */
  minTimeout: number;
  /**
   * Hard limit for repeating a held direction while no OS repeat has been
   * seen (remotes without OS auto-repeat), ms. Default 10000.
   */
  maxHold: number;
  /**
   * On platforms that do not set `KeyboardEvent.repeat`, a second keydown of
   * OK/back/a media key without a keyup in between counts as a new press
   * (the keyup was lost) when the previous keydown is older than this, ms.
   * OS repeats arrive much faster and keep refreshing it. Default 1000.
   */
  staleAfter: number;
}

export const DEFAULT_KEY_WATCHDOG: Readonly<KeyWatchdogOptions> = {
  factor: 4,
  minTimeout: 250,
  maxHold: 10000,
  staleAfter: 1000,
};

export interface InputControllerOptions {
  /** Maps a key event to an action, or `null` to leave the event alone. */
  mapKey: (event: KeyboardEvent) => InputAction | null;
  /** Where `keydown`/`keyup` are listened for. Default `document`. */
  target?: EventTarget;
  /** Window whose `blur` cancels held keys. Default `window`. */
  window?: EventTarget;
  /** Document whose `visibilitychange` (hidden) cancels held keys. Default `document`. */
  document?: Document;
  repeat?: Partial<KeyRepeatOptions>;
  watchdog?: Partial<KeyWatchdogOptions>;
  /** Hold time of OK that triggers `onLongSelect`, ms. Default 500. */
  longPressMs?: number;
  /**
   * Called when no node handled back. Return `true` to mark the key as
   * handled, `'swallow'` (`BACK_SWALLOWED`) to consume it without effect.
   */
  onUnhandledBack?: () => unknown;
  /** Frame scheduler. Default `requestAnimationFrame`. */
  requestFrame?: (callback: () => void) => unknown;
}

export interface InputController {
  /** Stop listening and cancel timers. */
  dispose(): void;
}

/** Native controls that edit text themselves (their keys are never taken). */
function isNativeEditable(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as Partial<HTMLElement>;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/**
 * The text edit a physical key press means in text-input mode, or `null`:
 * printable characters (one code point, incl. Space), Backspace and Delete
 * (delete the last character). Never: modifier shortcuts, IME composition,
 * Enter, Escape, arrows, TV remote keys (their `key` is a name or
 * `Unidentified`), or keys aimed at a native text field.
 */
export function textEditFromKey(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'isComposing'> & {
    readonly keyCode?: number;
    readonly target?: EventTarget | null;
  },
): TextEdit | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) {
    return null;
  }
  if (isNativeEditable(e.target ?? null)) return null;
  const key = typeof e.key === 'string' ? e.key : '';
  if (key === 'Backspace' || key === 'Delete') return { type: 'delete' };
  if (key === 'Spacebar') return { type: 'insert', text: ' ' };
  if (key !== '' && Array.from(key).length === 1) return { type: 'insert', text: key };
  return null;
}

function isDirection(action: InputAction): action is Direction {
  return action === 'up' || action === 'down' || action === 'left' || action === 'right';
}

/** At most this many discrete presses are queued while a frame is pending. */
const MAX_QUEUED_MOVES = 2;

interface KeyState {
  /** Time of the last keydown (initial or OS repeat). */
  last: number;
  /** The initial press was handled, so its repeats and keyup are prevented too. */
  handled: boolean;
}

/**
 * Keyboard/remote input: D-pad with own key repeat, OK with long press, back,
 * and media keys. Focus moves are coupled to animation frames: at most one
 * move per frame, so a slow TV never builds up a backlog of moves.
 *
 * `preventDefault()`: D-pad and OK keys are ALWAYS prevented (keydown and
 * keyup), even when focus cannot move or nothing handles OK – on a TV they
 * must never scroll the page or activate a native element. Back and media
 * keys are prevented only when handled (including their repeats and keyup),
 * so an unhandled Back reaches the platform.
 */
export function createInputController(
  manager: FocusManager,
  options: InputControllerOptions,
): InputController {
  const target = options.target ?? document;
  const win = options.window ?? (typeof window === 'undefined' ? null : window);
  const doc = options.document ?? (typeof document === 'undefined' ? null : document);
  const repeat: KeyRepeatOptions = { ...DEFAULT_KEY_REPEAT, ...options.repeat };
  const watchdog: KeyWatchdogOptions = { ...DEFAULT_KEY_WATCHDOG, ...options.watchdog };
  const longPressMs = options.longPressMs ?? 500;
  const requestFrame =
    options.requestFrame ??
    ((callback: () => void) => {
      requestAnimationFrame(callback);
    });

  /** The platform sets `KeyboardEvent.repeat`: trust it instead of timing. */
  let repeatFlagSeen = false;

  function isOsRepeat(e: KeyboardEvent, last: number | undefined, now: number): boolean {
    if (e.repeat) return true;
    if (last === undefined || repeatFlagSeen) return false;
    return now - last < watchdog.staleAfter;
  }

  // ---- frame-coupled moves ----
  let frameBusy = false;
  const queue: Direction[] = [];

  const onFrame = (): void => {
    frameBusy = false;
    const next = queue.shift();
    if (next) runMove(next, false);
  };

  function runMove(dir: Direction, repeat: boolean): void {
    frameBusy = true;
    requestFrame(onFrame);
    manager.move(dir, { repeat });
  }

  function requestMove(dir: Direction): void {
    if (!frameBusy) runMove(dir, false);
    else if (queue.length < MAX_QUEUED_MOVES) queue.push(dir);
  }

  // ---- key repeat (with lost-keyup watchdog) ----
  let held: Direction | null = null;
  let heldSince = 0;
  let lastHeldEvent = 0;
  let osInterval = 0; // measured gap between OS keydowns of the held key; 0 = none seen
  let repeatTimer: ReturnType<typeof setTimeout> | undefined;
  let currentInterval = repeat.interval;

  /** The held key is presumably released although no keyup arrived. */
  function heldKeyLost(now: number): boolean {
    if (osInterval > 0) {
      const timeout = Math.max(watchdog.minTimeout, watchdog.factor * osInterval);
      return now - lastHeldEvent > timeout;
    }
    return now - heldSince > watchdog.maxHold;
  }

  const onRepeatFrame = (): void => {
    if (!held) return;
    if (heldKeyLost(Date.now())) {
      stopRepeat();
      return;
    }
    // Skip (do not queue) if a move is still waiting for its frame.
    if (!frameBusy) runMove(held, true);
    repeatTimer = setTimeout(onRepeatTimer, currentInterval);
    currentInterval = Math.max(repeat.minInterval, currentInterval * repeat.acceleration);
  };

  function onRepeatTimer(): void {
    repeatTimer = undefined;
    if (held) requestFrame(onRepeatFrame);
  }

  function startRepeat(dir: Direction, now: number): void {
    stopRepeat();
    held = dir;
    heldSince = now;
    lastHeldEvent = now;
    osInterval = 0;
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
  let lastSelectEvent: number | undefined;
  let longFired = false;
  let longTimer: ReturnType<typeof setTimeout> | undefined;

  const onLongPress = (): void => {
    longTimer = undefined;
    // In the background the keyup is lost: never fire a long press then.
    if (doc?.hidden === true) {
      cancelSelect();
      return;
    }
    if (selectDown && manager.longSelect()) longFired = true;
  };

  function cancelSelect(): void {
    if (selectDown) manager.setSelectKeyDown(false);
    selectDown = false;
    lastSelectEvent = undefined;
    if (longTimer !== undefined) clearTimeout(longTimer);
    longTimer = undefined;
  }

  // ---- back / media: ignore OS repeats ----
  const down = new Map<InputAction, KeyState>();

  /** Keys consumed as text: their keyup is consumed too (Backspace must not reach "back"). */
  const textKeys = new Set<string>();

  const onKeyDown = (event: Event): void => {
    const e = event as KeyboardEvent;
    if (e.defaultPrevented) return;
    // Text-input mode first: Backspace deletes instead of going back, Space
    // and letters type instead of being media shortcuts. A key the handler
    // does not take (Backspace on an empty query, a full field) goes on as a
    // normal key – Backspace then means Back, as everywhere else.
    const edit = textEditFromKey(e);
    if (edit && manager.isTextInputActive() && manager.textInput(edit)) {
      e.preventDefault();
      textKeys.add(e.key);
      return;
    }
    const action = options.mapKey(e);
    if (!action) return;
    if (e.repeat) repeatFlagSeen = true;
    const now = Date.now();
    manager.setInputMode('keys');

    if (isDirection(action)) {
      e.preventDefault();
      if (held === action && isOsRepeat(e, lastHeldEvent, now)) {
        // OS auto-repeat: we repeat ourselves, but it proves the key is held.
        osInterval = now - lastHeldEvent;
        lastHeldEvent = now;
        return;
      }
      requestMove(action);
      startRepeat(action, now);
      return;
    }

    if (action === 'select') {
      e.preventDefault();
      if (selectDown) {
        if (isOsRepeat(e, lastSelectEvent, now)) {
          lastSelectEvent = now;
          return;
        }
        cancelSelect(); // the previous keyup was lost: this is a new press
      }
      selectDown = true;
      lastSelectEvent = now;
      longFired = false;
      manager.setSelectKeyDown(true);
      longTimer = setTimeout(onLongPress, longPressMs);
      return;
    }

    const state = down.get(action);
    if (state && isOsRepeat(e, state.last, now)) {
      state.last = now;
      if (state.handled) e.preventDefault();
      return;
    }
    const handled =
      action === 'back' ? manager.back(options.onUnhandledBack) : manager.media(action);
    down.set(action, { last: now, handled });
    if (handled) e.preventDefault();
  };

  const onKeyUp = (event: Event): void => {
    const e = event as KeyboardEvent;
    if (textKeys.delete(e.key)) {
      e.preventDefault();
      return;
    }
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
    if (down.get(action)?.handled) e.preventDefault();
    down.delete(action);
  };

  const reset = (): void => {
    textKeys.clear();
    stopRepeat();
    cancelSelect();
    down.clear();
  };

  const onVisibility = (): void => {
    if (doc?.hidden === true) reset();
  };

  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  win?.addEventListener('blur', reset);
  doc?.addEventListener('visibilitychange', onVisibility);

  return {
    dispose() {
      reset();
      queue.length = 0;
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      win?.removeEventListener('blur', reset);
      doc?.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
