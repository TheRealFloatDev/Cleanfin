/**
 * Generated stand-in artwork for the preview gallery: poster-like images,
 * textless backdrops and title logos, drawn on canvas, plus their BlurHashes.
 * Preview only — not part of the package API.
 */
import { encode } from 'blurhash';

export interface Title {
  id: string;
  name: string;
  year: number;
  genre: string;
  runtime: string;
  overview: string;
  rating: string;
  palette: [string, string, string];
  motif: 'sun' | 'mountains' | 'rings' | 'bars' | 'wave' | 'orb';
}

export interface Art {
  poster: string;
  posterHash: string;
  backdrop: string;
  backdropHash: string;
  thumb: string;
  thumbHash: string;
  logo: string;
}

export const TITLES: Title[] = [
  {
    id: 'meridian',
    name: 'Meridian',
    year: 2024,
    genre: 'Science Fiction',
    runtime: '2 h 18 min',
    overview:
      'A cartographer charting the far side of a tidally locked world finds a signal that should not exist — and a reason to stay in the dark.',
    rating: 'FSK 12',
    palette: ['#0b1d3a', '#e2763a', '#f6c48a'],
    motif: 'sun',
  },
  {
    id: 'saltwater',
    name: 'Saltwater',
    year: 2023,
    genre: 'Drama',
    runtime: '1 h 52 min',
    overview:
      'Two estranged sisters return to the island they grew up on to sell the family boat, and find the sea has other plans.',
    rating: 'FSK 6',
    palette: ['#05202a', '#1f7a8c', '#bfe3e8'],
    motif: 'wave',
  },
  {
    id: 'northern-light',
    name: 'Northern Light',
    year: 2022,
    genre: 'Thriller',
    runtime: '2 h 04 min',
    overview:
      'Snowed in at a research station above the Arctic Circle, a crew of six starts to suspect the aurora is watching back.',
    rating: 'FSK 16',
    palette: ['#03120f', '#2bb59a', '#b5ffd9'],
    motif: 'mountains',
  },
  {
    id: 'ember',
    name: 'Ember',
    year: 2024,
    genre: 'Action',
    runtime: '1 h 58 min',
    overview: 'A wildfire pilot gets one last season to prove herself.',
    rating: 'FSK 12',
    palette: ['#1a0604', '#d2401e', '#ffb36b'],
    motif: 'orb',
  },
  {
    id: 'glass-harbor',
    name: 'Glass Harbor',
    year: 2021,
    genre: 'Mystery',
    runtime: '6 episodes',
    overview: 'A quiet port town, a missing lighthouse keeper, and forty years of secrets.',
    rating: 'FSK 12',
    palette: ['#0d1420', '#5c7ea8', '#dde8f5'],
    motif: 'bars',
  },
  {
    id: 'parallax',
    name: 'Parallax',
    year: 2025,
    genre: 'Science Fiction',
    runtime: '2 h 31 min',
    overview: 'Every time she blinks, the city moves one street to the left.',
    rating: 'FSK 12',
    palette: ['#150b2e', '#7b4ddb', '#f0c4ff'],
    motif: 'rings',
  },
  {
    id: 'orchard',
    name: 'Orchard',
    year: 2020,
    genre: 'Comedy',
    runtime: '1 h 41 min',
    overview: 'Three generations, one harvest, no patience.',
    rating: 'FSK 0',
    palette: ['#1b1f07', '#8ea63a', '#f2e6a0'],
    motif: 'sun',
  },
  {
    id: 'low-tide',
    name: 'Low Tide',
    year: 2023,
    genre: 'Documentary',
    runtime: '1 h 36 min',
    overview: 'The people who live where the sea leaves twice a day.',
    rating: 'FSK 0',
    palette: ['#0a1416', '#c8a46b', '#f5e9d3'],
    motif: 'wave',
  },
  {
    id: 'halcyon',
    name: 'Halcyon',
    year: 2022,
    genre: 'Romance',
    runtime: '1 h 49 min',
    overview: 'A summer that was supposed to be quiet.',
    rating: 'FSK 6',
    palette: ['#2a0f1c', '#e2738f', '#ffd6c9'],
    motif: 'orb',
  },
  {
    id: 'monolith',
    name: 'Monolith',
    year: 2019,
    genre: 'Horror',
    runtime: '1 h 47 min',
    overview: 'It was not there yesterday.',
    rating: 'FSK 18',
    palette: ['#050505', '#6d6d6d', '#e8e8e8'],
    motif: 'bars',
  },
  {
    id: 'paper-moon',
    name: 'Paper Moon',
    year: 2024,
    genre: 'Animation',
    runtime: '1 h 33 min',
    overview: 'A girl folds a moon out of paper, and it rises.',
    rating: 'FSK 0',
    palette: ['#0c1530', '#f2d16b', '#fff6d8'],
    motif: 'sun',
  },
  {
    id: 'static-bloom',
    name: 'Static Bloom',
    year: 2025,
    genre: 'Drama',
    runtime: '8 episodes',
    overview: 'A pirate radio station, a dying town, one last broadcast.',
    rating: 'FSK 12',
    palette: ['#10141c', '#e05a47', '#9fd3c7'],
    motif: 'rings',
  },
];

