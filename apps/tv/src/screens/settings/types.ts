import type { IconComponent } from '@cleanfin/ui';
import type { JSX } from 'solid-js';
import type { SubtitleStyle } from '../../settings';

/** One row of a settings page. Reactive parts are accessors; the row object itself is static. */
export interface SettingsRow {
  readonly key: string;
  readonly label: () => string;
  /** Current value, right-aligned in secondary text. */
  readonly value?: () => string | undefined;
  /** A second line under the label (e.g. the sound lab's result), live. */
  readonly note?: () => string | undefined;
  /** Small icon before the value (e.g. "not encrypted"). */
  readonly valueIcon?: () => IconComponent | undefined;
  /** Left pane while focused: title (default: the label) and a short explanation. */
  readonly title?: () => string;
  readonly description?: () => string | undefined;
  /** Replaces the left pane's title/description (profile, subtitle preview). */
  readonly aside?: () => JSX.Element;
  /** Section heading above this row. */
  readonly section?: () => string;
  /** Extra space above the row (sets apart a closing row such as "Advanced"). */
  readonly spaced?: boolean;
  /** Choice lists: this option is the current value (check mark). */
  readonly checked?: () => boolean;
  /** Opens a sub-page (chevron). */
  readonly opens?: boolean;
  /** Subtitle style options: the style the preview shows while this row is focused. */
  readonly preview?: Partial<SubtitleStyle>;
  readonly hidden?: () => boolean;
  /** Shown dimmed and skipped by focus (e.g. a volume while its sound is off). */
  readonly disabled?: () => boolean;
  /**
   * Static information (the profile header "demo · Server"): shown like a
   * row but not focusable and without a plate; focus skips it.
   */
  readonly info?: boolean;
  readonly onSelect?: () => void;
}

/** A list pushed within the settings screen (main list, a choice, a group of options). */
export interface SettingsPage {
  readonly key: string;
  readonly title: () => string;
  readonly rows: readonly SettingsRow[];
  /** Choice list: check-mark column, enters on the checked row. */
  readonly choice?: boolean;
}
