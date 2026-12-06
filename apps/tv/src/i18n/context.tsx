import {
  createContext,
  createEffect,
  createMemo,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import {
  createTranslator,
  type Locale,
  type Translator,
  type TranslatorOptions,
} from './translator';

/**
 * Reactive i18n: every method reads the current locale, so JSX like
 * `{t('nav.home')}` updates when the language setting changes.
 */
export type I18n = Omit<Translator, 'locale'> & { readonly locale: Accessor<Locale> };

/** Creates the reactive i18n object for a locale accessor (call inside an owner). */
export function createI18n(locale: Accessor<Locale>, options: TranslatorOptions = {}): I18n {
  const translator = createMemo(() => createTranslator(locale(), options));
  return {
    locale: () => translator().locale,
    t: (key, ...args) => translator().t(key, ...args),
    has: (key) => translator().has(key),
    formatNumber: (value, numberOptions) => translator().formatNumber(value, numberOptions),
    formatDuration: (seconds) => translator().formatDuration(seconds),
    formatRemaining: (seconds) => translator().formatRemaining(seconds),
    formatClock: (seconds) => translator().formatClock(seconds),
    formatTime: (date) => translator().formatTime(date),
    formatEndsAt: (remaining, now) => translator().formatEndsAt(remaining, now),
    formatDate: (date, style) => translator().formatDate(date, style),
  };
}

const I18nContext = createContext<I18n>();

export function I18nProvider(props: {
  locale: Accessor<Locale>;
  options?: TranslatorOptions;
  children?: JSX.Element;
}): JSX.Element {
  // eslint-disable-next-line solid/reactivity -- the accessor itself is passed on
  const i18n = createI18n(props.locale, props.options);
  createEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.lang = i18n.locale();
  });
  return <I18nContext.Provider value={i18n}>{props.children}</I18nContext.Provider>;
}

/** The app's i18n. `const { t, formatDuration } = useI18n();` */
export function useI18n(): I18n {
  const i18n = useContext(I18nContext);
  if (!i18n) throw new Error('useI18n: missing <I18nProvider>');
  return i18n;
}
