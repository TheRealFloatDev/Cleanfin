import { describe, expect, it } from 'vitest';
import { episode, item, source, withImages } from '../../data/fixtures';
import { heroFromItem, type HeroFormat } from './hero';

const host = { address: 'http://jf.local' };
const format: HeroFormat = {
  duration: (s) => `${Math.round(s / 60)} min`,
  episode: (season, number, title) => `S${season} · E${number} ${title}`,
};

describe('heroFromItem', () => {
  it('film: year · runtime, the rating as a badge, own title and overview', () => {
    const hero = heroFromItem(
      host,
      item('m', {
        name: 'Arrival',
        productionYear: 2016,
        durationSeconds: 6960,
        officialRating: 'FSK 12',
        overview: 'Linguists.',
      }),
      format,
    );
    expect(hero).toMatchObject({
      key: 'm',
      title: 'Arrival',
      meta: ['2016', '116 min'],
      overview: 'Linguists.',
      logo: undefined,
      backdrop: undefined,
      badges: ['FSK 12'],
    });
  });

  it('episode: the show is the title, the meta names the episode', () => {
    const hero = heroFromItem(
      host,
      episode('e', 2, 4, { name: 'Pilot', officialRating: 'TV-14', productionYear: 2020 }),
      format,
    );
    expect(hero.title).toBe('The Show');
    expect(hero.meta).toEqual(['S2 · E4 Pilot']);
    expect(hero.badges).toEqual(['TV-14']);
  });

  it('episode without numbers or show name falls back to its own name', () => {
    const hero = heroFromItem(host, item('e', { kind: 'Episode', name: 'Special' }), format);
    expect(hero.title).toBe('Special');
    expect(hero.meta).toEqual(['Special']);
  });

  it('show: no runtime in the meta line', () => {
    const hero = heroFromItem(
      host,
      item('s', { kind: 'Series', productionYear: 2019, durationSeconds: 2700 }),
      format,
    );
    expect(hero.meta).toEqual(['2019']);
  });

  it('uses logo and backdrop when present (episodes: the show’s images)', () => {
    const film = withImages(item('m'), { tags: { Logo: 'l1' }, backdropTags: ['b1'] });
    const hero = heroFromItem(host, film, format);
    expect(hero.logo).toContain('/Items/m/Images/Logo');
    expect(hero.backdrop).toContain('/Items/m/Images/Backdrop');
    expect(hero.backdrop).toContain('maxWidth=1920');

    const ep = withImages(episode('e', 1, 1), {
      parentLogoItemId: 'show',
      parentLogoTag: 'l2',
      parentBackdropItemId: 'show',
      parentBackdropTags: ['b2'],
    });
    const epHero = heroFromItem(host, ep, format);
    expect(epHero.logo).toContain('/Items/show/Images/Logo');
    expect(epHero.backdrop).toContain('/Items/show/Images/Backdrop');
  });

  it('badges only from stream info: list item without, matching details with', () => {
    const listItem = item('m');
    expect(heroFromItem(host, listItem, format).badges).toEqual([]);
    const details = item('m', {
      overview: 'From details.',
      mediaSources: [
        source({
          streams: [
            {
              index: 0,
              type: 'video',
              width: 3840,
              height: 2160,
              videoRangeType: 'DOVI',
              isDefault: true,
              isForced: false,
              isExternal: false,
            },
          ],
        }),
      ],
    });
    const hero = heroFromItem(host, listItem, format, details);
    expect(hero.badges).toEqual(['4K', 'Dolby Vision']);
    expect(hero.overview).toBe('From details.');
    // Details of another item are ignored.
    expect(heroFromItem(host, item('x'), format, details).badges).toEqual([]);
  });
});
