import {
  createFocusable,
  createFocusGroup,
  FocusGroup,
  useFocusManager,
  type Rect,
} from '@cleanfin/focus';
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onMount,
  Show,
  untrack,
  type JSX,
} from 'solid-js';
import { createOriginReader } from '../collections/context';
import { useUiLabels, type KeyboardLabels } from '../labels';
import { IconCheck, IconChevronLeft, IconChevronUp } from '../icons/icons';
import { timing } from '../tokens/tokens';
import { cx } from '../util/cx';
import {
  appendText,
  deleteLast,
  KEYBOARD_LAYOUTS,
  keyWidth,
  shiftChar,
  type KeyboardLayoutName,
  type KeyboardMode,
  type KeySpec,
} from './layouts';
import './keyboard.css';

/** Key geometry in stage px. */
export const KEY_SIZE = { width: 76, height: 68, gap: 8 } as const;

export { DEFAULT_KEYBOARD_LABELS, type KeyboardLabels } from '../labels';

export interface OnScreenKeyboardProps {
  value: string;
  onInput: (value: string) => void;
  /** Base layout (default `de`). `url` puts digits and `. : / -` up front. */
  layout?: KeyboardLayoutName;
  /** The "done" key (✓). */
  onDone?: () => void;
  maxLength?: number;
  /**
   * Type with a physical keyboard while focus is inside the on-screen
   * keyboard (default true). Printable keys, Space and Backspace are taken
   * before the focus engine sees them; no native input ever gets focus (which
   * would open the webOS system keyboard).
   */
  physicalKeyboard?: boolean;
  /** Start in upper case. */
  initialShift?: boolean;
  /** Texts of the action keys (default: `UiLabelsProvider`, else English). */
  labels?: Partial<KeyboardLabels>;
  id?: string;
  class?: string;
}

type KeyboardEventLike = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'isComposing'
>;

/**
 * What a physical key press means for the text, or `null` to leave it to the
 * focus engine (arrows, Enter, Escape, shortcuts).
 */
export function physicalKeyEdit(e: KeyboardEventLike): { insert: string } | 'delete' | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  if (e.key === 'Backspace' || e.key === 'Delete') return 'delete';
  if (e.key === 'Spacebar') return { insert: ' ' };
  if (Array.from(e.key).length === 1) return { insert: e.key };
  return null;
}

/**
 * Compact on-screen keyboard. Keys form a grid in which the focus engine
 * moves (logical rects, the geometrically nearest key above/below). OK types,
 * long OK / holding the pointer on ⌫ deletes repeatedly, ⇧ toggles upper case,
 * the mode key switches letters ↔ digits/symbols.
 */
