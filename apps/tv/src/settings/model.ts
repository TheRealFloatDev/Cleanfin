/**
 * Per-device settings: shape, defaults, tolerant parsing and migrations.
 * Pure functions, no Solid – the reactive store lives in `store.ts`.
 */
import type { Locale } from '../i18n';
import { isLocale } from '../i18n';

export type LanguageSetting = 'auto' | Locale;
export type SubtitleMode = 'off' | 'on' | 'forcedOnly';
export type SubtitleSize = 'small' | 'medium' | 'large';
export type SubtitleBackground = 'none' | 'shadow' | 'box';
export type ReduceMotionSetting = 'system' | 'on' | 'off';
/** Same values as `DolbyVisionMkvStrategy` in `@cleanfin/core`. */
export type DolbyVisionMkvSetting = 'remux' | 'hdr10Fallback' | 'directPlay';

export interface SubtitleStyle {
  readonly size: SubtitleSize;
  readonly background: SubtitleBackground;
}

export interface AdvancedSettings {
  /** How Dolby Vision in MKV is played (device-profile option). */
  readonly dolbyVisionMkv: DolbyVisionMkvSetting;
  /** Report DTS decoding (webOS capability override). Restart required. */
  readonly dts: boolean;
  /** Report AC3/EAC3 passthrough (webOS capability override). Restart required. */
  readonly passthrough: boolean;
  /** Show the playback stats overlay in the player. */
  readonly statsOverlay: boolean;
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
  /** Play the series theme song on detail pages (off by default). */
  readonly themeMusic: boolean;
  /** Max streaming bitrate in bit/s; `null` = automatic. */
  readonly maxBitrate: number | null;
  /** `system` follows `prefers-reduced-motion`. */
  readonly reduceMotion: ReduceMotionSetting;
  readonly advanced: AdvancedSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'auto',
  audioLanguage: null,
  subtitleLanguage: null,
  subtitleMode: 'forcedOnly',
  subtitleStyle: { size: 'medium', background: 'shadow' },
  autoplayNextEpisode: true,
  themeMusic: false,
  maxBitrate: null,
  reduceMotion: 'system',
  advanced: {
    dolbyVisionMkv: 'remux',
    dts: false,
    passthrough: true,
    statsOverlay: false,
  },
};

/** Bitrate presets for the settings screen (bit/s). */
export const BITRATE_PRESETS = [
  120_000_000, 80_000_000, 60_000_000, 40_000_000, 20_000_000, 10_000_000, 4_000_000,
] as const;

/** Storage key (inside the platform storage, which adds its own prefix). */
export const SETTINGS_STORAGE_KEY = 'cleanfin.settings';
/** Current schema version. Bump it and add a migration when the shape changes. */
export const SETTINGS_VERSION = 1;

/**
 * `migrations[n]` turns a version-`n` object into version `n + 1`. Version 1
 * is the first schema, so there is nothing to migrate yet. Data without a
 * `version` field is treated as version 1.
 */
export type SettingsMigration = (data: Record<string, unknown>) => Record<string, unknown>;
export const SETTINGS_MIGRATIONS: Readonly<Record<number, SettingsMigration>> = {};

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
    status = 'migrated';
  }
  const sanitized = sanitize(body);
  if (sanitized.repaired && status === 'ok') status = 'repaired';
  return { settings: sanitized.settings, status };
}

export function serializeSettings(settings: Settings, version = SETTINGS_VERSION): string {
  return JSON.stringify({ version, settings });
}

/** Validates every field on its own; invalid or missing fields get their default. */
export function sanitize(input: unknown): { settings: Settings; repaired: boolean } {
  const data = isRecord(input) ? input : {};
  let repaired = !isRecord(input);
  const pick = <T>(key: string, fallback: T, valid: (v: unknown) => v is T, from = data): T => {
    if (!(key in from)) return fallback;
    const value = from[key];
    if (valid(value)) return value;
    repaired = true;
    return fallback;
  };
  const d = DEFAULT_SETTINGS;
  const style = isRecord(data.subtitleStyle) ? data.subtitleStyle : {};
  if ('subtitleStyle' in data && !isRecord(data.subtitleStyle)) repaired = true;
  const advanced = isRecord(data.advanced) ? data.advanced : {};
  if ('advanced' in data && !isRecord(data.advanced)) repaired = true;

  const settings: Settings = {
    language: pick('language', d.language, isLanguageSetting),
    audioLanguage: pick('audioLanguage', d.audioLanguage, isLanguageCodeOrNull),
    subtitleLanguage: pick('subtitleLanguage', d.subtitleLanguage, isLanguageCodeOrNull),
    subtitleMode: pick('subtitleMode', d.subtitleMode, oneOf(['off', 'on', 'forcedOnly'])),
    subtitleStyle: {
      size: pick('size', d.subtitleStyle.size, oneOf(['small', 'medium', 'large']), style),
      background: pick(
        'background',
        d.subtitleStyle.background,
        oneOf(['none', 'shadow', 'box']),
        style,
      ),
    },
    autoplayNextEpisode: pick('autoplayNextEpisode', d.autoplayNextEpisode, isBoolean),
    themeMusic: pick('themeMusic', d.themeMusic, isBoolean),
    maxBitrate: pick('maxBitrate', d.maxBitrate, isBitrateOrNull),
    reduceMotion: pick('reduceMotion', d.reduceMotion, oneOf(['system', 'on', 'off'])),
    advanced: {
      dolbyVisionMkv: pick(
        'dolbyVisionMkv',
        d.advanced.dolbyVisionMkv,
        oneOf(['remux', 'hdr10Fallback', 'directPlay']),
        advanced,
      ),
      dts: pick('dts', d.advanced.dts, isBoolean, advanced),
      passthrough: pick('passthrough', d.advanced.passthrough, isBoolean, advanced),
      statsOverlay: pick('statsOverlay', d.advanced.statsOverlay, isBoolean, advanced),
    },
  };
  return { settings, repaired };
}

