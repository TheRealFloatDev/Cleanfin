import { createSignal, For, onCleanup, type JSX } from 'solid-js';
import { ButtonView, PillView } from '../components/controls';
import { Badge, GlassSurface } from '../components/misc';
import { IconInfo, IconPlay, IconPlus, IconSearch } from '../icons/icons';
import { Inline } from '../layout/layout';
import { CrossfadeImage } from '../motion/CrossfadeImage';
import { artFor, TITLES, type Title } from './art';
import { clamp, Row, useKeys, pick } from './shared';

type Zone = 'topbar' | 'hero' | 'row0' | 'row1';
const ZONES: Zone[] = ['topbar', 'hero', 'row0', 'row1'];

const NAV = ['Home', 'Filme', 'Serien', 'Suche'];
const HERO_BUTTONS = 3;
const CONTINUE = [TITLES[1], TITLES[4], TITLES[2], TITLES[11], TITLES[6], TITLES[7]].filter(
  (t): t is Title => t !== undefined,
);
const MOVIES = TITLES.slice(0, 12);
const PROGRESS = [0.62, 0.18, 0.85, 0.4, 0.07, 0.5];
const EPISODES = [
  'S1 · E4 · noch 31 Min.',
  'S2 · E1 · noch 48 Min.',
  'Noch 18 Min.',
  'S1 · E7 · noch 22 Min.',
  'Noch 1 Std. 40 Min.',
  'Noch 46 Min.',
];

/** Mock of the Home screen built only from the presentational views. */
export function HomePage(): JSX.Element {
  const initial = location.hash.includes('rows') ? 'row0' : 'hero';
  const [zone, setZone] = createSignal<Zone>(initial);
  const [cols, setCols] = createSignal<Record<Zone, number>>({
    topbar: 0,
    hero: 0,
    row0: location.hash.includes('rows') ? 1 : 0,
    row1: 0,
  });
  const featured = pick(TITLES, 0);
  const [hero, setHero] = createSignal<Title>(initial === 'row0' ? pick(CONTINUE, 1) : featured);

  let heroTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    clearTimeout(heroTimer);
  });

  const itemAt = (z: Zone, col: number): Title | undefined =>
    z === 'row0' ? CONTINUE[col] : z === 'row1' ? MOVIES[col] : undefined;

  /** The hero follows the focused tile after 300 ms of rest (no flicker while scrolling). */
  const scheduleHero = (z: Zone, col: number): void => {
    clearTimeout(heroTimer);
    const next = itemAt(z, col) ?? featured;
    heroTimer = setTimeout(() => setHero(next), 300);
  };

  const count = (z: Zone): number =>
    z === 'topbar'
      ? NAV.length
      : z === 'hero'
        ? HERO_BUTTONS
        : z === 'row0'
          ? CONTINUE.length
          : MOVIES.length;

  const focus = (z: Zone, col: number): void => {
    setZone(z);
    setCols((c) => ({ ...c, [z]: clamp(col, 0, count(z) - 1) }));
    scheduleHero(z, clamp(col, 0, count(z) - 1));
  };

  useKeys((e) => {
    const z = zone();
    const index = ZONES.indexOf(z);
    if (e.key === 'ArrowRight') focus(z, cols()[z] + 1);
    else if (e.key === 'ArrowLeft') focus(z, cols()[z] - 1);
    else if (e.key === 'ArrowDown')
      focus(
        pick(ZONES, Math.min(index + 1, ZONES.length - 1)),
        cols()[pick(ZONES, Math.min(index + 1, ZONES.length - 1))],
      );
    else if (e.key === 'ArrowUp')
      focus(pick(ZONES, Math.max(index - 1, 0)), cols()[pick(ZONES, Math.max(index - 1, 0))]);
    else return;
    e.preventDefault();
  });

  const inRows = (): boolean => zone() === 'row0' || zone() === 'row1';
  const art = (): ReturnType<typeof artFor> => artFor(hero());

  return (
    <div class="pv-home" classList={{ 'is-rows': inRows() }}>
      <div class="pv-home__backdrop">
        <CrossfadeImage src={art().backdrop} position="70% 35%" />
      </div>
      <div class="pv-home__scrim-left" />
      <div class="pv-home__scrim-bottom" />
      <div class="pv-home__scrim-rows" />

      <div class="pv-topbar">
        <GlassSurface blur tone="regular" radius="pill" class="pv-topbar__glass">
          <Inline gap={1} align="center">
            <For each={NAV}>
              {(label, i) => (
                <PillView
                  label={label}
                  icon={label === 'Suche' ? IconSearch : undefined}
                  selected={i() === 0}
                  focused={zone() === 'topbar' && cols().topbar === i()}
                  onMouseEnter={() => {
                    focus('topbar', i());
                  }}
                />
              )}
            </For>
          </Inline>
        </GlassSurface>
      </div>

      <div class="pv-home__content">
        <div class="pv-hero">
          <img class="pv-hero__logo" src={art().logo} alt={hero().name} />
          <Inline gap={4} align="center" class="pv-hero__meta">
            <span class="cf-type-callout cf-text-secondary">
              {hero().genre} · {hero().year} · {hero().runtime}
            </span>
            <Inline gap={2} align="center">
              <Badge>4K</Badge>
              <Badge>Dolby Vision</Badge>
              <Badge>Atmos</Badge>
              <Badge variant="filled">{hero().rating}</Badge>
            </Inline>
          </Inline>
          <p class="pv-hero__overview cf-type-body cf-text-secondary cf-clamp-2">
            {hero().overview}
          </p>
          <Inline gap={4} align="center" class="pv-hero__actions">
            <ButtonView
              label="Abspielen"
              icon={IconPlay}
              focused={zone() === 'hero' && cols().hero === 0}
              onMouseEnter={() => {
                focus('hero', 0);
              }}
            />
            <ButtonView
              label="Meine Liste"
              icon={IconPlus}
              variant="secondary"
              focused={zone() === 'hero' && cols().hero === 1}
              onMouseEnter={() => {
                focus('hero', 1);
              }}
            />
            <ButtonView
              icon={IconInfo}
              ariaLabel="Details"
              variant="secondary"
              focused={zone() === 'hero' && cols().hero === 2}
              onMouseEnter={() => {
                focus('hero', 2);
              }}
            />
          </Inline>
        </div>

        <Row
          title="Weiterschauen"
          kind="landscape"
          items={CONTINUE}
          focused={zone() === 'row0' ? cols().row0 : null}
          column={cols().row0}
          progress={(_, i) => PROGRESS[i] ?? 0}
          subtitle={(_, i) => EPISODES[i] ?? ''}
          onHover={(i) => {
            focus('row0', i);
          }}
        />
        <Row
          title="Filme"
          kind="poster"
          items={MOVIES}
          focused={zone() === 'row1' ? cols().row1 : null}
          column={cols().row1}
          onHover={(i) => {
            focus('row1', i);
          }}
        />
      </div>
    </div>
  );
}