export function OnScreenKeyboard(props: OnScreenKeyboardProps): JSX.Element {
  const manager = useFocusManager();
  const uid = untrack(() => props.id) ?? createUniqueId();
  const [mode, setMode] = createSignal<KeyboardMode>('letters');
  const [shift, setShift] = createSignal(untrack(() => props.initialShift) ?? false);
  const layout = createMemo(() => KEYBOARD_LAYOUTS[props.layout ?? 'de'][mode()]);

  const unit = KEY_SIZE.width + KEY_SIZE.gap;
  const rowPitch = KEY_SIZE.height + KEY_SIZE.gap;
  const width = (): number => layout().columns * unit - KEY_SIZE.gap;
  const height = (): number => layout().rows.length * rowPitch - KEY_SIZE.gap;

  // ---- editing ---------------------------------------------------------------
  const insert = (text: string): void => {
    const next = appendText(props.value, text, props.maxLength);
    if (next !== props.value) props.onInput(next);
  };
  const remove = (): boolean => {
    if (props.value === '') return false;
    props.onInput(deleteLast(props.value));
    return true;
  };

  // ---- repeated delete ----------------------------------------------------------
  let repeat: ReturnType<typeof setInterval> | undefined;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let suppressSelect = false;
  const stopRepeat = (): void => {
    clearInterval(repeat);
    clearTimeout(holdTimer);
    repeat = undefined;
    holdTimer = undefined;
  };
  const startRepeat = (): void => {
    if (repeat !== undefined) return;
    remove();
    repeat = setInterval(() => {
      if (!remove()) stopRepeat();
    }, timing.deleteRepeat);
  };
  onMount(() => {
    const stop = (): void => {
      stopRepeat();
    };
    window.addEventListener('keyup', stop);
    window.addEventListener('mouseup', stop);
    window.addEventListener('blur', stop);
    onCleanup(() => {
      stopRepeat();
      window.removeEventListener('keyup', stop);
      window.removeEventListener('mouseup', stop);
      window.removeEventListener('blur', stop);
    });
  });

  // ---- logical rects -----------------------------------------------------------
  let root: HTMLElement | undefined;
  // Measured once per task (one geometric decision), never cached beyond it:
  // the keyboard may still be moving in with its screen or sheet.
  const readOrigin = createOriginReader(() => root);
  const keyRect = (row: number, col: number, w: number): Rect | null => {
    const o = readOrigin();
    if (!o) return null;
    const x = col * unit;
    const y = row * rowPitch;
    return {
      left: o.left + x * o.scale,
      top: o.top + y * o.scale,
      right: o.left + (x + w * unit - KEY_SIZE.gap) * o.scale,
      bottom: o.top + (y + KEY_SIZE.height) * o.scale,
    };
  };

  // ---- actions -------------------------------------------------------------------
  const switchMode = (): void => {
    setMode((m) => (m === 'letters' ? 'symbols' : 'letters'));
    // The old keys are gone: keep focus on the mode key of the new page.
    queueMicrotask(() => manager.focus(`${uid}-mode`));
  };
  const activate = (spec: KeySpec): void => {
    switch (spec.type) {
      case 'char':
        insert(shift() ? shiftChar(spec.char) : spec.char);
        break;
      case 'text':
        insert(spec.text);
        break;
      case 'space':
        insert(' ');
        break;
      case 'delete':
        if (suppressSelect) suppressSelect = false;
        else remove();
        break;
      case 'shift':
        setShift((s) => !s);
        break;
      case 'mode':
        switchMode();
        break;
      case 'done':
        props.onDone?.();
        break;
    }
  };

  const group = createFocusGroup({
    get id() {
      return props.id;
    },
    orientation: 'vertical',
  });

  // ---- physical keyboard -----------------------------------------------------------
  onMount(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (props.physicalKeyboard === false || !group.focusWithin()) return;
      const edit = physicalKeyEdit(e);
      if (!edit) return;
      // Capture phase on window: runs before the focus engine (Backspace would
      // be Back, Space play/pause, j/k/l media shortcuts).
      e.preventDefault();
      e.stopPropagation();
      if (edit === 'delete') remove();
      else insert(edit.insert);
    };
    window.addEventListener('keydown', onKeyDown, true);
    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown, true);
    });
  });

  const uiLabels = useUiLabels();
  const text = (key: keyof KeyboardLabels): string =>
    props.labels?.[key] ?? uiLabels().keyboard[key];

  const label = (spec: KeySpec): JSX.Element => {
    switch (spec.type) {
      case 'char':
        return shift() ? shiftChar(spec.char) : spec.char;
      case 'text':
        return spec.label ?? spec.text;
      case 'space':
        return <span class="cf-key__word">{text('space')}</span>;
      case 'delete':
        return <IconChevronLeft size={30} />;
      case 'shift':
        return <IconChevronUp size={30} />;
      case 'mode':
        return mode() === 'letters' ? '123' : 'ABC';
      case 'done':
        return <IconCheck size={30} />;
    }
  };
  const ariaLabel = (spec: KeySpec): string | undefined => {
    switch (spec.type) {
      case 'space':
        return text('space');
      case 'delete':
        return text('delete');
      case 'shift':
        return text('shift');
      case 'mode':
        return mode() === 'letters' ? text('toSymbols') : text('toLetters');
      case 'done':
        return text('done');
      default:
        return undefined;
    }
  };

  function Key(keyProps: { spec: KeySpec; row: number; col: number }): JSX.Element {
    const spec = untrack(() => keyProps.spec);
    const w = keyWidth(spec);
    const isAction = spec.type !== 'char' && spec.type !== 'text';
    const focusable = createFocusable({
      id: isAction ? `${uid}-${spec.type}` : undefined,
      getRect: () => keyRect(keyProps.row, keyProps.col, w),
      onSelect: () => {
        activate(spec);
      },
      onLongSelect:
        spec.type === 'delete'
          ? () => {
              startRepeat();
            }
          : undefined,
    });
    const onMouseDown = (): void => {
      if (spec.type !== 'delete') return;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => {
        suppressSelect = true;
        startRepeat();
      }, timing.holdDelay);
    };
    return (
      <div
        ref={focusable.ref}
        role="button"
        aria-label={ariaLabel(spec)}
        aria-pressed={spec.type === 'shift' ? (shift() ? 'true' : 'false') : undefined}
        class={cx(
          'cf-key',
          isAction && 'cf-key--action',
          spec.type === 'shift' && shift() && 'is-active',
        )}
        data-key={spec.type === 'char' ? spec.char : spec.type}
        style={{
          left: `${String(keyProps.col * unit)}px`,
          top: `${String(keyProps.row * rowPitch)}px`,
          width: `${String(w * unit - KEY_SIZE.gap)}px`,
          height: `${String(KEY_SIZE.height)}px`,
        }}
        onMouseDown={onMouseDown}
      >
        <div class="cf-key__label">{label(spec)}</div>
        <div class="cf-key__fill" aria-hidden="true">
          <div class="cf-key__label">{label(spec)}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={(el) => {
        root = el;
        group.ref(el);
      }}
      class={cx('cf-keyboard', props.class)}
      style={{ width: `${String(width())}px`, height: `${String(height())}px` }}
    >
      <group.Provider>
        <For each={layout().rows}>
          {(row, r) => {
            let col = 0;
            const keys = row.map((spec) => {
              const at = col;
              col += keyWidth(spec);
              return { spec, col: at };
            });
            return (
              <FocusGroup orientation="horizontal" rememberLast={false} class="cf-keyboard__row">
                <For each={keys}>{(k) => <Key spec={k.spec} row={r()} col={k.col} />}</For>
              </FocusGroup>
            );
          }}
        </For>
      </group.Provider>
    </div>
  );
}

