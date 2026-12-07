/**
 * The settings screen's pages: a minimal main list and an "Advanced" page,
 * plus the choice lists they open. Every choice is written to the settings
 * store at once (persisted, applied live); there is no "Save".
 */
import type { MediaCapabilities, Platform } from '@cleanfin/platform';
import { SOUND_LAB_VARIANTS, type SoundLabStatus, type SoundLabVariant } from '@cleanfin/ui';
import type { JSX } from 'solid-js';
import type { I18n } from '../../i18n';
import {
  BITRATE_PRESETS,
  CODEC_OVERRIDE_KEYS,
  REBUFFER_OPTIONS,
  STILL_WATCHING_OPTIONS,
  UI_SOUND_BACKEND_OPTIONS,
  type CodecOverrideKey,
  type CodecOverrideMode,
  type LanguageSetting,
  type ReduceMotionSetting,
  type SettingsStore,
  type SubtitleStyle,
  type UiSoundBackendSetting,
  type UiSoundVolumeSetting,
} from '../../settings';
import { playUiTestTone, previewUiSoundVolume } from '../../ui-sounds/ui-sounds';
import { IconUnlocked } from '../onboarding/insecure';
import { summarizeCapabilities } from './device-info';
import {
  soundLabStatusText,
  soundOutputDetails,
  soundOutputSummary,
  type SoundOutputInfo,
} from './sound-info';
import type { SettingsPage, SettingsRow } from './types';

/** Languages offered for audio and subtitles (ISO 639-2, as Jellyfin labels streams). */
export const TRACK_LANGUAGES = ['deu', 'eng', 'fra', 'spa', 'ita', 'jpn'] as const;
type TrackLanguage = (typeof TRACK_LANGUAGES)[number];

export interface ProfileInfo {
  readonly userName: string;
  readonly serverName: string;
  readonly serverVersion: string;
  readonly insecure: boolean;
}

export interface DeviceDetails {
  readonly capabilities?: MediaCapabilities;
  readonly model?: string | null;
  readonly webosVersion?: number | null;
}

export interface PagesContext {
  readonly i18n: I18n;
  readonly settings: SettingsStore;
  readonly platform: Platform;
  readonly deviceName: string;
  readonly appVersion: string;
  /** Capability overrides differ from what the platform was started with. */
  readonly restartPending: () => boolean;
  readonly profile: () => ProfileInfo | undefined;
  readonly device: () => DeviceDetails;
  /** State of the navigation sounds' audio paths (refreshed while Advanced is open). */
  readonly uiSound: () => SoundOutputInfo | undefined;
  /** The sound lab while its page is open: what the browser reported per variant. */
  readonly soundLabStatus: (variant: SoundLabVariant) => SoundLabStatus | undefined;
  runSoundLab(variant: SoundLabVariant): void;
  /** Left pane for profile rows and subtitle-style rows. */
  readonly profileAside: () => JSX.Element;
  readonly subtitleAside: () => JSX.Element;
  push(page: SettingsPage): void;
  pop(): void;
  switchProfile(): void;
  editProfile(): void;
  askSignOut(): void;
  askReset(): void;
  restart(): void;
}

interface ChoiceOption<V> {
  readonly value: V;
  readonly label: () => string;
  readonly hint?: () => string;
  readonly preview?: Partial<SubtitleStyle>;
}

/**
 * A setting with a fixed set of values: a row showing the current value that
 * opens a choice list; picking an option writes it and returns to the row.
 */
