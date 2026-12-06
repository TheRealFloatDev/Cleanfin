import { createSignal, onMount, type JSX } from 'solid-js';
import { CARD_RADIUS } from '../components/cards';
import { ButtonView } from '../components/controls';
import { Badge } from '../components/misc';
import { Artwork } from '../image/Artwork';
import { IconPlay, IconPlus } from '../icons/icons';
import { Inline, Stack } from '../layout/layout';
import { CrossfadeImage } from '../motion/CrossfadeImage';
import { sharedElementTransition } from '../motion/flip';
import { Presence } from '../motion/Presence';
import { radius } from '../tokens/tokens';
import { artFor, TITLES, type Title } from './art';
import { clamp, Row, useKeys, pick } from './shared';

const ROW = TITLES.slice(0, 10);
const DETAIL_POSTER = { width: 440, height: 660 };

/**
 * Motion demo: Enter opens a detail view with a shared-element transition from
 * the focused poster; Escape/Backspace returns along the same path. C cycles
 * the crossfade backdrop.
 */
export function MotionPage(): JSX.Element {
  const [col, setCol] = createSignal(1);
  const [open, setOpen] = createSignal<Title | null>(null);
  // Content of the detail view; kept while it fades out.
  const [shown, setShown] = createSignal<Title>(pick(ROW, 0));
  const [backdrop, setBackdrop] = createSignal(0);
  const cards: HTMLDivElement[] = [];
  let layer!: HTMLDivElement;
  let detailPoster: HTMLDivElement | undefined;
  let busy = false;

  const sourceOf = (i: number): HTMLElement | undefined =>
    cards[i]?.querySelector<HTMLElement>('.cf-card__frame') ?? undefined;

  const openDetail = (i: number): void => {
    const title = ROW[i];
    if (!title || busy) return;
    busy = true;
    setShown(title);
    setOpen(title);
    // Wait one frame so the detail screen is laid out before measuring.
    requestAnimationFrame(() => {
      const source = sourceOf(i);
      if (!source || !detailPoster) {
        busy = false;
        return;
      }
      void sharedElementTransition({
        source,
        target: detailPoster,
        layer,
        sourceRadius: CARD_RADIUS,
        targetRadius: radius.l,
        cloneOf: 'to',
      }).then(() => {
        busy = false;
      });
    });
  };

  const closeDetail = (): void => {
    const source = sourceOf(col());
    if (!open() || busy || !source || !detailPoster) return;
    busy = true;
    void sharedElementTransition({
      source,
      target: detailPoster,
      layer,
      direction: 'back',
      sourceRadius: CARD_RADIUS,
      targetRadius: radius.l,
    }).then(() => {
      busy = false;
    });
    setOpen(null);
  };

  useKeys((e) => {
    if (open()) {
      if (e.key === 'Escape' || e.key === 'Backspace') closeDetail();
      return;
    }
    if (e.key === 'ArrowRight') setCol((c) => clamp(c + 1, 0, ROW.length - 1));
    else if (e.key === 'ArrowLeft') setCol((c) => clamp(c - 1, 0, ROW.length - 1));
    else if (e.key === 'Enter') openDetail(col());
    else if (e.key === 'c' || e.key === 'C') setBackdrop((b) => (b + 1) % TITLES.length);
  });

  onMount(() => {
    if (location.hash.includes('detail')) openDetail(col());
  });

  return (
    <div class="pv-page">
      <h1 class="pv-page__title cf-type-title2">Motion</h1>
      <p class="pv-page__lead cf-type-callout cf-text-secondary">
        Enter: Shared-Element zur Detailseite · Zurück: Esc · C: Crossfade · R: Bewegung reduzieren
      </p>

      <div
        style={{
          position: 'relative',
          height: '330px',
          'margin-top': '40px',
          'border-radius': '24px',
        }}
      >
        <CrossfadeImage
          src={artFor(pick(TITLES, backdrop())).backdrop}
          style={{ 'border-radius': '24px' }}
        />
        <div style={{ position: 'absolute', left: '48px', bottom: '40px' }}>
          <div class="cf-type-title2">{pick(TITLES, backdrop()).name}</div>
          <div class="cf-type-callout cf-text-secondary">
            Crossfade erst nach decode() · veraltete Ladevorgänge werden verworfen
          </div>
        </div>
      </div>

      <div style={{ 'margin-left': '-90px', 'padding-left': '90px' }}>
        <Row
          title="Filme"
          kind="poster"
          items={ROW}
          focused={open() ? null : col()}
          column={col()}
          onHover={(i) => {
            if (!open()) setCol(i);
          }}
          onSelect={(i) => {
            openDetail(i);
          }}
          cardRef={(i, el) => {
            cards[i] = el;
          }}
        />
      </div>

      <Presence when={open() !== null} token="screen">
        <div class="pv-detail">
          <CrossfadeImage src={artFor(shown()).backdrop} class="pv-detail__backdrop" />
          <div class="pv-detail__scrim" />
          <Artwork
            ref={(el) => {
              detailPoster = el;
            }}
            class="pv-detail__poster"
            src={artFor(shown()).poster}
            blurhash={artFor(shown()).posterHash}
            width={DETAIL_POSTER.width}
            height={DETAIL_POSTER.height}
            radius="l"
          />
          <Stack gap={5} class="pv-detail__info">
            <div class="cf-type-display">{shown().name}</div>
            <Inline gap={4} align="center">
              <span class="cf-type-callout cf-text-secondary">
                {shown().genre} · {shown().year} · {shown().runtime}
              </span>
              <Inline gap={2}>
                <Badge>4K</Badge>
                <Badge>Dolby Vision</Badge>
                <Badge variant="filled">{shown().rating}</Badge>
              </Inline>
            </Inline>
            <p class="cf-type-body cf-text-secondary" style={{ width: '900px' }}>
              {shown().overview}
            </p>
            <Inline gap={4} style={{ 'margin-top': '16px' }}>
              <ButtonView label="Abspielen" icon={IconPlay} focused />
              <ButtonView label="Meine Liste" icon={IconPlus} variant="secondary" />
            </Inline>
          </Stack>
        </div>
      </Presence>

      <div ref={layer} class="cf-transition-layer" />
    </div>
  );
}
