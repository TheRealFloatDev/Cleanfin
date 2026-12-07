/**
 * Per-device settings: shape, defaults, tolerant parsing and migrations.
 * Pure functions, no Solid – the reactive store lives in `store.ts`.
 */
import type { Locale } from '../i18n';
import { isLocale } from '../i18n';

export type LanguageSetting = 'auto' | Locale;
export type SubtitleMode = 'off' | 'on' | 'forcedOnly';
export type SubtitleSize = 'small' | 'medium' | 'large';
export type SubtitleColor = 'white' | 'yellow' | 'grey';
export type SubtitleBackground = 'none' | 'shadow' | 'box';
/** Height of bottom subtitles above the lower edge of the picture. */
export type SubtitlePosition = 'low' | 'middle' | 'high';
export type ReduceMotionSetting = 'system' | 'on' | 'off';
/** Volume step of the navigation sounds. */
export type UiSoundVolumeSetting = 'low' | 'medium' | 'high';
/**
 * How the navigation sounds are played: `auto` picks per platform (TVs: the
 * audio elements; browser: WebAudio if it really runs), or forced:
 * `element`, `webaudio`. A stored `legacy` (the former „Klassisch") reads as
 * `auto`.
 */
export type UiSoundBackendSetting = 'auto' | 'element' | 'webaudio';
export const UI_SOUND_BACKEND_OPTIONS: readonly UiSoundBackendSetting[] = [
  'auto',
  'element',
  'webaudio',
];
/** Same values as `DolbyVisionMkvStrategy` in `@cleanfin/core`. */
export type DolbyVisionMkvSetting = 'remux' | 'hdr10Fallback' | 'directPlay';
/** "Still watching?" after this many automatically started episodes; `0` = never ask. */
export type StillWatchingSetting = 0 | 2 | 3 | 4;
/** Seconds of buffer to build up after a stall before playing on; `0` = off. */
export type RebufferSetting = 0 | 10 | 20 | 30;
/** Codecs whose detected support can be forced on or off. */
export type CodecOverrideKey = 'hevc' | 'av1' | 'ac3' | 'eac3' | 'dts' | 'truehd';
/** `auto`: what the platform detects; `on` / `off`: forced. */
export type CodecOverrideMode = 'auto' | 'on' | 'off';
export type CodecOverrideSettings = Readonly<Record<CodecOverrideKey, CodecOverrideMode>>;

export const CODEC_OVERRIDE_KEYS: readonly CodecOverrideKey[] = [
  'hevc',
  'av1',
  'ac3',
  'eac3',
  'dts',
  'truehd',
];

export interface SubtitleStyle {
  readonly size: SubtitleSize;
  readonly color: SubtitleColor;
  readonly background: SubtitleBackground;
  readonly position: SubtitlePosition;
}

export interface AdvancedSettings {
  /** How Dolby Vision in MKV is played (device-profile option). */
  readonly dolbyVisionMkv: DolbyVisionMkvSetting;
  /** Per-codec direct-play overrides. Capabilities are read at start: restart required. */
  readonly codecs: CodecOverrideSettings;
  /** Report AC3/EAC3 passthrough (webOS capability override). Restart required. */
  readonly passthrough: boolean;
  /** Let the automatic subtitle choice pick subtitles that must be burned in (core `autoSelectBurnIn`). */
  readonly autoSelectBurnIn: boolean;
  /** Show the playback stats overlay when the player opens. */
  readonly statsOverlay: boolean;
  /** Buffer to build up after a stall (core `rebufferTargetSeconds`); `0` = off. */
  readonly rebufferSeconds: RebufferSetting;
  /** Audio path of the navigation sounds (diagnostics on the TV). */
  readonly uiSoundBackend: UiSoundBackendSetting;
}

export interface Settings {
  /** UI language; `auto` follows `navigator.language`, fallback English. */
  readonly language: LanguageSetting;
  /** Preferred audio language, ISO 639-2 (`deu`, `eng`); `null` = original/default track. */
  readonly audioLanguage: string | null;
  /** Preferred subtitle language, ISO 639-2; `null` = same as the UI language. */
  readonly subtitleLanguage: string | null;
  readonly subtitleMode: SubtitleMode;
  readonly subtitleStyle: SubtitleStyle;
  readonly autoplayNextEpisode: boolean;
  /** Ask "Still watching?" after this many episodes started automatically in a row. */
  readonly stillWatching: StillWatchingSetting;
  /** Play the theme song on detail pages (off by default). */
  readonly themeMusic: boolean;
  /** Soft navigation sounds for the remote's D-pad, OK and Back (on by default). */
  readonly uiSounds: boolean;
  readonly uiSoundVolume: UiSoundVolumeSetting;
  /** Max streaming bitrate in bit/s; `null` = automatic. */
  readonly maxBitrate: number | null;
  /** `system` follows `prefers-reduced-motion`. */
  readonly reduceMotion: ReduceMotionSetting;
  readonly advanced: AdvancedSettings;
}