function choiceRow<V>(
  ctx: PagesContext,
  spec: {
    key: string;
    label: () => string;
    description?: () => string;
    section?: () => string;
    options: readonly ChoiceOption<V>[];
    current: () => V;
    set: (value: V) => void;
    aside?: () => JSX.Element;
  },
): SettingsRow {
  const currentOption = (): ChoiceOption<V> | undefined =>
    spec.options.find((option) => Object.is(option.value, spec.current()));
  const page: SettingsPage = {
    key: spec.key,
    title: spec.label,
    choice: true,
    rows: spec.options.map((option) => ({
      key: `${spec.key}-${String(option.value)}`,
      label: option.label,
      title: spec.label,
      description: () => option.hint?.() ?? spec.description?.(),
      checked: () => Object.is(spec.current(), option.value),
      preview: option.preview,
      aside: spec.aside,
      onSelect: () => {
        spec.set(option.value);
        ctx.pop();
      },
    })),
  };
  return {
    key: spec.key,
    label: spec.label,
    value: () => currentOption()?.label(),
    description: spec.description,
    section: spec.section,
    aside: spec.aside,
    opens: true,
    onSelect: () => {
      ctx.push(page);
    },
  };
}

function toggleRow(
  ctx: PagesContext,
  spec: {
    key: string;
    label: () => string;
    description?: () => string;
    section?: () => string;
    current: () => boolean;
    set: (value: boolean) => void;
  },
): SettingsRow {
  const { t } = ctx.i18n;
  return {
    key: spec.key,
    label: spec.label,
    value: () => (spec.current() ? t('common.on') : t('common.off')),
    description: spec.description,
    section: spec.section,
    onSelect: () => {
      spec.set(!spec.current());
    },
  };
}

