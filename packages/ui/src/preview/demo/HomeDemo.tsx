import { createMemo, createSignal, type JSX } from 'solid-js';
import { Rail } from '../../collections/Rail';
import { RailList, railSectionHeight, type RailListSection } from '../../collections/RailList';
import { HeroBackdrop, HeroInfo } from '../../hero/Hero';
import { Button, ButtonRow, IconButton } from '../../focusable/controls';
import { LandscapeCard, PosterCard } from '../../focusable/cards';
import { IconInfo, IconPlay, IconPlus } from '../../icons/icons';
import { art, FEATURED, RAILS, type DemoItem, type DemoRail } from './data';

export interface HomeDemoProps {
  onAtTopChange: (atTop: boolean) => void;
  onOpen: (item: DemoItem) => void;
  onMenu: (item: DemoItem) => void;
  onAddToList: (item: DemoItem) => void;
  isWatched: (item: DemoItem) => boolean;
}

/** y of the hero buttons and height of the hero section. */
const HERO_SECTION_HEIGHT = 700;

export function HomeDemo(props: HomeDemoProps): JSX.Element {
  const [hero, setHero] = createSignal<DemoItem>(FEATURED);
  const [inRows, setInRows] = createSignal(false);
  const heroArt = createMemo(() => art(hero()));

  const rail = (def: DemoRail): JSX.Element => (
    <Rail
      title={def.title}
      kind={def.kind}
      items={def.items}
      imageUrl={(item) => (def.kind === 'poster' ? art(item).poster : art(item).thumb)}
      onSelect={(item) => {
        props.onOpen(item);
      }}
      onLongSelect={(item) => {
        props.onMenu(item);
      }}
      renderItem={(item, index) =>
        def.kind === 'poster' ? (
          <PosterCard
            index={index()}
            title={item().name}
            subtitle={item().subtitle}
            image={art(item()).poster}
            blurhash={art(item()).posterHash}
            watched={props.isWatched(item())}
          />
        ) : (
          <LandscapeCard
            index={index()}
            title={item().name}
            subtitle={item().subtitle}
            image={art(item()).thumb}
            blurhash={art(item()).thumbHash}
            logo={art(item()).logo}
            progress={item().progress}
          />
        )
      }
    />
  );

  const sections: RailListSection[] = [
    {
      key: 'hero',
      height: HERO_SECTION_HEIGHT,
      render: () => (
        <div class="pv-demo-home__actions">
          <ButtonRow>
            <Button
              id="hero-play"
              label="Abspielen"
              icon={IconPlay}
              onSelect={() => {
                props.onOpen(FEATURED);
              }}
            />
            <Button
              label="Meine Liste"
              icon={IconPlus}
              variant="secondary"
              onSelect={() => {
                props.onAddToList(FEATURED);
              }}
            />
            <IconButton
              icon={IconInfo}
              label="Details"
              onSelect={() => {
                props.onOpen(FEATURED);
              }}
            />
          </ButtonRow>
        </div>
      ),
    },
    ...RAILS.map((def) => ({
      key: def.key,
      height: railSectionHeight(def.kind),
      render: () => rail(def),
    })),
  ];

  return (
    <div class="pv-demo-home" classList={{ 'is-rows': inRows() }}>
      <HeroBackdrop src={heroArt().backdrop} kenBurnsPaused={inRows()} />
      <div class="pv-demo-home__info">
        <HeroInfo
          contentKey={hero().id}
          title={hero().name}
          logo={heroArt().logo}
          meta={[String(hero().title.year), hero().title.genre, hero().title.runtime]}
          badges={[
            '4K',
            'Dolby Vision',
            'Atmos',
            { label: hero().title.rating, variant: 'filled' },
          ]}
          overview={hero().title.overview}
          lines={inRows() ? 2 : 3}
        />
      </div>
      <RailList
        id="home-list"
        class="pv-demo-home__list"
        sections={sections}
        anchor={470}
        onAtTopChange={(top) => {
          props.onAtTopChange(top);
        }}
        onFocusChange={(focus) => setInRows(focus.sectionIndex > 0)}
        onFocusSettled={(focus) => {
          setHero((focus.item as DemoItem | undefined) ?? FEATURED);
        }}
      />
    </div>
  );
}
