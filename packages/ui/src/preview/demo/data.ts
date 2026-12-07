/** Generated catalogue for the interactive demo (preview only). */
import { artFor, TITLES, type Art, type Title } from '../art';

export interface DemoItem {
  id: string;
  name: string;
  title: Title;
  subtitle: string;
  progress: number;
  watched: boolean;
}

export interface DemoRail {
  key: string;
  title: string;
  kind: 'poster' | 'landscape';
  items: DemoItem[];
}

const pickTitle = (i: number): Title => {
  const title = TITLES[((i % TITLES.length) + TITLES.length) % TITLES.length];
  if (!title) throw new Error('no demo titles');
  return title;
};

export function art(item: DemoItem): Art {
  return artFor(item.title);
}

function makeItems(seed: number, n: number, landscape: boolean): DemoItem[] {
  return Array.from({ length: n }, (_, k) => {
    const title = pickTitle(k * 7 + seed * 5 + Math.floor(k / TITLES.length) * 5);
    const part = Math.floor(k / TITLES.length);
    const name = part === 0 ? title.name : `${title.name} ${String(part + 1)}`;
    return {
      id: `${String(seed)}-${String(k)}`,
      name,
      title,
      subtitle: landscape
        ? `S${String((k % 4) + 1)} · E${String((k % 9) + 1)} · noch ${String(12 + ((k * 13) % 40))} Min.`
        : `${String(title.year)} · ${title.genre}`,
      progress: landscape ? ((k * 37 + seed * 11) % 90) / 100 + 0.05 : 0,
      watched: !landscape && (k * 3 + seed) % 7 === 0,
    };
  });
}

const RAIL_DEFS: [string, 'poster' | 'landscape', number][] = [
  ['Weiterschauen', 'landscape', 64],
  ['Meine Liste', 'poster', 72],
  ['Neu in Filme', 'poster', 96],
  ['Als Nächstes', 'landscape', 60],
  ['Neu in Serien', 'poster', 80],
  ['Science Fiction', 'poster', 120],
  ['Dokumentationen', 'landscape', 66],
  ['Ausgezeichnet', 'poster', 90],
  ['Komödien', 'poster', 75],
  ['Sammlungen', 'landscape', 62],
];

export const RAILS: DemoRail[] = RAIL_DEFS.map(([title, kind, n], i) => ({
  key: `rail-${String(i)}`,
  title,
  kind,
  items: makeItems(i + 1, n, kind === 'landscape'),
}));

/** Featured title of the hero at the top. */
export const FEATURED: DemoItem = {
  id: 'featured',
  name: TITLES[0]?.name ?? 'Meridian',
  title: pickTitle(0),
  subtitle: '',
  progress: 0,
  watched: false,
};

/** Library of `total` movies, loaded page by page (simulated latency). */
export function libraryPage(offset: number, size: number, total: number): DemoItem[] {
  const n = Math.max(0, Math.min(size, total - offset));
  return makeItems(99, offset + n, false)
    .slice(offset)
    .map((item, k) => ({ ...item, id: `lib-${String(offset + k)}` }));
}
