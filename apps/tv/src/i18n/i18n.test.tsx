import { createRoot, createSignal } from 'solid-js';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createI18n } from './context';
import { de } from './de';
import { en } from './en';
import { createTranslator, resolveLocale, type Locale } from './translator';
import type {
  MessageKey,
  MessageParams,
  PartialTranslation,
  PluralKey,
  Translation,
} from './types';

describe('resolveLocale', () => {
  it('prefers the explicit setting', () => {
    expect(resolveLocale('de', ['en-US'])).toBe('de');
    expect(resolveLocale('en', ['de-DE'])).toBe('en');
  });

  it('follows the browser languages on auto, by base language', () => {
    expect(resolveLocale('auto', ['de-AT', 'en'])).toBe('de');
    expect(resolveLocale('auto', ['fr-FR', 'de'])).toBe('de');
    expect(resolveLocale(null, ['en_GB'])).toBe('en');
  });

  it('falls back to English', () => {
    expect(resolveLocale('auto', ['fr-FR', 'ja'])).toBe('en');
    expect(resolveLocale('auto', [])).toBe('en');
  });
});

describe('translator', () => {
  it('translates and interpolates (numbers in the locale format)', () => {
    const en_ = createTranslator('en');
    const de_ = createTranslator('de');
    expect(en_.t('nav.movies')).toBe('Movies');
    expect(de_.t('nav.movies')).toBe('Filme');
    expect(en_.t('home.rows.latestIn', { library: 'Movies' })).toBe('New in Movies');
    expect(de_.t('settings.bitrateMbps', { value: 1234.5 })).toBe('1.234,5 Mbit/s');
  });

  it('picks plural forms with Intl.PluralRules', () => {
    const en_ = createTranslator('en');
    const de_ = createTranslator('de');
    expect(en_.t('details.episodes', { count: 1 })).toBe('1 episode');
    expect(en_.t('details.episodes', { count: 0 })).toBe('0 episodes');
    expect(en_.t('details.episodes', { count: 12 })).toBe('12 episodes');
    expect(de_.t('details.seasonCount', { count: 1 })).toBe('1 Staffel');
    expect(de_.t('details.seasonCount', { count: 3 })).toBe('3 Staffeln');
  });

  it('falls back to English for keys missing in a language, then to the key', () => {
    const onMissing = vi.fn();
    const partialDe: PartialTranslation = { nav: { home: 'Start' } };
    const t = createTranslator('de', { dictionaries: { en, de: partialDe }, onMissing });
    expect(t.t('nav.home')).toBe('Start');
    expect(t.t('nav.movies')).toBe('Movies');
    expect(t.has('nav.movies')).toBe(true);
    expect(t.has('nav.nothing')).toBe(false);
    // Unknown key (e.g. from a typo cast away): the key itself, reported once.
    const unknown = 'nav.nothing' as MessageKey;
    expect(t.t(unknown as 'nav.home')).toBe('nav.nothing');
    expect(t.t(unknown as 'nav.home')).toBe('nav.nothing');
    expect(onMissing).toHaveBeenCalledTimes(1);
    expect(onMissing).toHaveBeenCalledWith('nav.nothing', 'de');
  });

  it('does not treat namespaces or prototype keys as messages', () => {
    const t = createTranslator('en');
    expect(t.t('nav' as 'nav.home')).toBe('nav');
    expect(t.t('nav.toString' as 'nav.home')).toBe('nav.toString');
  });

  it('formats runtimes', () => {
    const en_ = createTranslator('en');
    const de_ = createTranslator('de');
    expect(en_.formatDuration(2 * 3600 + 18 * 60)).toBe('2 h 18 min');
    expect(en_.formatDuration(45 * 60 + 20)).toBe('45 min');
    expect(en_.formatDuration(2 * 3600 + 10)).toBe('2 h');
    expect(en_.formatDuration(20)).toBe('< 1 min');
    expect(de_.formatDuration(2 * 3600 + 18 * 60)).toBe('2 Std. 18 Min.');
    expect(en_.formatRemaining(65 * 60)).toBe('1 h 5 min left');
    expect(de_.formatRemaining(65 * 60)).toBe('Noch 1 Std. 5 Min.');
  });

  it('formats the player clock', () => {
    const t = createTranslator('en');
    expect(t.formatClock(0)).toBe('0:00');
    expect(t.formatClock(123)).toBe('2:03');
    expect(t.formatClock(3723)).toBe('1:02:03');
    expect(t.formatClock(-5)).toBe('0:00');
  });

  it('formats dates and end times in the locale style', () => {
    const date = new Date(2026, 11, 6, 21, 45);
    const en_ = createTranslator('en');
    const de_ = createTranslator('de');
    expect(de_.formatDate(date, 'long')).toBe('6. Dezember 2026');
    expect(en_.formatDate(date, 'long')).toBe('December 6, 2026');
    expect(de_.formatTime(date)).toBe('21:45');
    expect(de_.formatEndsAt(30 * 60, date.getTime())).toBe('Endet um 22:15');
    expect(en_.formatEndsAt(30 * 60, date.getTime())).toMatch(/^Ends at 10:15\sPM$/);
  });
});

describe('createI18n', () => {
  it('switches language reactively', () => {
    createRoot((dispose) => {
      const [locale, setLocale] = createSignal<Locale>('en');
      const i18n = createI18n(locale);
      expect(i18n.t('nav.shows')).toBe('TV Shows');
      setLocale('de');
      expect(i18n.t('nav.shows')).toBe('Serien');
      expect(i18n.locale()).toBe('de');
      dispose();
    });
  });
});

describe('dictionary types', () => {
  it('derives keys, plural keys and params from the English dictionary', () => {
    expectTypeOf<'nav.home'>().toExtend<MessageKey>();
    expectTypeOf<'home.rows.latestIn'>().toExtend<MessageKey>();
    expectTypeOf<'details.episodes'>().toExtend<PluralKey>();
    expectTypeOf<'nav.home'>().not.toExtend<PluralKey>();
    expectTypeOf<MessageParams<'home.rows.latestIn'>>().toEqualTypeOf<
      Readonly<Record<'library', string | number>>
    >();
    expectTypeOf<MessageParams<'details.episodes'>>().toExtend<{ readonly count: number }>();
    expectTypeOf(de).toEqualTypeOf<Translation>();

    const t = createTranslator('en');
    // @ts-expect-error unknown key
    t.t('nav.nothing');
    // @ts-expect-error missing params
    t.t('home.rows.latestIn');
    // @ts-expect-error wrong param name
    t.t('home.rows.latestIn', { name: 'x' });
    // @ts-expect-error plural keys need a count
    t.t('details.episodes');
    // @ts-expect-error no params for a plain key
    t.t('nav.home', { x: 1 });
  });

  it('has the same keys in every dictionary', () => {
    const keys = (tree: object, prefix = ''): string[] =>
      Object.entries(tree).flatMap(([k, v]) =>
        typeof v === 'string' || (typeof v === 'object' && v !== null && 'other' in v)
          ? [`${prefix}${k}`]
          : keys(v as object, `${prefix}${k}.`),
      );
    expect(keys(de).sort()).toEqual(keys(en).sort());
  });
});