export const DEFAULT_CODEC_OVERRIDES: CodecOverrideSettings = {
  hevc: 'auto',
  av1: 'auto',
  ac3: 'auto',
  eac3: 'auto',
  dts: 'auto',
  truehd: 'auto',
};

export const DEFAULT_SETTINGS: Settings = {
  language: 'auto',
  audioLanguage: null,
  subtitleLanguage: null,
  subtitleMode: 'forcedOnly',
  subtitleStyle: { size: 'medium', color: 'white', background: 'shadow', position: 'low' },
  autoplayNextEpisode: true,
  stillWatching: 3,
  themeMusic: false,
  uiSounds: true,
  uiSoundVolume: 'medium',
  maxBitrate: null,
  reduceMotion: 'system',
  advanced: {
    dolbyVisionMkv: 'remux',
    codecs: DEFAULT_CODEC_OVERRIDES,
    passthrough: true,
    autoSelectBurnIn: false,
    statsOverlay: false,
    rebufferSeconds: 0,
    uiSoundBackend: 'auto',
  },
};

/** Bitrate presets for the settings screen (bit/s). */
export const BITRATE_PRESETS = [
  120_000_000, 80_000_000, 60_000_000, 40_000_000, 20_000_000, 10_000_000, 4_000_000,
] as const;

/** Choices of the "Buffer after a stall" setting (`0` = off). */
export const REBUFFER_OPTIONS: readonly RebufferSetting[] = [0, 10, 20, 30];

/** Choices of the "Still watching?" setting (`0` = off). */
export const STILL_WATCHING_OPTIONS: readonly StillWatchingSetting[] = [0, 2, 3, 4];

/** Storage key (inside the platform storage, which adds its own prefix). */
export const SETTINGS_STORAGE_KEY = 'cleanfin.settings';
/** Current schema version. Bump it and add a migration when the meaning of stored data changes. */
export const SETTINGS_VERSION = 2;

/**
 * `migrations[n]` turns a version-`n` object into version `n + 1`. Data
 * without a `version` field is treated as version 1. New fields need no
 * migration: missing fields get their default.
 */
export type SettingsMigration = (data: Record<string, unknown>) => Record<string, unknown>;
export const SETTINGS_MIGRATIONS: Readonly<Record<number, SettingsMigration>> = {
  /**
   * v1 → v2: the DTS switch (`advanced.dts: boolean`) became one of the
   * per-codec overrides: `true` → `codecs.dts: 'on'`, otherwise `auto`
   * (webOS reports no DTS by default, so `false` and `auto` behave the same).
   */
  1: (data) => {
    if (!isRecord(data.advanced)) return data;
    const { dts, ...advanced } = data.advanced;
    return {
      ...data,
      advanced: dts === true ? { ...advanced, codecs: { dts: 'on' } } : advanced,
    };
  },
};

/**
 * - `ok`: read as is (or nothing stored).
 * - `repaired`: unreadable data or invalid fields were replaced by defaults.
 * - `migrated`: an older version was upgraded (and is rewritten on the next change).
 * - `newerVersion`: written by a newer Cleanfin: known fields are used, but
 *   nothing is written back, so the newer data survives a downgrade.
 */
export type SettingsStatus = 'ok' | 'repaired' | 'migrated' | 'newerVersion';

export interface ParsedSettings {
  readonly settings: Settings;
  readonly status: SettingsStatus;
}

export interface ParseOptions {
  readonly version?: number;
  readonly migrations?: Readonly<Record<number, SettingsMigration>>;
}