/** Deep partial for `update()`. */
export interface SettingsPatch extends Partial<Omit<Settings, 'subtitleStyle' | 'advanced'>> {
  readonly subtitleStyle?: Partial<SubtitleStyle>;
  readonly advanced?: Partial<AdvancedSettings>;
}

/** Applies a patch; the result is sanitized (invalid patch values keep the old value). */
export function applyPatch(current: Settings, patch: SettingsPatch): Settings {
  const merged = {
    ...current,
    ...patch,
    subtitleStyle: { ...current.subtitleStyle, ...patch.subtitleStyle },
    advanced: { ...current.advanced, ...patch.advanced },
  };
  // Sanitize against the *current* values as fallback, not the defaults.
  const { settings } = sanitize(merged);
  return mergeValid(current, merged, settings);
}

/** Webos capability overrides derived from the advanced settings. */
export function capabilityOverridesFrom(settings: Settings): {
  dts: boolean;
  passthrough: boolean;
} {
  return { dts: settings.advanced.dts, passthrough: settings.advanced.passthrough };
}

/** Resolves the reduced-motion setting: `undefined` = follow the system. */
export function reducedMotionPreference(setting: ReduceMotionSetting): boolean | undefined {
  return setting === 'system' ? undefined : setting === 'on';
}

// ---- helpers ---------------------------------------------------------------

function mergeValid(current: Settings, merged: Record<string, unknown>, sane: Settings): Settings {
  // `sanitize` replaced invalid values with defaults; restore the current value instead.
  const fix = <T>(candidate: unknown, sanitized: T, previous: T): T =>
    Object.is(candidate, sanitized) ? sanitized : previous;
  const style = merged.subtitleStyle as Record<string, unknown>;
  const advanced = merged.advanced as Record<string, unknown>;
  return {
    language: fix(merged.language, sane.language, current.language),
    audioLanguage: fix(merged.audioLanguage, sane.audioLanguage, current.audioLanguage),
    subtitleLanguage: fix(merged.subtitleLanguage, sane.subtitleLanguage, current.subtitleLanguage),
    subtitleMode: fix(merged.subtitleMode, sane.subtitleMode, current.subtitleMode),
    subtitleStyle: {
      size: fix(style.size, sane.subtitleStyle.size, current.subtitleStyle.size),
      background: fix(
        style.background,
        sane.subtitleStyle.background,
        current.subtitleStyle.background,
      ),
    },
    autoplayNextEpisode: fix(
      merged.autoplayNextEpisode,
      sane.autoplayNextEpisode,
      current.autoplayNextEpisode,
    ),
    themeMusic: fix(merged.themeMusic, sane.themeMusic, current.themeMusic),
    maxBitrate: fix(merged.maxBitrate, sane.maxBitrate, current.maxBitrate),
    reduceMotion: fix(merged.reduceMotion, sane.reduceMotion, current.reduceMotion),
    advanced: {
      dolbyVisionMkv: fix(
        advanced.dolbyVisionMkv,
        sane.advanced.dolbyVisionMkv,
        current.advanced.dolbyVisionMkv,
      ),
      dts: fix(advanced.dts, sane.advanced.dts, current.advanced.dts),
      passthrough: fix(
        advanced.passthrough,
        sane.advanced.passthrough,
        current.advanced.passthrough,
      ),
      statsOverlay: fix(
        advanced.statsOverlay,
        sane.advanced.statsOverlay,
        current.advanced.statsOverlay,
      ),
    },
  };
}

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

function isBitrateOrNull(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isFinite(value) && value >= 100_000 && value <= 1e9)
  );
}