function pageRow(
  ctx: PagesContext,
  spec: {
    key: string;
    label: () => string;
    description?: () => string;
    section?: () => string;
    spaced?: boolean;
    value?: () => string | undefined;
    aside?: () => JSX.Element;
    page: () => SettingsPage;
  },
): SettingsRow {
  return {
    spaced: spec.spaced,
    key: spec.key,
    label: spec.label,
    value: spec.value,
    description: spec.description,
    section: spec.section,
    aside: spec.aside,
    opens: true,
    onSelect: () => {
      ctx.push(spec.page());
    },
  };
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export function mainPage(ctx: PagesContext): SettingsPage {
  const { t } = ctx.i18n;
  const s = ctx.settings;
  const st = s.settings;

  const languageName = (code: TrackLanguage): string => t(`settingsScreen.languages.${code}`);
  const trackLanguages = (
    first: ChoiceOption<string | null>,
  ): readonly ChoiceOption<string | null>[] => [
    first,
    ...TRACK_LANGUAGES.map((code) => ({ value: code, label: () => languageName(code) })),
  ];

  const rows: SettingsRow[] = [
    // ---- General
    choiceRow<LanguageSetting>(ctx, {
      key: 'language',
      section: () => t('settingsScreen.sections.general'),
      label: () => t('settingsScreen.language.label'),
      description: () => t('settingsScreen.language.description'),
      options: [
        {
          value: 'auto',
          label: () => t('settingsScreen.language.system'),
          hint: () => t('settingsScreen.language.systemHint'),
        },
        // Each language in its own name, so it can be found in any language.
        { value: 'de', label: () => 'Deutsch' },
        { value: 'en', label: () => 'English' },
      ],
      current: () => st.language,
      set: (value) => {
        s.set('language', value);
      },
    }),
    toggleRow(ctx, {
      key: 'themeMusic',
      label: () => t('settingsScreen.themeMusic.label'),
      description: () => t('settingsScreen.themeMusic.description'),
      current: () => st.themeMusic,
      set: (value) => {
        s.set('themeMusic', value);
      },
    }),
    toggleRow(ctx, {
      key: 'uiSounds',
      label: () => t('settingsScreen.uiSounds.label'),
      description: () => t('settingsScreen.uiSounds.description'),
      current: () => st.uiSounds,
      set: (value) => {
        s.set('uiSounds', value);
      },
    }),
    {
      ...choiceRow<UiSoundVolumeSetting>(ctx, {
        key: 'uiSoundVolume',
        label: () => t('settingsScreen.uiSoundVolume.label'),
        description: () => t('settingsScreen.uiSoundVolume.description'),
        options: (['low', 'medium', 'high'] as const).map((value) => ({
          value,
          label: () => t(`settingsScreen.uiSoundVolume.${value}`),
        })),
        current: () => st.uiSoundVolume,
        set: (value) => {
          s.set('uiSoundVolume', value);
          previewUiSoundVolume(value);
        },
      }),
      disabled: () => !st.uiSounds,
    },
    choiceRow<ReduceMotionSetting>(ctx, {
      key: 'reduceMotion',
      label: () => t('settingsScreen.reduceMotion.label'),
      description: () => t('settingsScreen.reduceMotion.description'),
      options: [
        {
          value: 'system',
          label: () => t('settingsScreen.reduceMotion.system'),
          hint: () => t('settingsScreen.reduceMotion.systemHint'),
        },
        { value: 'on', label: () => t('common.on') },
        { value: 'off', label: () => t('common.off') },
      ],
      current: () => st.reduceMotion,
      set: (value) => {
        s.set('reduceMotion', value);
      },
    }),

    // ---- Playback
    choiceRow<string | null>(ctx, {
      key: 'audioLanguage',
      section: () => t('settingsScreen.sections.playback'),
      label: () => t('settingsScreen.audioLanguage.label'),
      description: () => t('settingsScreen.audioLanguage.description'),
      options: trackLanguages({
        value: null,
        label: () => t('settingsScreen.audioLanguage.original'),
      }),
      current: () => knownLanguage(st.audioLanguage),
      set: (value) => {
        s.set('audioLanguage', value);
      },
    }),
    toggleRow(ctx, {
      key: 'autoplay',
      label: () => t('settingsScreen.autoplay.label'),
      description: () => t('settingsScreen.autoplay.description'),
      current: () => st.autoplayNextEpisode,
      set: (value) => {
        s.set('autoplayNextEpisode', value);
      },
    }),
    choiceRow(ctx, {
      key: 'stillWatching',
      label: () => t('settingsScreen.stillWatching.label'),
      description: () => t('settingsScreen.stillWatching.description'),
      options: STILL_WATCHING_OPTIONS.map((n) => ({
        value: n,
        label: () =>
          n === 0
            ? t('settingsScreen.stillWatching.never')
            : t('settingsScreen.stillWatching.after', { n }),
      })),
      current: () => st.stillWatching,
      set: (value) => {
        s.set('stillWatching', value);
      },
    }),
    choiceRow<number | null>(ctx, {
      key: 'maxBitrate',
      label: () => t('settingsScreen.maxBitrate.label'),
      description: () => t('settingsScreen.maxBitrate.description'),
      options: [
        { value: null, label: () => t('settingsScreen.maxBitrate.auto') },
        ...BITRATE_PRESETS.map((bps) => ({
          value: bps,
          label: () => t('settingsScreen.maxBitrate.value', { value: bps / 1_000_000 }),
        })),
      ],
      current: () => st.maxBitrate,
      set: (value) => {
        s.set('maxBitrate', value);
      },
    }),

    // ---- Subtitles
    choiceRow(ctx, {
      key: 'subtitleMode',
      section: () => t('settingsScreen.sections.subtitles'),
      label: () => t('settingsScreen.subtitleMode.label'),
      description: () => t('settingsScreen.subtitleMode.description'),
      options: [
        {
          value: 'off' as const,
          label: () => t('settingsScreen.subtitleMode.off'),
          hint: () => t('settingsScreen.subtitleMode.offHint'),
        },
        {
          value: 'forcedOnly' as const,
          label: () => t('settingsScreen.subtitleMode.forcedOnly'),
          hint: () => t('settingsScreen.subtitleMode.forcedOnlyHint'),
        },
        {
          value: 'on' as const,
          label: () => t('settingsScreen.subtitleMode.always'),
          hint: () => t('settingsScreen.subtitleMode.alwaysHint'),
        },
      ],
      current: () => st.subtitleMode,
      set: (value) => {
        s.set('subtitleMode', value);
      },
    }),
    choiceRow<string | null>(ctx, {
      key: 'subtitleLanguage',
      label: () => t('settingsScreen.subtitleLanguage.label'),
      description: () => t('settingsScreen.subtitleLanguage.description'),
      options: trackLanguages({
        value: null,
        label: () => t('settingsScreen.subtitleLanguage.sameAsApp'),
      }),
      current: () => knownLanguage(st.subtitleLanguage),
      set: (value) => {
        s.set('subtitleLanguage', value);
      },
    }),
    pageRow(ctx, {
      key: 'subtitleStyle',
      label: () => t('settingsScreen.subtitleStyle.label'),
      description: () => t('settingsScreen.subtitleStyle.description'),
      aside: ctx.subtitleAside,
      page: () => subtitleStylePage(ctx),
    }),

    // ---- Profile: who is signed in where (information only), then the actions.
    {
      key: 'profile',
      info: true,
      section: () => t('settingsScreen.sections.profile'),
      label: () => ctx.profile()?.userName ?? '',
      value: () => ctx.profile()?.serverName,
      valueIcon: () => (ctx.profile()?.insecure ? IconUnlocked : undefined),
    },
    {
      key: 'editProfile',
      label: () => t('settingsScreen.profile.edit'),
      description: () => t('settingsScreen.profile.editDescription'),
      aside: ctx.profileAside,
      onSelect: () => {
        ctx.editProfile();
      },
    },
    {
      key: 'switchProfile',
      label: () => t('settingsScreen.profile.switch'),
      description: () => t('settingsScreen.profile.switchDescription'),
      // The profile card (avatar, server, version, "not encrypted").
      aside: ctx.profileAside,
      onSelect: () => {
        ctx.switchProfile();
      },
    },
    {
      key: 'signOut',
      label: () => t('settingsScreen.profile.signOut'),
      description: () => t('settingsScreen.profile.signOutDescription'),
      onSelect: () => {
        ctx.askSignOut();
      },
    },

    // ---- Advanced
    pageRow(ctx, {
      key: 'advanced',
      spaced: true,
      label: () => t('settingsScreen.advanced.label'),
      description: () => t('settingsScreen.advanced.description'),
      // Codec changes wait for a restart: say so where they were made.
      value: () => (ctx.restartPending() ? t('settingsScreen.advanced.restartPending') : undefined),
      page: () => advancedPage(ctx),
    }),
  ];
  return { key: 'main', title: () => t('settingsScreen.title'), rows };
}

/** A stored language outside the offered list shows as the first option (default). */
function knownLanguage(code: string | null): string | null {
  return code !== null && (TRACK_LANGUAGES as readonly string[]).includes(code) ? code : null;
}

// ---------------------------------------------------------------------------
// Subtitle style
// ---------------------------------------------------------------------------

function subtitleStylePage(ctx: PagesContext): SettingsPage {
  const { t } = ctx.i18n;
  const s = ctx.settings;
  const style = (): SubtitleStyle => s.settings.subtitleStyle;
  const sub = <K extends keyof SubtitleStyle>(
    key: K,
    label: () => string,
    values: readonly SubtitleStyle[K][],
    name: (value: SubtitleStyle[K]) => string,
  ): SettingsRow =>
    choiceRow<SubtitleStyle[K]>(ctx, {
      key: `subtitle-${key}`,
      label,
      description: () => t('settingsScreen.subtitleStyle.rowDescription'),
      options: values.map((value) => ({
        value,
        label: () => name(value),
        preview: { [key]: value },
      })),
      current: () => style()[key],
      set: (value) => {
        s.update({ subtitleStyle: { [key]: value } });
      },
      aside: ctx.subtitleAside,
    });

  return {
    key: 'subtitleStyle',
    title: () => t('settingsScreen.subtitleStyle.label'),
    rows: [
      sub(
        'size',
        () => t('settingsScreen.subtitleStyle.size'),
        ['small', 'medium', 'large'],
        (v) => t(`settingsScreen.subtitleStyle.sizes.${v}`),
      ),
      sub(
        'color',
        () => t('settingsScreen.subtitleStyle.color'),
        ['white', 'yellow', 'grey'],
        (v) => t(`settingsScreen.subtitleStyle.colors.${v}`),
      ),
      sub(
        'background',
        () => t('settingsScreen.subtitleStyle.background'),
        ['none', 'shadow', 'box'],
        (v) => t(`settingsScreen.subtitleStyle.backgrounds.${v}`),
      ),
      sub(
        'position',
        () => t('settingsScreen.subtitleStyle.position'),
        ['low', 'middle', 'high'],
        (v) => t(`settingsScreen.subtitleStyle.positions.${v}`),
      ),
    ],
  };
}

// ---------------------------------------------------------------------------
// Advanced
// ---------------------------------------------------------------------------

function restartRow(ctx: PagesContext): SettingsRow {
  const { t } = ctx.i18n;
  return {
    key: 'restart',
    label: () => t('settingsScreen.codecs.restart'),
    description: () => t('settingsScreen.codecs.restartDescription'),
    hidden: () => !ctx.restartPending(),
    onSelect: () => {
      ctx.restart();
    },
  };
}

export function advancedPage(ctx: PagesContext): SettingsPage {
  const { t } = ctx.i18n;
  const s = ctx.settings;
  const advanced = (): typeof s.settings.advanced => s.settings.advanced;
  return {
    key: 'advanced',
    title: () => t('settingsScreen.advanced.label'),
    rows: [
      restartRow(ctx),
      choiceRow(ctx, {
        key: 'dolbyVisionMkv',
        label: () => t('settingsScreen.dolbyVision.label'),
        description: () => t('settingsScreen.dolbyVision.description'),
        options: [
          {
            value: 'remux' as const,
            label: () => t('settingsScreen.dolbyVision.remux'),
            hint: () => t('settingsScreen.dolbyVision.remuxHint'),
          },
          {
            value: 'hdr10Fallback' as const,
            label: () => t('settingsScreen.dolbyVision.hdr10Fallback'),
            hint: () => t('settingsScreen.dolbyVision.hdr10FallbackHint'),
          },
          {
            value: 'directPlay' as const,
            label: () => t('settingsScreen.dolbyVision.directPlay'),
            hint: () => t('settingsScreen.dolbyVision.directPlayHint'),
          },
        ],
        current: () => advanced().dolbyVisionMkv,
        set: (value) => {
          s.update({ advanced: { dolbyVisionMkv: value } });
        },
      }),
      pageRow(ctx, {
        key: 'codecs',
        label: () => t('settingsScreen.codecs.label'),
        description: () => t('settingsScreen.codecs.description'),
        value: () => {
          const changed = CODEC_OVERRIDE_KEYS.filter((key) => advanced().codecs[key] !== 'auto');
          return changed.length === 0 && advanced().passthrough
            ? t('settingsScreen.codecs.auto')
            : t('settingsScreen.codecs.custom');
        },
        page: () => codecsPage(ctx),
      }),
      toggleRow(ctx, {
        key: 'burnIn',
        label: () => t('settingsScreen.burnIn.label'),
        description: () => t('settingsScreen.burnIn.description'),
        current: () => advanced().autoSelectBurnIn,
        set: (value) => {
          s.update({ advanced: { autoSelectBurnIn: value } });
        },
      }),
      choiceRow(ctx, {
        key: 'rebuffer',
        label: () => t('settingsScreen.rebuffer.label'),
        description: () => t('settingsScreen.rebuffer.description'),
        options: REBUFFER_OPTIONS.map((value) => ({
          value,
          label: () =>
            value === 0
              ? t('settingsScreen.rebuffer.off')
              : t('settingsScreen.rebuffer.seconds', { value }),
        })),
        current: () => advanced().rebufferSeconds,
        set: (value) => {
          s.update({ advanced: { rebufferSeconds: value } });
        },
      }),
      toggleRow(ctx, {
        key: 'statsOverlay',
        label: () => t('settingsScreen.statsOverlay.label'),
        description: () => t('settingsScreen.statsOverlay.description'),
        current: () => advanced().statsOverlay,
        set: (value) => {
          s.update({ advanced: { statsOverlay: value } });
        },
      }),
      pageRow(ctx, {
        key: 'device',
        label: () => t('settingsScreen.device.label'),
        description: () => t('settingsScreen.device.description'),
        page: () => devicePage(ctx),
      }),
      ...uiSoundRows(ctx),
      {
        key: 'reset',
        spaced: true,
        label: () => t('settingsScreen.reset.label'),
        description: () => t('settingsScreen.reset.description'),
        onSelect: () => {
          ctx.askReset();
        },
      },
    ],
  };
}

/**
 * Navigation sounds, for finding out on a TV which audio path works: the
 * path, what it reports, and a test tone per path.
 */
function uiSoundRows(ctx: PagesContext): SettingsRow[] {
  const { t } = ctx.i18n;
  const s = ctx.settings;
  return [
    choiceRow<UiSoundBackendSetting>(ctx, {
      key: 'uiSoundBackend',
      section: () => t('settingsScreen.uiSoundBackend.section'),
      label: () => t('settingsScreen.uiSoundBackend.label'),
      description: () => t('settingsScreen.uiSoundBackend.description'),
      options: UI_SOUND_BACKEND_OPTIONS.map((value) => ({
        value,
        label: () => t(`settingsScreen.uiSoundBackend.${value}`),
        hint: () => t(`settingsScreen.uiSoundBackend.${value}Hint`),
      })),
      current: () => s.settings.advanced.uiSoundBackend,
      set: (value) => {
        s.update({ advanced: { uiSoundBackend: value } });
      },
    }),
    {
      key: 'uiSoundOutput',
      label: () => t('settingsScreen.uiSoundOutput.label'),
      value: () => {
        const d = ctx.uiSound();
        return d ? soundOutputSummary(t, d) : undefined;
      },
      description: () => {
        const d = ctx.uiSound();
        return d ? soundOutputDetails(t, d, d.env) : undefined;
      },
    },
    {
      key: 'uiSoundTestWebAudio',
      label: () => t('settingsScreen.uiSoundTest.webaudio'),
      description: () => t('settingsScreen.uiSoundTest.description'),
      onSelect: () => {
        playUiTestTone('webaudio');
      },
    },
    {
      key: 'uiSoundTestElement',
      label: () => t('settingsScreen.uiSoundTest.element'),
      description: () => t('settingsScreen.uiSoundTest.description'),
      onSelect: () => {
        playUiTestTone('element');
      },
    },
    pageRow(ctx, {
      key: 'soundLab',
      label: () => t('settingsScreen.soundLab.label'),
      description: () => t('settingsScreen.soundLab.description'),
      page: () => soundLabPage(ctx),
    }),
  ];
}

/**
 * The sound lab: ten buttons, each playing the test tone in one
 * constellation; under each, what the browser reports (live). Opening the
 * page tears the engine down, leaving it brings the selected one back
 * (`SettingsScreen`).
 */
export function soundLabPage(ctx: PagesContext): SettingsPage {
  const { t } = ctx.i18n;
  return {
    key: 'soundLab',
    title: () => t('settingsScreen.soundLab.label'),
    rows: SOUND_LAB_VARIANTS.map((variant): SettingsRow => ({
      key: `soundLab-${String(variant)}`,
      label: () => t(`settingsScreen.soundLab.v${variant}`),
      description: () =>
        `${t(`settingsScreen.soundLab.v${variant}Hint`)} ${t('settingsScreen.soundLab.hint')}`,
      note: () => soundLabStatusText(t, ctx.soundLabStatus(variant)),
      onSelect: () => {
        ctx.runSoundLab(variant);
      },
    })),
  };
}

function codecsPage(ctx: PagesContext): SettingsPage {
  const { t } = ctx.i18n;
  const s = ctx.settings;
  const modes: readonly CodecOverrideMode[] = ['auto', 'on', 'off'];
  const codecRow = (key: CodecOverrideKey): SettingsRow =>
    choiceRow<CodecOverrideMode>(ctx, {
      key: `codec-${key}`,
      label: () => t(`settingsScreen.codecs.names.${key}`),
      description: () => t('settingsScreen.codecs.description'),
      options: modes.map((mode) => ({
        value: mode,
        label: () => t(`settingsScreen.codecs.${mode}`),
        hint: () =>
          `${t(`settingsScreen.codecs.${mode}Hint`)} ${t('settingsScreen.codecs.restartNote')}`,
      })),
      current: () => s.settings.advanced.codecs[key],
      set: (value) => {
        s.update({ advanced: { codecs: { [key]: value } } });
      },
    });
  return {
    key: 'codecs',
    title: () => t('settingsScreen.codecs.label'),
    rows: [
      restartRow(ctx),
      ...CODEC_OVERRIDE_KEYS.map(codecRow),
      {
        ...toggleRow(ctx, {
          key: 'passthrough',
          label: () => t('settingsScreen.codecs.passthrough'),
          description: () =>
            `${t('settingsScreen.codecs.passthroughDescription')} ${t('settingsScreen.codecs.restartNote')}`,
          current: () => s.settings.advanced.passthrough,
          set: (value) => {
            s.update({ advanced: { passthrough: value } });
          },
        }),
        // Only webOS reports passthrough.
        hidden: () => ctx.platform.id !== 'webos',
      },
    ],
  };
}

function devicePage(ctx: PagesContext): SettingsPage {
  const { t } = ctx.i18n;
  const summary = (): ReturnType<typeof summarizeCapabilities> | undefined => {
    const caps = ctx.device().capabilities;
    return caps ? summarizeCapabilities(caps) : undefined;
  };
  const orNone = (text: string | undefined): string | undefined =>
    text === undefined ? undefined : text || t('settingsScreen.device.none');
  const info = (
    key: string,
    label: () => string,
    value: () => string | undefined,
    hidden?: () => boolean,
  ): SettingsRow => ({
    key: `device-${key}`,
    label,
    value,
    // The full value on the left: long lists may be cut off in the row.
    description: value,
    hidden,
  });
  return {
    key: 'device',
    title: () => t('settingsScreen.device.label'),
    rows: [
      info(
        'model',
        () => t('settingsScreen.device.model'),
        () => ctx.device().model ?? ctx.deviceName,
      ),
      info(
        'webos',
        () => t('settingsScreen.device.webos'),
        () => {
          const version = ctx.device().webosVersion;
          return version ? String(version) : t('settingsScreen.device.unknown');
        },
        () => ctx.platform.id !== 'webos',
      ),
      info(
        'app',
        () => t('settingsScreen.device.app'),
        () => ctx.appVersion,
      ),
      info(
        'name',
        () => t('settingsScreen.device.name'),
        () => ctx.deviceName,
      ),
      info(
        'video',
        () => t('settingsScreen.device.video'),
        () => orNone(summary()?.video),
      ),
      info(
        'hdr',
        () => t('settingsScreen.device.hdr'),
        () => orNone(summary()?.hdr),
      ),
      info(
        'audio',
        () => t('settingsScreen.device.audio'),
        () => orNone(summary()?.audio),
      ),
      info(
        'passthrough',
        () => t('settingsScreen.device.passthrough'),
        () => orNone(summary()?.passthrough),
      ),
      info(
        'containers',
        () => t('settingsScreen.device.containers'),
        () => orNone(summary()?.containers),
      ),
    ],
  };
}