// ---- drawing ----------------------------------------------------------------

function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(a)})`;
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: Title,
  seed: string,
): void {
  const r = rng(seed);
  const [dark, mid, light] = t.palette;
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, dark);
  bg.addColorStop(1, rgba(mid, 0.55));
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const s = Math.min(w, h);
  const cx = w * (0.35 + r() * 0.3);
  const cy = h * (0.3 + r() * 0.25);

  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 0.9);
  glow.addColorStop(0, rgba(light, 0.55));
  glow.addColorStop(0.35, rgba(mid, 0.35));
  glow.addColorStop(1, rgba(dark, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  switch (t.motif) {
    case 'sun': {
      const sun = ctx.createLinearGradient(0, cy - s * 0.2, 0, cy + s * 0.2);
      sun.addColorStop(0, light);
      sun.addColorStop(1, mid);
      ctx.fillStyle = sun;
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba(dark, 0.92);
      ctx.fillRect(0, cy + s * 0.06, w, h);
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = rgba(light, 0.12 - i * 0.02);
        ctx.fillRect(
          cx - s * (0.2 - i * 0.03),
          cy + s * (0.1 + i * 0.05),
          s * (0.4 - i * 0.06),
          s * 0.012,
        );
      }
      break;
    }
    case 'mountains': {
      for (let layer = 0; layer < 4; layer++) {
        const base = h * (0.5 + layer * 0.12);
        ctx.fillStyle = layer === 3 ? dark : rgba(dark, 0.45 + layer * 0.17);
        ctx.beginPath();
        ctx.moveTo(0, h);
        let x = 0;
        ctx.lineTo(0, base);
        while (x < w) {
          x += w * (0.08 + r() * 0.12);
          ctx.lineTo(x, base - h * (0.04 + r() * 0.14));
          x += w * (0.06 + r() * 0.1);
          ctx.lineTo(x, base + h * 0.02);
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'rings': {
      ctx.lineWidth = s * 0.012;
      for (let i = 1; i < 9; i++) {
        ctx.strokeStyle = rgba(i % 2 ? light : mid, 0.5 - i * 0.05);
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.06 * i, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'bars': {
      for (let i = 0; i < 7; i++) {
        const bx = w * (0.1 + i * 0.13 + r() * 0.03);
        const bw = w * (0.02 + r() * 0.04);
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, rgba(light, 0));
        g.addColorStop(0.5, rgba(light, 0.12 + r() * 0.3));
        g.addColorStop(1, rgba(light, 0));
        ctx.fillStyle = g;
        ctx.fillRect(bx, 0, bw, h);
      }
      ctx.fillStyle = rgba(dark, 0.95);
      ctx.fillRect(cx - s * 0.08, cy - s * 0.05, s * 0.16, h);
      break;
    }
    case 'wave': {
      for (let layer = 0; layer < 5; layer++) {
        const base = h * (0.52 + layer * 0.1);
        ctx.fillStyle = rgba(layer % 2 ? mid : dark, 0.5 + layer * 0.1);
        ctx.beginPath();
        ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += w / 40) {
          ctx.lineTo(x, base + Math.sin(x / (w * 0.12) + layer * 1.7) * h * 0.025);
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'orb': {
      const orb = ctx.createRadialGradient(cx - s * 0.06, cy - s * 0.06, s * 0.02, cx, cy, s * 0.3);
      orb.addColorStop(0, light);
      orb.addColorStop(0.5, mid);
      orb.addColorStop(1, rgba(dark, 0));
      ctx.fillStyle = orb;
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }

  // Vignette.
  const v = ctx.createRadialGradient(w / 2, h / 2, s * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

const FONT = "Inter, 'SF Pro Display', 'Segoe UI', Roboto, Arial, sans-serif";

function drawPosterText(ctx: CanvasRenderingContext2D, w: number, h: number, t: Title): void {
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.font = `600 ${String(Math.round(w * 0.032))}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText(t.genre.toUpperCase().split('').join(String.fromCharCode(8202)), w / 2, h * 0.08);

  const shade = ctx.createLinearGradient(0, h * 0.6, 0, h);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.6)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, h * 0.6, w, h * 0.4);

  ctx.fillStyle = '#fff';
  const size = Math.round(w * (t.name.length > 10 ? 0.105 : 0.13));
  ctx.font = `800 ${String(size)}px ${FONT}`;
  const words = t.name.toUpperCase().split(' ');
  const lines = words.length > 1 && t.name.length > 9 ? words : [t.name.toUpperCase()];
  lines.forEach((line, i) => {
    ctx.fillText(line, w / 2, h * 0.86 - (lines.length - 1 - i) * size * 1.02);
  });
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = `500 ${String(Math.round(w * 0.028))}px ${FONT}`;
  ctx.fillText(`IN CINEMAS ${String(t.year)}`, w / 2, h * 0.94);
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2d canvas unavailable');
  return [c, ctx];
}

