import { createContext, useContext, type Accessor, type JSX } from 'solid-js';

/** Texts of the keyboard's action keys (visible "space" label and accessible names). */
export interface KeyboardLabels {
  space: string;
  delete: string;
  shift: string;
  /** Mode key while letters are shown. */
  toSymbols: string;
  /** Mode key while digits/symbols are shown. */
  toLetters: string;
  done: string;
}

/**
 * Every text the ui package renders on its own (accessible names, the space
 * key). English defaults; the app provides its translations once with
 * `UiLabelsProvider`, and a component's own `labels`/`label` prop wins over both.
 */
export interface UiLabels {
  /** Accessible name of the "watched" mark on cards. */
  watched: string;
  /** Accessible name of the spinner. */
  loading: string;
  /** Page arrows of a rail. */
  railPrevious: string;
  railNext: string;
  keyboard: KeyboardLabels;
}

export const DEFAULT_KEYBOARD_LABELS: KeyboardLabels = {
  space: 'Space',
  delete: 'Delete',
  shift: 'Shift',
  toSymbols: 'Numbers and symbols',
  toLetters: 'Letters',
  done: 'Done',
};

export const DEFAULT_UI_LABELS: UiLabels = {
  watched: 'Watched',
  loading: 'Loading',
  railPrevious: 'Previous',
  railNext: 'Next',
  keyboard: DEFAULT_KEYBOARD_LABELS,
};

const UiLabelsContext = createContext<Accessor<UiLabels>>(() => DEFAULT_UI_LABELS);

/** Provides translated ui texts (reactive: pass an accessor that follows the locale). */
export function UiLabelsProvider(props: {
  labels: Accessor<UiLabels>;
  children?: JSX.Element;
}): JSX.Element {
  return (
    // eslint-disable-next-line solid/reactivity -- the accessor itself is the reactive value
    <UiLabelsContext.Provider value={props.labels}>{props.children}</UiLabelsContext.Provider>
  );
}

/** The current ui texts (defaults outside a provider). */
export function useUiLabels(): Accessor<UiLabels> {
  return useContext(UiLabelsContext);
}