/** Parses the stored JSON. Never throws; anything invalid becomes the default. */
export function parseSettings(raw: string | null, options: ParseOptions = {}): ParsedSettings {
  const version = options.version ?? SETTINGS_VERSION;
  const migrations = options.migrations ?? SETTINGS_MIGRATIONS;
  if (raw === null) return { settings: DEFAULT_SETTINGS, status: 'ok' };

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { settings: DEFAULT_SETTINGS, status: 'repaired' };
  }
  if (!isRecord(data)) return { settings: DEFAULT_SETTINGS, status: 'repaired' };

  const storedVersion = data.version === undefined ? 1 : data.version;
  if (typeof storedVersion !== 'number' || !Number.isInteger(storedVersion) || storedVersion < 1) {
    return { settings: DEFAULT_SETTINGS, status: 'repaired' };
  }
  let body: Record<string, unknown> = isRecord(data.settings) ? data.settings : {};
  let status: SettingsStatus = isRecord(data.settings) ? 'ok' : 'repaired';

  if (storedVersion > version) {
    return { settings: sanitize(body).settings, status: 'newerVersion' };
  }
  for (let v = storedVersion; v < version; v++) {
    const migrate = migrations[v];
    if (!migrate) return { settings: DEFAULT_SETTINGS, status: 'repaired' };
    try {
      body = migrate(body);
    } catch {
      return { settings: DEFAULT_SETTINGS, status: 'repaired' };
    }
    // Lost data ("repaired") is the more important news.
    if (status === 'ok') status = 'migrated';
  }
  const sanitized = sanitize(body);
  if (sanitized.repaired && status === 'ok') status = 'repaired';
  return { settings: sanitized.settings, status };
}

export function serializeSettings(settings: Settings, version = SETTINGS_VERSION): string {
  return JSON.stringify({ version, settings });
}

/**
 * Validates every field on its own; invalid or missing fields keep the value
 * of `fallback` (the defaults when reading storage, the current settings
 * when applying a patch).
 */
export function sanitize(
  input: unknown,
  fallback: Settings = DEFAULT_SETTINGS,
): { settings: Settings; repaired: boolean } {
  const data = isRecord(input) ? input : {};
  let repaired = !isRecord(input);
  const pick = <T>(key: string, previous: T, valid: (v: unknown) => v is T, from = data): T => {
    if (!(key in from)) return previous;
    const value = from[key];
    if (valid(value)) return value;
    repaired = true;
    return previous;
  };
  const section = (from: Record<string, unknown>, key: string): Record<string, unknown> => {
    const value = from[key];
    if (isRecord(value)) return value;
    if (key in from) repaired = true;
    return {};
  };
  const f = fallback;
  const style = section(data, 'subtitleStyle');
  let advanced = section(data, 'advanced');
  // The former „Klassisch" engine is gone: `auto` picks the same path now.
  if (advanced.uiSoundBackend === 'legacy') advanced = { ...advanced, uiSoundBackend: 'auto' };
  const codecs = section(advanced, 'codecs');
  const codecMode = oneOf<CodecOverrideMode>(['auto', 'on', 'off']);
  const codec = (key: CodecOverrideKey): CodecOverrideMode =>
    pick(key, f.advanced.codecs[key], codecMode, codecs);

  const settings: Settings = {
    language: pick('language', f.language, isLanguageSetting),
    audioLanguage: pick('audioLanguage', f.audioLanguage, isLanguageCodeOrNull),
    subtitleLanguage: pick('subtitleLanguage', f.subtitleLanguage, isLanguageCodeOrNull),
    subtitleMode: pick('subtitleMode', f.subtitleMode, oneOf(['off', 'on', 'forcedOnly'])),
    subtitleStyle: {
      size: pick('size', f.subtitleStyle.size, oneOf(['small', 'medium', 'large']), style),
      color: pick('color', f.subtitleStyle.color, oneOf(['white', 'yellow', 'grey']), style),
      background: pick(
        'background',
        f.subtitleStyle.background,
        oneOf(['none', 'shadow', 'box']),
        style,
      ),
      position: pick('position', f.subtitleStyle.position, oneOf(['low', 'middle', 'high']), style),
    },
    autoplayNextEpisode: pick('autoplayNextEpisode', f.autoplayNextEpisode, isBoolean),
    stillWatching: pick('stillWatching', f.stillWatching, isStillWatching),
    themeMusic: pick('themeMusic', f.themeMusic, isBoolean),
    uiSounds: pick('uiSounds', f.uiSounds, isBoolean),
    uiSoundVolume: pick('uiSoundVolume', f.uiSoundVolume, oneOf(['low', 'medium', 'high'])),
    maxBitrate: pick('maxBitrate', f.maxBitrate, isBitrateOrNull),
    reduceMotion: pick('reduceMotion', f.reduceMotion, oneOf(['system', 'on', 'off'])),
    advanced: {
      dolbyVisionMkv: pick(
        'dolbyVisionMkv',
        f.advanced.dolbyVisionMkv,
        oneOf(['remux', 'hdr10Fallback', 'directPlay']),
        advanced,
      ),
      codecs: {
        hevc: codec('hevc'),
        av1: codec('av1'),
        ac3: codec('ac3'),
        eac3: codec('eac3'),
        dts: codec('dts'),
        truehd: codec('truehd'),
      },
      passthrough: pick('passthrough', f.advanced.passthrough, isBoolean, advanced),
      autoSelectBurnIn: pick('autoSelectBurnIn', f.advanced.autoSelectBurnIn, isBoolean, advanced),
      statsOverlay: pick('statsOverlay', f.advanced.statsOverlay, isBoolean, advanced),
      rebufferSeconds: pick('rebufferSeconds', f.advanced.rebufferSeconds, isRebuffer, advanced),
      uiSoundBackend: pick(
        'uiSoundBackend',
        f.advanced.uiSoundBackend,
        oneOf(UI_SOUND_BACKEND_OPTIONS),
        advanced,
      ),
    },
  };
  return { settings, repaired };
}

