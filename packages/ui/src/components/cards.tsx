import { createSignal, Show, splitProps, type JSX } from 'solid-js';
import { Artwork } from '../image/Artwork';
import { IconCheck } from '../icons/icons';
import { aspectHeight } from '../layout/layout';
import { radius, tile } from '../tokens/tokens';
import { useUiLabels } from '../labels';
import { cx } from '../util/cx';
import { ProgressBar, clampProgress } from './ProgressBar';
import './cards.css';

export interface CardImage {
  src?: string | null;
  blurhash?: string | null;
}

type DivAttributes = Omit<JSX.HTMLAttributes<HTMLDivElement>, 'title' | 'children'>;

export interface CardViewBaseProps extends DivAttributes {
  title: string;
  subtitle?: string;
  image?: CardImage;
  /** Visual focus state; the focus engine owns the logic. */
  focused?: boolean;
  /** Tile width in px; height follows the aspect ratio. */
  width?: number;
  /** When the title/subtitle below the tile is visible (default `focus`). */
  meta?: 'focus' | 'always' | 'never';
  /** Loading priority of the artwork (default `high`; use `low` off-screen). */
  priority?: 'high' | 'low';
  /** Skeleton state: pulsing placeholder, no title (data not loaded yet). */
  loading?: boolean;
  ref?: (el: HTMLDivElement) => void;
}

export interface PosterCardViewProps extends CardViewBaseProps {
  /** Subtle "watched" mark in the corner. */
  watched?: boolean;
}

export interface LandscapeCardViewProps extends CardViewBaseProps {
  /** Playback progress 0…1; shown as a bar when > 0. */
  progress?: number;
  /** Title logo (transparent PNG) drawn over the image, bottom left. */
  logo?: string | null;
  watched?: boolean;
}

const BASE_KEYS = [
  'title',
  'subtitle',
  'image',
  'focused',
  'width',
  'meta',
  'priority',
  'ref',
  'class',
  'style',
  'watched',
  'loading',
] as const;

interface CardShellProps {
  kind: 'poster' | 'landscape';
  width: number;
  height: number;
  focused: boolean;
  meta: 'focus' | 'always' | 'never';
  title: string;
  subtitle?: string;
  image?: CardImage;
  priority?: 'high' | 'low';
  watched?: boolean;
  loading?: boolean;
  class?: string;
  style?: JSX.CSSProperties | string;
  ref?: (el: HTMLDivElement) => void;
  rest: DivAttributes;
  overlay?: JSX.Element;
}

/** Side padding of the no-artwork title (`.cf-card__fallback`). */
const FALLBACK_PADDING = 24;
/** Font sizes of the no-artwork title steps (cards.css) and a generous average glyph advance. */
const FALLBACK_STEPS = [
  { size: 26, step: undefined },
  { size: 21, step: 's' },
] as const;
// Measured: German words in semibold Inter average 0.54–0.58 em per glyph.
const GLYPH_EM = 0.58;

/**
 * Size step of the no-artwork title, estimated from its longest word (no
 * measuring, no layout reads): lines break only between words, so the title
 * shrinks until its longest word fits one line – "außergewöhnlich" on a
 * poster never splits into "außergewöhnli / ch". `xs`: even the smallest
 * step is too wide; only then may a single word break.
 */
export function fallbackTitleStep(title: string, tileWidth: number): 's' | 'xs' | undefined {
  const inner = tileWidth - 2 * FALLBACK_PADDING;
  const longest = title
    .split(/[\s\u2010-\u2015/-]+/)
    .reduce((max, word) => Math.max(max, Array.from(word).length), 0);
  for (const { size, step } of FALLBACK_STEPS) {
    if (longest * size * GLYPH_EM <= inner) return step;
  }
  return 'xs';
}

/**
 * Shared tile structure. Focus changes only toggle a class; the frame scales
 * via `transform` and the glow/shadow/sheen layers fade via `opacity`. The
 * meta area is always reserved, so focus never shifts the layout.
 */
