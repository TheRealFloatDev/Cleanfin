import { createSignal, For, type JSX } from 'solid-js';
import { LandscapeCardView, PosterCardView } from '../components/cards';
import { ButtonView, PillView } from '../components/controls';
import { Badge, GlassSurface, Skeleton, Spinner } from '../components/misc';
import { ProgressBar } from '../components/ProgressBar';
import { Artwork } from '../image/Artwork';
import { IconInfo, IconPlay, IconPlus, IconSearch, icons } from '../icons/icons';
import { Inline, Stack } from '../layout/layout';
import { artFor, TITLES, type Title } from './art';
import { clamp, useKeys, pick } from './shared';

const t = (i: number): Title => pick(TITLES, i);

/** All presentational views; arrow keys move a demo focus across the cards. */
export function ComponentsPage(): JSX.Element {
  const [focus, setFocus] = createSignal(1);
  useKeys((e) => {
    if (e.key === 'ArrowRight') setFocus((f) => clamp(f + 1, 0, 3));
    else if (e.key === 'ArrowLeft') setFocus((f) => clamp(f - 1, 0, 3));
  });

  return (
    <div class="pv-page">
      <h1 class="pv-page__title cf-type-title2">Views</h1>
      <p class="pv-page__lead cf-type-callout cf-text-secondary">
        Purely presentational: focus, selection and progress come in as props.
      </p>

      <Inline gap={11} style={{ 'margin-top': '40px' }} align="start">
        <Stack gap={7}>
          <div>
            <h3 class="pv-section-label">Cards · rest and focus</h3>
            <Inline gap={7} align="start">
              <PosterCardView
                title={t(5).name}
                subtitle="2025 · Science Fiction"
                image={{ src: artFor(t(5)).poster, blurhash: artFor(t(5)).posterHash }}
                focused={focus() === 0}
                onMouseEnter={() => setFocus(0)}
              />
              <PosterCardView
                title={t(2).name}
                subtitle="2022 · Thriller"
                image={{ src: artFor(t(2)).poster, blurhash: artFor(t(2)).posterHash }}
                focused={focus() === 1}
                watched
                onMouseEnter={() => setFocus(1)}
              />
              <LandscapeCardView
                title={t(1).name}
                subtitle="S1 · E4 · 31 min left"
                image={{ src: artFor(t(1)).thumb, blurhash: artFor(t(1)).thumbHash }}
                logo={artFor(t(1)).logo}
                progress={0.62}
                focused={focus() === 2}
                onMouseEnter={() => setFocus(2)}
              />
            </Inline>
          </div>
          <Inline gap={8} align="start">
            <div>
              <h3 class="pv-section-label">Placeholders · skeleton</h3>
              <Inline gap={4} align="start">
                <Artwork blurhash={artFor(t(0)).posterHash} width={88} height={132} />
                <Artwork blurhash={artFor(t(3)).posterHash} width={88} height={132} />
                <Artwork blurhash={artFor(t(5)).posterHash} width={88} height={132} />
                <Artwork width={88} height={132} />
                <Skeleton width={88} height={132} />
              </Inline>
            </div>
            <div>
              <h3 class="pv-section-label">Glass</h3>
              <div class="pv-demo-surface">
                <img class="pv-demo-surface__bg" src={artFor(t(5)).thumb} alt="" />
                <GlassSurface
                  tone="thin"
                  radius="l"
                  class="pv-glass-sample"
                  style={{ left: '16px' }}
                >
                  <span class="cf-type-caption">thin</span>
                </GlassSurface>
                <GlassSurface
                  tone="regular"
                  radius="l"
                  class="pv-glass-sample"
                  style={{ left: '144px' }}
                >
                  <span class="cf-type-caption">regular</span>
                </GlassSurface>
                <GlassSurface
                  blur
                  tone="regular"
                  radius="l"
                  class="pv-glass-sample"
                  style={{ left: '272px' }}
                >
                  <span class="cf-type-caption">blur</span>
                </GlassSurface>
              </div>
            </div>
          </Inline>
        </Stack>

        <Stack gap={6}>
          <div>
            <h3 class="pv-section-label">Buttons</h3>
            <Stack gap={4}>
              <Inline gap={4} align="center">
                <ButtonView label="Play" icon={IconPlay} />
                <ButtonView label="Play" icon={IconPlay} focused />
                <ButtonView icon={IconPlay} ariaLabel="Play" />
                <ButtonView icon={IconPlay} ariaLabel="Play" focused />
              </Inline>
              <Inline gap={4} align="center">
                <ButtonView label="My List" icon={IconPlus} variant="secondary" />
                <ButtonView label="My List" icon={IconPlus} variant="secondary" focused />
                <ButtonView icon={IconInfo} ariaLabel="Info" variant="secondary" />
                <ButtonView icon={IconInfo} ariaLabel="Info" variant="secondary" focused />
              </Inline>
            </Stack>
          </div>
          <div>
            <h3 class="pv-section-label">Pills · Badges</h3>
            <GlassSurface blur radius="pill" style={{ padding: '8px', display: 'inline-block' }}>
              <Inline gap={1} align="center">
                <PillView label="Home" selected />
                <PillView label="Movies" focused />
                <PillView label="Shows" />
                <PillView label="Search" icon={IconSearch} />
              </Inline>
            </GlassSurface>
            <Inline gap={2} align="center" style={{ 'margin-top': '24px' }}>
              <Badge>4K</Badge>
              <Badge>HDR10</Badge>
              <Badge>Dolby Vision</Badge>
              <Badge>Atmos</Badge>
              <Badge variant="filled">PG-13</Badge>
              <Badge variant="text">CC</Badge>
            </Inline>
          </div>
          <div>
            <h3 class="pv-section-label">Progress · loading</h3>
            <Inline gap={7} align="center">
              <ProgressBar value={0.38} style={{ width: '360px' }} />
              <Spinner size={44} />
            </Inline>
          </div>
          <div>
            <h3 class="pv-section-label">Icons</h3>
            <Inline gap={1} wrap style={{ width: '680px' }}>
              <For each={Object.entries(icons)}>
                {([name, Icon]) => (
                  <div class="pv-icon-cell" title={name}>
                    <Icon size={32} />
                  </div>
                )}
              </For>
            </Inline>
          </div>
        </Stack>
      </Inline>
    </div>
  );
}
