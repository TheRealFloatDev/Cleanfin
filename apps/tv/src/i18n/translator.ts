import { de } from './de';
import { en } from './en';
import type {
  DictionaryTree,
  MessageArgs,
  MessageKey,
  ParamValue,
  PartialTranslation,
  PluralCategory,
  PluralForms,
} from './types';

/** Languages with a dictionary. The first one is the fallback. */
export const LOCALES = ['en', 'de'] as const;
export type Locale = (typeof LOCALES)[number];
export const FALLBACK_LOCALE: Locale = 'en';

/** Dictionaries bundled with the app (no lazy loading: one classic bundle). */
export const DICTIONARIES: Readonly<Record<Locale, PartialTranslation>> = { en, de };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Picks the UI language: an explicit setting wins; otherwise the first
 * supported entry of the browser languages (`de-AT` → `de`); otherwise `en`.
 */
export function resolveLocale(
  setting: Locale | 'auto' | null | undefined,
  languages: readonly string[] = browserLanguages(),
): Locale {
  if (isLocale(setting)) return setting;
  for (const language of languages) {
    const base = language.toLowerCase().split(/[-_]/)[0];
    if (isLocale(base)) return base;
  }
  return FALLBACK_LOCALE;
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  const list = (navigator as { languages?: readonly string[] }).languages;
  if (list && list.length > 0) return list;
  return navigator.language ? [navigator.language] : [];
}

/** Non-reactive translator for one locale. {@link createI18n} wraps it reactively. */
export interface Translator {
  readonly locale: Locale;
  t<K extends MessageKey>(key: K, ...args: MessageArgs<K>): string;
  /** Whether the key exists in this locale or the fallback. */
  has(key: string): boolean;
  formatNumber(value: number, options?: Intl.NumberFormatOptions): string;
  /** Runtime: `2 h 18 min`, `45 min`, `2 h`, `< 1 min`. Seconds are rounded to minutes. */
  formatDuration(seconds: number): string;
  /** `1 h 5 min left`. */
  formatRemaining(seconds: number): string;
  /** Player clock: `1:02:03`, `2:03` (negative values are clamped to 0). */
  formatClock(seconds: number): string;
  /** Time of day in the locale's style: `21:45`, `9:45 PM`. */
  formatTime(date: Date | number): string;
  /** `Ends at 21:45` for something that ends in `remainingSeconds`. */
  formatEndsAt(remainingSeconds: number, now?: number): string;
  /** Date: `short` 06.12.2026 / 12/6/2026, `medium` 6 Dec 2026, `long` 6 December 2026. */
  formatDate(date: Date | number, style?: 'short' | 'medium' | 'long'): string;
}

export interface TranslatorOptions {
  /** Dictionaries to use (tests). Default {@link DICTIONARIES}. */
  readonly dictionaries?: Readonly<Partial<Record<Locale, PartialTranslation>>>;
  /** Called once per missing key (development aid). */
  readonly onMissing?: (key: string, locale: Locale) => void;
}

const PLACEHOLDER = /\{(\w+)\}/g;

export function createTranslator(locale: Locale, options: TranslatorOptions = {}): Translator {
  const dictionaries = options.dictionaries ?? DICTIONARIES;
  const primary = dictionaries[locale] as DictionaryTree | undefined;
  const fallback = dictionaries[FALLBACK_LOCALE] as DictionaryTree | undefined;
  const cache = new Map<string, string | PluralForms | undefined>();
  const reported = new Set<string>();
  const plurals = new Intl.PluralRules(locale);
  const numbers = new Intl.NumberFormat(locale);
  const timeFormat = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
  const dateFormats = {
    short: new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' }),
    medium: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }),
    long: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric' }),
  };

  const lookup = (key: string): string | PluralForms | undefined => {
    if (cache.has(key)) return cache.get(key);
    const value = resolve(primary, key) ?? resolve(fallback, key);
    cache.set(key, value);
    return value;
  };

  const format = (template: string, params: Readonly<Record<string, ParamValue>> | undefined) =>
    params
      ? template.replace(PLACEHOLDER, (match, name: string) => {
          const value = params[name];
          if (value === undefined) return match;
          return typeof value === 'number' ? numbers.format(value) : value;
        })
      : template;

  const translate = (key: string, params?: Readonly<Record<string, ParamValue>>): string => {
    const value = lookup(key);
    if (value === undefined) {
      if (!reported.has(key)) {
        reported.add(key);
        options.onMissing?.(key, locale);
      }
      return key;
    }
    if (typeof value === 'string') return format(value, params);
    const count = params?.count;
    const category: PluralCategory = typeof count === 'number' ? plurals.select(count) : 'other';
    return format(value[category] ?? value.other, params);
  };

  const t = <K extends MessageKey>(key: K, ...args: MessageArgs<K>): string =>
    translate(key, args[0]);

  const formatDuration = (seconds: number): string => {
    const totalMinutes = Math.round(Math.max(0, seconds) / 60);
    if (totalMinutes < 1) return t('time.lessThanMinute');
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return t('time.minutes', { minutes });
    if (minutes === 0) return t('time.hours', { hours });
    return t('time.hoursMinutes', { hours, minutes });
  };

  return {
    locale,
    t,
    has: (key) => lookup(key) !== undefined,
    formatNumber: (value, numberOptions) =>
      numberOptions
        ? new Intl.NumberFormat(locale, numberOptions).format(value)
        : numbers.format(value),
    formatDuration,
    formatRemaining: (seconds) => t('time.remaining', { duration: formatDuration(seconds) }),
    formatClock: (seconds) => {
      const total = Math.max(0, Math.floor(seconds));
      const h = Math.floor(total / 3600);
      const m = Math.floor((total % 3600) / 60);
      const s = total % 60;
      const mm = h > 0 ? pad(m) : String(m);
      return h > 0 ? `${h}:${mm}:${pad(s)}` : `${mm}:${pad(s)}`;
    },
    formatTime: (date) => timeFormat.format(date),
    formatEndsAt: (remainingSeconds, now = Date.now()) =>
      t('time.endsAt', {
        time: timeFormat.format(now + Math.max(0, remainingSeconds) * 1000),
      }),
    formatDate: (date, style = 'medium') => dateFormats[style].format(date),
  };
}

function resolve(tree: DictionaryTree | undefined, key: string): string | PluralForms | undefined {
  let node: string | PluralForms | DictionaryTree | undefined = tree;
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string' || isPlural(node)) return undefined;
    node = Object.prototype.hasOwnProperty.call(node, part) ? node[part] : undefined;
  }
  if (node === undefined || typeof node === 'string' || isPlural(node)) return node;
  return undefined;
}

function isPlural(node: PluralForms | DictionaryTree): node is PluralForms {
  return typeof (node as { other?: unknown }).other === 'string';
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
