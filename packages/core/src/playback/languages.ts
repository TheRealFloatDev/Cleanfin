// Language code normalisation for track matching. Jellyfin reports stream
// languages as ISO 639-2 (mostly the bibliographic "B" codes: ger, fre, dut),
// users and platforms tend to use ISO 639-1 (de, fr) or BCP 47 (de-DE).

/** ISO 639-1 → ISO 639-2/T for the languages commonly found in media files. */
const ISO1_TO_ISO2: Readonly<Record<string, string>> = {
  ar: 'ara',
  bg: 'bul',
  bn: 'ben',
  ca: 'cat',
  cs: 'ces',
  cy: 'cym',
  da: 'dan',
  de: 'deu',
  el: 'ell',
  en: 'eng',
  es: 'spa',
  et: 'est',
  eu: 'eus',
  fa: 'fas',
  fi: 'fin',
  fil: 'fil',
  fr: 'fra',
  ga: 'gle',
  gl: 'glg',
  he: 'heb',
  hi: 'hin',
  hr: 'hrv',
  hu: 'hun',
  hy: 'hye',
  id: 'ind',
  is: 'isl',
  it: 'ita',
  ja: 'jpn',
  ka: 'kat',
  kk: 'kaz',
  ko: 'kor',
  lt: 'lit',
  lv: 'lav',
  mk: 'mkd',
  ms: 'msa',
  mt: 'mlt',
  nb: 'nob',
  nl: 'nld',
  nn: 'nno',
  no: 'nor',
  pl: 'pol',
  pt: 'por',
  ro: 'ron',
  ru: 'rus',
  sk: 'slk',
  sl: 'slv',
  sq: 'sqi',
  sr: 'srp',
  sv: 'swe',
  ta: 'tam',
  te: 'tel',
  th: 'tha',
  tl: 'tgl',
  tr: 'tur',
  uk: 'ukr',
  ur: 'urd',
  vi: 'vie',
  zh: 'zho',
};

/** ISO 639-2/B → ISO 639-2/T (where they differ). */
const BIBLIOGRAPHIC_TO_TERMINOLOGY: Readonly<Record<string, string>> = {
  alb: 'sqi',
  arm: 'hye',
  baq: 'eus',
  bur: 'mya',
  chi: 'zho',
  cze: 'ces',
  dut: 'nld',
  fre: 'fra',
  geo: 'kat',
  ger: 'deu',
  gre: 'ell',
  ice: 'isl',
  mac: 'mkd',
  mao: 'mri',
  may: 'msa',
  per: 'fas',
  rum: 'ron',
  slo: 'slk',
  tib: 'bod',
  wel: 'cym',
};

/** Codes that mean "no / unknown language". */
const UNDETERMINED = new Set(['und', 'unk', 'mis', 'mul', 'zxx', 'xx', '']);

/**
 * Normalises a language code to ISO 639-2/T (`de`, `de-DE`, `ger`, `deu` →
 * `deu`); unknown codes are lower-cased as they are. `undefined` for empty or
 * "undetermined" codes (`und`, …).
 */
export function normalizeLanguage(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  const base = code.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  if (UNDETERMINED.has(base)) return undefined;
  if (base === 'pob') return 'por'; // Jellyfin's code for Brazilian Portuguese
  return ISO1_TO_ISO2[base] ?? BIBLIOGRAPHIC_TO_TERMINOLOGY[base] ?? base;
}

/** Whether two language codes denote the same language (both must be known). */
export function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalizeLanguage(a);
  return x !== undefined && x === normalizeLanguage(b);
}