// ---- TextField ------------------------------------------------------------------

export interface TextFieldProps {
  value: string;
  placeholder?: string;
  /** Password: show dots instead of the characters. */
  masked?: boolean;
  /** Label above the field. */
  label?: string;
  /** Show the blinking caret (the keyboard is being used for this field). */
  active?: boolean;
  /** Width in px (default 720). */
  width?: number;
  class?: string;
}

/**
 * Display of a text value edited with the on-screen keyboard: no native input
 * (which would summon the webOS system keyboard). Long text keeps its end in
 * view; `masked` shows dots.
 */
export function TextField(props: TextFieldProps): JSX.Element {
  const shown = (): string =>
    props.masked ? '•'.repeat(Array.from(props.value).length) : props.value;
  return (
    <div class={cx('cf-textfield', props.active && 'is-active', props.class)}>
      <Show when={props.label}>
        <div class="cf-textfield__label">{props.label}</div>
      </Show>
      <div class="cf-textfield__box" style={{ width: `${String(props.width ?? 720)}px` }}>
        <div class="cf-textfield__scroll">
          <div class="cf-textfield__line">
            <Show
              when={props.value !== ''}
              fallback={
                <>
                  <span class="cf-textfield__caret cf-textfield__caret--lead" aria-hidden="true" />
                  <span class="cf-textfield__placeholder">{props.placeholder}</span>
                </>
              }
            >
              <span class={cx('cf-textfield__text', props.masked && 'is-masked')}>{shown()}</span>
              <span class="cf-textfield__caret" aria-hidden="true" />
            </Show>
          </div>
        </div>
      </div>
    </div>
  );
}
