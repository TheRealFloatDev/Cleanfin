import { createSignal, type JSX } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import { Artwork } from '../image/Artwork';
import { ImagePreloader, type LoadableImage } from '../image/preloader';
import { LOGO_MARK_PATH, LogoMark } from '../icons/brand';
import { IconPlay, icons } from '../icons/icons';
import { AspectBox, Inline, Stack } from '../layout/layout';
import { deferred, flushPromises, type Deferred } from '../test-utils';
import { tile } from '../tokens/tokens';
import { fallbackTitleStep, LandscapeCardView, PosterCardView } from './cards';
import { ButtonView, PillView } from './controls';
import { Badge, GlassSurface, Skeleton, Spinner } from './misc';
import { ProgressBar } from './ProgressBar';
import { DEFAULT_UI_LABELS, UiLabelsProvider } from '../labels';

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(ui: () => JSX.Element) {
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(ui, host);
  return { host, dispose };
}

function controllablePreloader(): {
  preloader: ImagePreloader;
  decodes: Map<string, Deferred<void>>;
  cleared: string[];
} {
  const decodes = new Map<string, Deferred<void>>();
  const cleared: string[] = [];
  const preloader = new ImagePreloader({
    createImage: () => {
      const img: LoadableImage = {
        src: '',
        onload: null,
        onerror: null,
        decode() {
          const d = deferred();
          decodes.set(this.src, d);
          return d.promise;
        },
        removeAttribute() {
          cleared.push(this.src);
        },
      };
      return img;
    },
  });
  return { preloader, decodes, cleared };
}

describe('layout helpers', () => {
  it('Stack and Inline use margin classes instead of flex gap', () => {
    const { host } = mount(() => (
      <Stack gap={5} align="center">
        <Inline gap={3}>
          <span />
          <span />
        </Inline>
        <Inline gap={2} wrap>
          <span />
        </Inline>
      </Stack>
    ));
    const stack = host.firstElementChild as HTMLElement;
    expect(stack.className).toBe('cf-stack cf-stack--gap-5 cf-align-center');
    expect(stack.children[0]?.className).toBe('cf-inline cf-inline--gap-3');
    expect(stack.children[1]?.className).toBe('cf-inline-wrap-outer');
    expect(stack.children[1]?.firstElementChild?.className).toContain('cf-inline--wrap');
  });

  it('AspectBox uses fixed size or the padding trick', () => {
    const { host } = mount(() => (
      <>
        <AspectBox ratio={16 / 9} width={380} />
        <AspectBox ratio={2 / 3} />
      </>
    ));
    const [fixed, fluid] = Array.from(host.children) as HTMLElement[];
    expect(fixed?.style.width).toBe('380px');
    expect(fixed?.style.height).toBe('214px');
    expect(fluid?.style.paddingTop).toBe('150%');
  });
});

describe('Artwork', () => {
  it('shows the placeholder, then fades in the decoded image', async () => {
    const { preloader, decodes } = controllablePreloader();
    const { host } = mount(() => (
      <Artwork
        src="poster.jpg"
        blurhash="LEHV6nWB2yk8pyo0adR*.7kCMdnj"
        width={248}
        height={372}
        preloader={preloader}
      />
    ));
    const root = host.firstElementChild as HTMLElement;
    expect(root.style.width).toBe('248px');
    expect(root.style.borderRadius).toBe('12px');
    expect(root.querySelector('canvas')?.width).toBe(21);
    expect(root.querySelector('img')).toBeNull();

    decodes.get('poster.jpg')?.resolve();
    await flushPromises();
    const img = root.querySelector('img');
    expect(img?.getAttribute('src')).toBe('poster.jpg');
    expect(img?.className).toContain('cf-artwork__img--fade');
  });

  it('keeps the placeholder on error and aborts on src change', async () => {
    const { preloader, decodes, cleared } = controllablePreloader();
    const [src, setSrc] = createSignal('a.jpg');
    let errors = 0;
    const { host, dispose } = mount(() => (
      <Artwork
        src={src()}
        width={100}
        height={100}
        preloader={preloader}
        onError={() => errors++}
      />
    ));
    setSrc('b.jpg');
    expect(cleared).toContain('a.jpg');
    decodes.get('b.jpg')?.reject(new Error('404'));
    await flushPromises();
    expect(errors).toBe(1);
    expect(host.querySelector('img')).toBeNull();

    setSrc('c.jpg');
    dispose();
    expect(cleared).toContain('c.jpg');
  });

  it('shows recently decoded images without fading', async () => {
    const { preloader, decodes } = controllablePreloader();
    const p = preloader.load('cached.jpg');
    decodes.get('cached.jpg')?.resolve();
    await p;
    const { host } = mount(() => (
      <Artwork src="cached.jpg" width={10} height={10} preloader={preloader} />
    ));
    const img = host.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.className).not.toContain('--fade');
  });
});