/** Deep partial for `update()`. */
export interface SettingsPatch extends Partial<Omit<Settings, 'subtitleStyle' | 'advanced'>> {
  readonly subtitleStyle?: Partial<SubtitleStyle>;
  readonly advanced?: Partial<Omit<AdvancedSettings, 'codecs'>> & {
    readonly codecs?: Partial<CodecOverrideSettings>;
  };
}

/** Applies a patch; invalid patch values keep the current value. */
export function applyPatch(current: Settings, patch: SettingsPatch): Settings {
  return sanitize(patch, current).settings;
}

/**
 * The capability switches the platform is created with. They are read once
 * at start (the platform caches its capabilities), so a change needs a
 * restart.
 */
export interface CapabilitySettings {
  /** webOS: report DTS decoding. */
  readonly dts: boolean;
  /** webOS: report AC3/EAC3 passthrough. */
  readonly passthrough: boolean;
  /** Per codec: `true` forced on, `false` forced off; absent = as detected. */
  readonly codecs: Readonly<Partial<Record<CodecOverrideKey, boolean>>>;
}

export function capabilityOverridesFrom(settings: Settings): CapabilitySettings {
  const codecs: Partial<Record<CodecOverrideKey, boolean>> = {};
  for (const key of CODEC_OVERRIDE_KEYS) {
    const mode = settings.advanced.codecs[key];
    if (mode !== 'auto') codecs[key] = mode === 'on';
  }
  return {
    dts: settings.advanced.codecs.dts === 'on',
    passthrough: settings.advanced.passthrough,
    codecs,
  };
}

/** Whether two capability snapshots differ (→ "takes effect after a restart"). */
export function capabilitiesDiffer(a: CapabilitySettings, b: CapabilitySettings): boolean {
  if (a.dts !== b.dts || a.passthrough !== b.passthrough) return true;
  return CODEC_OVERRIDE_KEYS.some((key) => a.codecs[key] !== b.codecs[key]);
}

/** Resolves the reduced-motion setting: `undefined` = follow the system. */
export function reducedMotionPreference(setting: ReduceMotionSetting): boolean | undefined {
  return setting === 'system' ? undefined : setting === 'on';
}

// ---- helpers ---------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function oneOf<T extends string>(values: readonly T[]): (value: unknown) => value is T {
  return (value): value is T =>
    typeof value === 'string' && (values as readonly string[]).includes(value);
}

function isLanguageSetting(value: unknown): value is LanguageSetting {
  return value === 'auto' || isLocale(value);
}

function isLanguageCodeOrNull(value: unknown): value is string | null {
  return (
    value === null || (typeof value === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(value))
  );
}

function isRebuffer(value: unknown): value is RebufferSetting {
  return value === 0 || value === 10 || value === 20 || value === 30;
}

function isStillWatching(value: unknown): value is StillWatchingSetting {
  return value === 0 || value === 2 || value === 3 || value === 4;
}

function isBitrateOrNull(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isFinite(value) && value >= 100_000 && value <= 1e9)
  );
}
