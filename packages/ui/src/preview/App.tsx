import { createSignal, Match, onCleanup, onMount, Show, Switch, type JSX } from 'solid-js';
import { reducedMotion, setReducedMotion } from '../motion/reduced-motion';
import { ComponentsPage } from './ComponentsPage';
import { AppDemo } from './demo/AppDemo';
import { HomePage } from './HomePage';
import { MotionPage } from './MotionPage';
import { TokensPage } from './TokensPage';

const PAGES = ['home', 'tokens', 'components', 'motion', 'app'] as const;
type Page = (typeof PAGES)[number];

function pageFromHash(): Page {
  const name = location.hash.replace('#', '').split('&')[0] ?? '';
  return (PAGES as readonly string[]).includes(name) ? (name as Page) : 'home';
}

/** Fixed 1920×1080 stage, scaled to the window (same approach as apps/tv). */
function Stage(props: { children: JSX.Element; ref?: (el: HTMLDivElement) => void }): JSX.Element {
  const [size, setSize] = createSignal({ w: window.innerWidth, h: window.innerHeight });
  onMount(() => {
    const onResize = (): void => {
      setSize({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    onCleanup(() => {
      window.removeEventListener('resize', onResize);
    });
  });
  const transform = (): string => {
    const { w, h } = size();
    const s = Math.min(w / 1920, h / 1080);
    return `translate(${String((w - 1920 * s) / 2)}px, ${String((h - 1080 * s) / 2)}px) scale(${String(s)})`;
  };
  return (
    <div class="pv-stage" ref={props.ref} style={{ transform: transform() }}>
      {props.children}
    </div>
  );
}

export function App(): JSX.Element {
  const [page, setPage] = createSignal<Page>(pageFromHash());
  if (location.hash.includes('reduced')) setReducedMotion(true);

  onMount(() => {
    const onHash = (): void => {
      setPage(pageFromHash());
    };
    const onKey = (e: KeyboardEvent): void => {
      const index = ['1', '2', '3', '4', '5'].indexOf(e.key);
      const target = PAGES[index];
      if (target) location.hash = target;
      if (e.key === 'r' || e.key === 'R') setReducedMotion(!reducedMotion());
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('keydown', onKey);
    onCleanup(() => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('keydown', onKey);
    });
  });

  return (
    <Stage>
      <Switch>
        <Match when={page() === 'home'}>
          <HomePage />
        </Match>
        <Match when={page() === 'tokens'}>
          <TokensPage />
        </Match>
        <Match when={page() === 'components'}>
          <ComponentsPage />
        </Match>
        <Match when={page() === 'motion'}>
          <MotionPage />
        </Match>
        <Match when={page() === 'app'}>
          <AppDemo />
        </Match>
      </Switch>
      <Show when={!location.hash.includes('clean')}>
        <div class="pv-hint cf-type-caption">
          1 Home · 2 Tokens · 3 Bausteine · 4 Motion · 5 Demo · R Bewegung reduzieren:{' '}
          {reducedMotion() ? 'an' : 'aus'}
        </div>
      </Show>
    </Stage>
  );
}