describe('cards', () => {
  it('poster card reflects focus via a class without changing its size', () => {
    const [focused, setFocused] = createSignal(false);
    const { host } = mount(() => (
      <PosterCardView title="Dune" subtitle="2021" focused={focused()} watched />
    ));
    const card = host.firstElementChild as HTMLElement;
    expect(card.style.width).toBe(`${String(tile.posterWidth)}px`);
    expect(card.className).not.toContain('is-focused');
    expect(card.querySelector('.cf-card__meta')).not.toBeNull(); // reserved even when unfocused
    expect(card.querySelector('.cf-card__watched')).not.toBeNull();
    setFocused(true);
    expect(card.className).toContain('is-focused');
    expect(card.style.width).toBe(`${String(tile.posterWidth)}px`);
    expect(card.getAttribute('aria-label')).toBe('Dune, 2021');
  });

  it('landscape card shows progress and logo', () => {
    const { host } = mount(() => (
      <LandscapeCardView title="Severance" progress={0.4} logo="logo.png" data-id="x" />
    ));
    const card = host.firstElementChild as HTMLElement;
    expect(card.dataset.id).toBe('x');
    expect(card.querySelector('.cf-card__logo')?.getAttribute('src')).toBe('logo.png');
    const fill = card.querySelector<HTMLElement>('.cf-progress__fill');
    expect(fill?.style.transform).toBe('scaleX(0.4)');
  });

  it('a tile without artwork shows its title on the quiet surface (not while loading)', () => {
    const [image, setImage] = createSignal<string | null>(null);
    const [loading, setLoading] = createSignal(false);
    const { host } = mount(() => (
      <PosterCardView title="Untitled Home Video" image={{ src: image() }} loading={loading()} />
    ));
    const card = host.firstElementChild as HTMLElement;
    expect(card.classList.contains('cf-card--no-art')).toBe(true);
    expect(card.querySelector('.cf-card__fallback')?.textContent).toBe('Untitled Home Video');
    setImage('poster.jpg');
    expect(card.classList.contains('cf-card--no-art')).toBe(false);
    expect(card.querySelector('.cf-card__fallback')).toBeNull();
    setImage(null);
    setLoading(true);
    expect(card.querySelector('.cf-card__fallback')).toBeNull();
  });

  it('shrinks the no-artwork title until its longest word fits one line', () => {
    // Poster (248 px): short words keep the normal size.
    expect(fallbackTitleStep('Untitled Home Video', 248)).toBeUndefined();
    // A long German word would split mid-word at 26 px: one step smaller.
    expect(fallbackTitleStep('Eine außergewöhnliche Reise', 248)).toBe('s');
    // Wider landscape tiles fit it at the normal size.
    expect(fallbackTitleStep('Eine außergewöhnliche Reise', 380)).toBeUndefined();
    // Only a single word too long for any step may break inside.
    expect(fallbackTitleStep('Donaudampfschifffahrtsgesellschaft', 248)).toBe('xs');
    // Hyphenated compounds break at the hyphen.
    expect(fallbackTitleStep('Spider-Man-Universum', 248)).toBeUndefined();
    const { host } = mount(() => (
      <PosterCardView title="Eine außergewöhnliche Reise" image={{ src: null }} width={248} />
    ));
    expect(host.querySelector('.cf-card__fallback-title')?.className).toContain(
      'cf-card__fallback-title--s',
    );
  });
});