function hashOf(source: HTMLCanvasElement, x: number, y: number): string {
  const w = 32;
  const h = Math.max(1, Math.round((32 * source.height) / source.width));
  const [, ctx] = canvas(w, h);
  ctx.drawImage(source, 0, 0, w, h);
  return encode(ctx.getImageData(0, 0, w, h).data, w, h, x, y);
}

function makeLogo(t: Title): string {
  const [c, ctx] = canvas(560, 160);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 92px ${FONT}`;
  const text = t.name.toUpperCase();
  let size = 92;
  while (ctx.measureText(text).width > 540 && size > 40) {
    size -= 4;
    ctx.font = `800 ${String(size)}px ${FONT}`;
  }
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 12;
  ctx.fillText(text, 0, 130);
  return c.toDataURL('image/png');
}

const cache = new Map<string, Art>();

/** Generates (once) the artwork set of a title. */
export function artFor(t: Title): Art {
  const hit = cache.get(t.id);
  if (hit) return hit;
  const [poster, pctx] = canvas(496, 744);
  drawScene(pctx, 496, 744, t, `${t.id}-p`);
  drawPosterText(pctx, 496, 744, t);
  const [backdrop, bctx] = canvas(1920, 1080);
  drawScene(bctx, 1920, 1080, t, `${t.id}-b`);
  const [thumb, tctx] = canvas(760, 428);
  tctx.drawImage(backdrop, 0, 0, 760, 428);
  const art: Art = {
    poster: poster.toDataURL('image/jpeg', 0.9),
    posterHash: hashOf(poster, 3, 4),
    backdrop: backdrop.toDataURL('image/jpeg', 0.88),
    backdropHash: hashOf(backdrop, 4, 3),
    thumb: thumb.toDataURL('image/jpeg', 0.9),
    thumbHash: hashOf(thumb, 4, 3),
    logo: makeLogo(t),
  };
  cache.set(t.id, art);
  return art;
}
