import { createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { Grid } from '../../collections/Grid';
import { PosterCard } from '../../focusable/cards';
import { art, libraryPage, type DemoItem } from './data';

export const LIBRARY_TOTAL = 2000;
const PAGE = 120;
const LATENCY_MS = 700;

export interface LibraryDemoProps {
  onAtTopChange: (atTop: boolean) => void;
  onOpen: (item: DemoItem) => void;
  onMenu: (item: DemoItem) => void;
  isWatched: (item: DemoItem) => boolean;
}

/** Poster grid with 2000 items, loaded in pages of 120 with simulated latency. */
export function LibraryDemo(props: LibraryDemoProps): JSX.Element {
  const [items, setItems] = createSignal<DemoItem[]>([]);
  const [atTop, setAtTop] = createSignal(true);
  let loading = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loadMore = (): void => {
    if (loading || items().length >= LIBRARY_TOTAL) return;
    loading = true;
    timer = setTimeout(() => {
      setItems((prev) => [...prev, ...libraryPage(prev.length, PAGE, LIBRARY_TOTAL)]);
      loading = false;
    }, LATENCY_MS);
  };
  onMount(loadMore);
  onCleanup(() => {
    clearTimeout(timer);
  });

  return (
    <div class="pv-demo-library">
      <div class="pv-demo-library__header" classList={{ 'is-hidden': !atTop() }}>
        <div class="pv-demo-library__title">Movies</div>
        <div class="pv-demo-library__count">
          {LIBRARY_TOTAL} titles · {items().length} loaded
        </div>
      </div>
      <Grid
        id="library-grid"
        items={items()}
        count={LIBRARY_TOTAL}
        paddingTop={250}
        onEndReached={loadMore}
        onAtTopChange={(top) => {
          setAtTop(top);
          props.onAtTopChange(top);
        }}
        onSelect={(item) => {
          props.onOpen(item);
        }}
        onLongSelect={(item) => {
          props.onMenu(item);
        }}
        renderItem={(item, index) => {
          const artwork = () => {
            const it = item();
            return it ? art(it) : null;
          };
          return (
            <PosterCard
              index={index()}
              loading={!item()}
              title={item()?.name ?? ''}
              subtitle={item()?.subtitle}
              image={artwork()?.poster ?? null}
              blurhash={artwork()?.posterHash ?? null}
              watched={(() => {
                const it = item();
                return it ? props.isWatched(it) : false;
              })()}
            />
          );
        }}
      />
    </div>
  );
}