describe('controls and misc', () => {
  it('renders buttons with an inverse fill layer', () => {
    const { host } = mount(() => (
      <>
        <ButtonView label="Play" icon={IconPlay} focused />
        <ButtonView icon={IconPlay} ariaLabel="Play" variant="secondary" />
        <PillView label="Movies" selected />
      </>
    ));
    const [primary, icon, pill] = Array.from(host.children) as HTMLElement[];
    expect(primary?.className).toContain('is-focused');
    expect(primary?.querySelector('.cf-control__content--inverse')?.textContent).toBe('Play');
    expect(icon?.className).toContain('cf-button--icon');
    expect(icon?.getAttribute('aria-label')).toBe('Play');
    expect(pill?.getAttribute('aria-selected')).toBe('true');
  });

  it('renders progress, badge, skeleton, spinner, glass and icons', () => {
    const { host } = mount(() => (
      <>
        <ProgressBar value={2} />
        <Badge>4K</Badge>
        <Skeleton shape="landscape" />
        <Spinner />
        <GlassSurface blur>x</GlassSurface>
      </>
    ));
    expect(host.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('100');
    expect(host.querySelector('.cf-badge')?.textContent).toBe('4K');
    expect(host.querySelector<HTMLElement>('.cf-skeleton')?.style.width).toBe('380px');
    expect(host.querySelector('.cf-spinner')).not.toBeNull();
    expect(host.querySelector('.cf-glass--blur')).not.toBeNull();

    for (const Icon of Object.values(icons)) {
      const { host: h } = mount(() => <Icon size={24} />);
      const svg = h.querySelector('svg');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('renders the logo mark with an accessible name and its 272:288 proportions', () => {
    const { host } = mount(() => (
      <>
        <LogoMark size={72} />
        <LogoMark title={null} />
      </>
    ));
    const [named, decorative] = Array.from(host.querySelectorAll('svg'));
    expect(named?.getAttribute('role')).toBe('img');
    expect(named?.getAttribute('aria-label')).toBe('Cleanfin');
    expect(named?.getAttribute('viewBox')).toBe('120 112 272 288');
    expect([named?.getAttribute('width'), named?.getAttribute('height')]).toEqual(['68', '72']);
    expect(named?.querySelector('path')?.getAttribute('d')).toBe(LOGO_MARK_PATH);
    expect(named?.querySelector('path')?.getAttribute('fill')).toBe('currentColor');
    expect(decorative?.getAttribute('aria-hidden')).toBe('true');
    expect(decorative?.getAttribute('aria-label')).toBeNull();
    expect(decorative?.getAttribute('height')).toBe('48');
  });
});

describe('Artwork layers and recycling', () => {
  it('removes the placeholder once the faded-in image covers it', async () => {
    const { preloader, decodes } = controllablePreloader();
    const { host } = mount(() => (
      <Artwork
        src="poster.jpg"
        blurhash="LEHV6nWB2yk8pyo0adR*.7kCMdnj"
        width={248}
        height={372}
        preloader={preloader}
      />
    ));
    decodes.get('poster.jpg')?.resolve();
    await flushPromises();
    const img = host.querySelector('img');
    expect(host.querySelector('canvas')).not.toBeNull(); // still fading in over it
    img?.dispatchEvent(new Event('animationend'));
    expect(host.querySelector('canvas')).toBeNull();
  });

  it('shows no placeholder under an image that appears without a fade', async () => {
    const { preloader, decodes } = controllablePreloader();
    const p = preloader.load('cached.jpg');
    decodes.get('cached.jpg')?.resolve();
    await p;
    const { host } = mount(() => (
      <Artwork
        src="cached.jpg"
        blurhash="LEHV6nWB2yk8pyo0adR*.7kCMdnj"
        width={10}
        height={10}
        preloader={preloader}
      />
    ));
    expect(host.querySelector('img')).not.toBeNull();
    expect(host.querySelector('canvas')).toBeNull();
  });

  it('clears the previous item’s placeholder synchronously when a slot is recycled', () => {
    const { preloader } = controllablePreloader();
    const [item, setItem] = createSignal({ src: 'a.jpg', hash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' });
    const { host } = mount(() => (
      <Artwork
        src={item().src}
        blurhash={item().hash}
        width={248}
        height={372}
        preloader={preloader}
      />
    ));
    const canvas = host.querySelector('canvas');
    canvas?.classList.add('is-painted'); // painted in idle time
    setItem({ src: 'b.jpg', hash: 'L6PZfSi_.AyE_3t7t7R**0o#DgR4' });
    const now = host.querySelector('canvas');
    expect(now?.classList.contains('is-painted')).toBe(false);
  });
});

describe('ui labels', () => {
  it('uses English defaults and the provided translations', () => {
    const { host } = mount(() => (
      <>
        <PosterCardView title="A" watched />
        <Spinner />
        <UiLabelsProvider
          labels={() => ({ ...DEFAULT_UI_LABELS, watched: 'Gesehen', loading: 'Lädt' })}
        >
          <PosterCardView title="B" watched />
          <Spinner />
          <Spinner label="Eigenes Label" />
        </UiLabelsProvider>
      </>
    ));
    const watched = Array.from(host.querySelectorAll('.cf-card__watched')).map((el) =>
      el.getAttribute('aria-label'),
    );
    expect(watched).toEqual(['Watched', 'Gesehen']);
    const spinners = Array.from(host.querySelectorAll('.cf-spinner')).map((el) =>
      el.getAttribute('aria-label'),
    );
    expect(spinners).toEqual(['Loading', 'Lädt', 'Eigenes Label']);
  });
});
