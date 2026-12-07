import { createEffect, createSignal, For, on, onCleanup, Show, untrack, type JSX } from 'solid-js';
import { Badge } from '../components/misc';
import { imagePreloader } from '../image/preloader';
import { animate, type MotionHandle } from '../motion/animate';
import { CrossfadeImage } from '../motion/CrossfadeImage';
import { reducedMotion } from '../motion/reduced-motion';
import { cx } from '../util/cx';
import './hero.css';

// ---- HeroBackdrop -----------------------------------------------------------

export interface HeroBackdropProps {
  /** Backdrop URL; `null` fades to black. */
  src: string | null | undefined;
  /** `object-position` (default `70% 30%`: subjects usually sit right of centre). */
  position?: string;
  /** Very slow zoom (Ken Burns). Default true; always off with reduced motion. */
  kenBurns?: boolean;
  /**
   * Freeze the zoom where it is (e.g. while the user scrolls through rows):
   * a continuously scaled full-screen layer costs raster/composite time on
   * every frame of a weak TV GPU.
   */
  kenBurnsPaused?: boolean;
  /**
   * `home`: strong left + bottom gradients for text and rows over the image.
   * `detail`: lighter, bottom-weighted. `none`: no gradient.
   */
  scrim?: 'home' | 'detail' | 'none';
  /** Called when a new image is visible. */
  onShown?: (src: string | null) => void;
  class?: string;
}

/**
 * Full-screen backdrop with two image layers and a crossfade (`Crossfade`:
 * new image only after load + decode, stale requests dropped), gradients for
 * legibility and an optional, very slow zoom on the compositor.
 */
export function HeroBackdrop(props: HeroBackdropProps): JSX.Element {
  const zoom = (): boolean => props.kenBurns !== false && !reducedMotion();
  return (
    <div class={cx('cf-hero-backdrop', props.class)} aria-hidden="true">
      <div
        class={cx(
          'cf-hero-backdrop__zoom',
          zoom() && 'is-zooming',
          zoom() && props.kenBurnsPaused === true && 'is-paused',
        )}
      >
        <CrossfadeImage
          src={props.src}
          position={props.position ?? '70% 30%'}
          token="hero"
          onShown={(src) => props.onShown?.(src)}
        />
      </div>
      <Show when={(props.scrim ?? 'home') !== 'none'}>
        <div
          class={cx('cf-hero-backdrop__scrim', `cf-hero-backdrop__scrim--${props.scrim ?? 'home'}`)}
        />
      </Show>
    </div>
  );
}

// ---- HeroInfo ---------------------------------------------------------------

export interface HeroBadge {
  label: string;
  variant?: 'outline' | 'filled' | 'text';
}

export interface HeroInfoProps {
  title: string;
  /** Title logo (transparent PNG); the title text is shown if missing or broken. */
  logo?: string | null;
  /** Meta facts, joined with " · " (year, runtime, genre). */
  meta?: readonly string[];
  badges?: readonly (string | HeroBadge)[];
  /** Short description, at most 3 lines (cut with an ellipsis). */
  overview?: string;
  /**
   * Identity of the shown item; a change cross-fades the content. Default:
   * `title`.
   */
  contentKey?: unknown;
  /** Max lines of the overview (default 3). */
  lines?: 2 | 3;
  /** Actions below the text (buttons). They are not part of the crossfade. */
  children?: JSX.Element;
  class?: string;
}

interface HeroContent {
  title: string;
  logo: string | null;
  meta: readonly string[];
  badges: readonly HeroBadge[];
  overview: string;
}

const LOGO_WAIT_MS = 350;

/**
 * Hero text block: logo artwork (or the title), a meta line, badges and a
 * short overview. When the content changes it fades out, swaps (after the
 * new logo is decoded, at most 350 ms) and rises in – never a hard cut.
 * Changes of the *same* item (`contentKey` unchanged: details arriving later,
 * a new locale) are applied in place, without a fade.
 */
export function HeroInfo(props: HeroInfoProps): JSX.Element {
  const snapshot = (): HeroContent => ({
    title: props.title,
    logo: props.logo ?? null,
    meta: props.meta ?? [],
    badges: (props.badges ?? []).map((b) => (typeof b === 'string' ? { label: b } : b)),
    overview: props.overview ?? '',
  });
  const [content, setContent] = createSignal<HeroContent>(untrack(snapshot));
  const [logoFailed, setLogoFailed] = createSignal(false);
  let el: HTMLDivElement | undefined;
  let running: MotionHandle | undefined;
  let generation = 0;
  onCleanup(() => {
    generation++;
    running?.cancel(true);
  });

  const key = (): unknown => props.contentKey ?? props.title;
  /** A swap to another item is fading: in-place updates wait for it. */
  let swapping = false;
  /** Key of the item whose content is shown. */
  let shownKey = untrack(key);

  // Same item, new data (details arrived, locale changed): update in place.
  createEffect(
    on(
      snapshot,
      (next) => {
        // A new item is handled by the swap below (which reads the latest props).
        if (swapping || untrack(key) !== shownKey) return;
        const current = untrack(content);
        if (next.logo !== current.logo) setLogoFailed(false);
        setContent(next);
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      key,
      () => {
        const next = untrack(snapshot);
        const g = ++generation;
        const node = el;
        if (!node) {
          shownKey = untrack(key);
          setContent(next);
          return;
        }
        swapping = true;
        running?.cancel(true);
        const from = Number(node.style.opacity || '1');
        const out = animate(node, [{ opacity: from }, { opacity: 0 }], 'instant', {
          duration: 160,
        });
        running = out;
        const logo = next.logo
          ? Promise.race([
              imagePreloader.load(next.logo).catch(() => undefined),
              new Promise((resolve) => setTimeout(resolve, LOGO_WAIT_MS)),
            ])
          : Promise.resolve();
        void Promise.all([out, logo]).then(() => {
          if (g !== generation) return;
          swapping = false;
          shownKey = untrack(key);
          setLogoFailed(false);
          // The latest props: details may have arrived while fading out.
          setContent(untrack(snapshot));
          running = animate(
            node,
            [
              { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            'screen',
          );
        });
      },
      { defer: true },
    ),
  );

  return (
    <div class={cx('cf-hero-info', props.class)}>
      <div ref={el} class="cf-hero-info__content">
        <div class="cf-hero-info__brand">
          <Show
            when={content().logo && !logoFailed()}
            fallback={<h1 class="cf-hero-info__title">{content().title}</h1>}
          >
            <img
              class="cf-hero-info__logo"
              src={content().logo ?? ''}
              alt={content().title}
              draggable={false}
              onError={() => setLogoFailed(true)}
            />
          </Show>
        </div>
        <Show when={content().meta.length > 0 || content().badges.length > 0}>
          <div class="cf-hero-info__meta">
            <Show when={content().meta.length > 0}>
              <span class="cf-hero-info__facts">{content().meta.join(' · ')}</span>
            </Show>
            <For each={content().badges}>
              {(badge) => (
                <Badge variant={badge.variant} class="cf-hero-info__badge">
                  {badge.label}
                </Badge>
              )}
            </For>
          </div>
        </Show>
        <Show when={content().overview}>
          <p class={cx('cf-hero-info__overview', props.lines === 2 && 'cf-hero-info__overview--2')}>
            {content().overview}
          </p>
        </Show>
      </div>
      <Show when={props.children}>
        <div class="cf-hero-info__actions">{props.children}</div>
      </Show>
    </div>
  );
}