function CardShell(props: CardShellProps): JSX.Element {
  const labels = useUiLabels();
  // The image that failed to load (a later, different image clears the mark).
  const [failed, setFailed] = createSignal<string | null>(null);
  // No artwork at all: the title stands in, centred on the quiet tile surface.
  const noArt = (): boolean => {
    if (props.loading) return false;
    const src = props.image?.src;
    return !src || failed() === src;
  };
  const titleStep = (): 's' | 'xs' | undefined => fallbackTitleStep(props.title, props.width);
  return (
    <div
      {...props.rest}
      ref={props.ref}
      class={cx(
        'cf-card',
        `cf-card--${props.kind}`,
        props.focused && 'is-focused',
        props.meta === 'always' && 'cf-card--meta-always',
        props.loading && 'cf-card--loading',
        noArt() && 'cf-card--no-art',
        props.class,
      )}
      style={
        typeof props.style === 'string'
          ? `width:${String(props.width)}px;--cf-card-h:${String(props.height)}px;${props.style}`
          : {
              width: `${String(props.width)}px`,
              '--cf-card-h': `${String(props.height)}px`,
              ...props.style,
            }
      }
      aria-label={props.subtitle ? `${props.title}, ${props.subtitle}` : props.title}
      aria-busy={props.loading ? 'true' : undefined}
    >
      <div class="cf-card__frame" style={{ height: `${String(props.height)}px` }}>
        <div class="cf-card__shadow" />
        <Artwork
          class="cf-card__art"
          src={props.image?.src}
          blurhash={props.image?.blurhash}
          width={props.width}
          height={props.height}
          radius="m"
          priority={props.priority}
          onError={() => {
            setFailed(props.image?.src ?? null);
          }}
        />
        <Show when={noArt()}>
          <div class="cf-card__fallback" aria-hidden="true">
            <span
              class={cx(
                'cf-card__fallback-title',
                titleStep() && `cf-card__fallback-title--${String(titleStep())}`,
              )}
            >
              {props.title}
            </span>
          </div>
        </Show>
        {props.overlay}
        <Show when={props.watched}>
          <div class="cf-card__watched" aria-label={labels().watched}>
            <IconCheck size={22} />
          </div>
        </Show>
        <div class="cf-card__sheen" />
        <div class="cf-card__ring" />
      </div>
      <Show when={props.meta !== 'never'}>
        <div class="cf-card__meta">
          <div class="cf-card__title cf-truncate">{props.title}</div>
          <Show when={props.subtitle}>
            <div class="cf-card__subtitle cf-truncate">{props.subtitle}</div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** 2:3 poster tile (movies, series). */
export function PosterCardView(props: PosterCardViewProps): JSX.Element {
  const [local, rest] = splitProps(props, BASE_KEYS);
  const width = (): number => local.width ?? tile.posterWidth;
  return (
    <CardShell
      kind="poster"
      width={width()}
      height={local.width === undefined ? tile.posterHeight : aspectHeight(width(), 2 / 3)}
      focused={local.focused ?? false}
      meta={local.meta ?? 'focus'}
      title={local.title}
      subtitle={local.subtitle}
      image={local.image}
      priority={local.priority}
      watched={local.watched}
      loading={local.loading}
      class={local.class}
      style={local.style}
      ref={local.ref}
      rest={rest}
    />
  );
}

/** 16:9 tile for "Continue watching" / "Next up", with progress and optional logo. */
export function LandscapeCardView(props: LandscapeCardViewProps): JSX.Element {
  const [local, rest] = splitProps(props, [...BASE_KEYS, 'progress', 'logo']);
  const width = (): number => local.width ?? tile.landscapeWidth;
  const progress = (): number => clampProgress(local.progress ?? 0);
  const overlay = (
    <Show when={progress() > 0 || local.logo}>
      <div class="cf-card__scrim" />
      <Show when={local.logo}>
        {(logo) => <img class="cf-card__logo" src={logo()} alt="" draggable={false} />}
      </Show>
      <Show when={progress() > 0}>
        <ProgressBar
          class="cf-card__progress"
          value={progress()}
          height={6}
          label={`${String(Math.round(progress() * 100))} %`}
        />
      </Show>
    </Show>
  );
  return (
    <CardShell
      kind="landscape"
      width={width()}
      height={local.width === undefined ? tile.landscapeHeight : aspectHeight(width(), 16 / 9)}
      focused={local.focused ?? false}
      meta={local.meta ?? 'focus'}
      title={local.title}
      subtitle={local.subtitle}
      image={local.image}
      priority={local.priority}
      watched={local.watched}
      loading={local.loading}
      class={local.class}
      style={local.style}
      ref={local.ref}
      rest={rest}
      overlay={overlay}
    />
  );
}

/** Corner radius of tiles in px (for shared-element transitions). */
export const CARD_RADIUS = radius.m;
