/**
 * Type machinery for the dictionaries. The English dictionary (`en.ts`, `as
 * const`) is the source of truth: message keys, plural keys and placeholder
 * names are derived from it.
 */
import type { en } from './en';

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

/**
 * Plural message: one string per `Intl.PluralRules` category. `other` is
 * required. A dictionary object with an `other` string IS a plural message, so
 * namespaces must never have a key called `other`.
 */
export type PluralForms = { readonly other: string } & Readonly<
  Partial<Record<Exclude<PluralCategory, 'other'>, string>>
>;

export interface DictionaryTree {
  readonly [key: string]: string | PluralForms | DictionaryTree;
}

/** Same shape as the English dictionary, every string widened (for `de` etc.). */
export type Translation<T = typeof en> = {
  readonly [K in keyof T]: T[K] extends string
    ? string
    : T[K] extends { readonly other: string }
      ? PluralForms
      : Translation<T[K]>;
};

/** Like {@link Translation}, but every key optional (runtime input; missing keys fall back to en). */
export type PartialTranslation<T = typeof en> = {
  readonly [K in keyof T]?: T[K] extends string
    ? string
    : T[K] extends { readonly other: string }
      ? PluralForms
      : PartialTranslation<T[K]>;
};

type KeysOf<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends { readonly other: string }
      ? K
      : `${K}.${KeysOf<T[K]>}`;
}[keyof T & string];

/** All message keys, e.g. `'nav.home' | 'home.rows.continueWatching' | …`. */
export type MessageKey = KeysOf<typeof en>;

type ValueAt<T, P extends string> = P extends `${infer H}.${infer R}`
  ? H extends keyof T
    ? ValueAt<T[H], R>
    : never
  : P extends keyof T
    ? T[P]
    : never;

/** The English value of a key (literal string or plural object). */
export type MessageValue<K extends MessageKey> = ValueAt<typeof en, K>;

type Placeholders<S> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | Placeholders<Rest>
  : never;

type Strings<V> = V extends string ? V : V extends PluralForms ? V[keyof V] : never;

/** Keys whose value is a plural object (they require `count`). */
export type PluralKey = {
  [K in MessageKey]: MessageValue<K> extends { readonly other: string } ? K : never;
}[MessageKey];

export type ParamValue = string | number;

type PlaceholderNames<K extends MessageKey> = Placeholders<Strings<MessageValue<K>>>;

/** Interpolation parameters of a key. Plural keys always take `count: number`. */
export type MessageParams<K extends MessageKey> = K extends PluralKey
  ? { readonly count: number } & Readonly<Record<Exclude<PlaceholderNames<K>, 'count'>, ParamValue>>
  : Readonly<Record<PlaceholderNames<K>, ParamValue>>;

/** `t(key)` for keys without placeholders, `t(key, params)` otherwise. */
export type MessageArgs<K extends MessageKey> = K extends PluralKey
  ? [params: MessageParams<K>]
  : [PlaceholderNames<K>] extends [never]
    ? [params?: undefined]
    : [params: MessageParams<K>];
