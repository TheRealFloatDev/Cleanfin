import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { Rail } from '../../collections/Rail';
import { PosterCard } from '../../focusable/cards';
import { ButtonRow, Pill } from '../../focusable/controls';
import { IconSearch } from '../../icons/icons';
import { OnScreenKeyboard, TextField } from '../../keyboard/Keyboard';
import type { KeyboardLayoutName } from '../../keyboard/layouts';
import { EmptyState } from '../../overlays/States';
import { art, RAILS, type DemoItem } from './data';

type Field = 'search' | 'url' | 'password';

const FIELDS: { key: Field; label: string; layout: KeyboardLayoutName; placeholder: string }[] = [
  { key: 'search', label: 'Search', layout: 'en', placeholder: 'Movies, shows, people' },
  {
    key: 'url',
    label: 'Server address',
    layout: 'url',
    placeholder: 'https://jellyfin.example.com',
  },
  { key: 'password', label: 'Password', layout: 'en', placeholder: 'Password' },
];

const CATALOGUE: DemoItem[] = (() => {
  const seen = new Set<string>();
  const out: DemoItem[] = [];
  for (const rail of RAILS) {
    if (rail.kind !== 'poster') continue;
    for (const item of rail.items) {
      if (seen.has(item.name)) continue;
      seen.add(item.name);
      out.push(item);
    }
  }
  return out;
})();

export interface SearchDemoProps {
  onOpen: (item: DemoItem) => void;
  onDone: (field: string, value: string) => void;
}

/** Keyboard on the left, live results on the right; three field types. */
export function SearchDemo(props: SearchDemoProps): JSX.Element {
  const [field, setField] = createSignal<Field>('search');
  const [values, setValues] = createSignal<Record<Field, string>>({
    search: '',
    url: '',
    password: '',
  });
  const current = createMemo(() => FIELDS.find((f) => f.key === field()) ?? FIELDS[0]);
  const value = (): string => values()[field()];
  const results = createMemo(() => {
    const q = values().search.trim().toLowerCase();
    return q === ''
      ? CATALOGUE.slice(0, 24)
      : CATALOGUE.filter((i) => i.name.toLowerCase().includes(q));
  });

  return (
    <div class="pv-demo-search">
      <div class="pv-demo-search__left">
        <ButtonRow gap={2} class="pv-demo-search__fields">
          <For each={FIELDS}>
            {(f) => (
              <Pill
                label={f.label}
                icon={f.key === 'search' ? IconSearch : undefined}
                selected={field() === f.key}
                onSelect={() => setField(f.key)}
              />
            )}
          </For>
        </ButtonRow>
        <TextField
          class="pv-demo-search__field"
          label={current()?.label}
          value={value()}
          placeholder={current()?.placeholder}
          masked={field() === 'password'}
          active
          width={556}
        />
        <Show when={current()} keyed>
          {(f) => (
            <OnScreenKeyboard
              id={`kb-${f.key}`}
              class="pv-demo-search__keyboard"
              layout={f.layout}
              value={value()}
              onInput={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
              onDone={() => {
                props.onDone(f.label, value());
              }}
            />
          )}
        </Show>
      </div>
      <div class="pv-demo-search__results">
        <Show
          when={results().length > 0}
          fallback={
            <EmptyState
              class="pv-demo-search__empty"
              icon={IconSearch}
              title="No results"
              message={`Nothing found for “${values().search}”.`}
            />
          }
        >
          <Rail
            title={
              values().search.trim() === '' ? 'Popular' : `Results · ${String(results().length)}`
            }
            items={results()}
            viewportWidth={1060}
            inset={24}
            onSelect={(item) => {
              props.onOpen(item);
            }}
            renderItem={(item, index) => (
              <PosterCard
                index={index()}
                title={item().name}
                subtitle={item().subtitle}
                image={art(item()).poster}
                blurhash={art(item()).posterHash}
              />
            )}
          />
        </Show>
      </div>
    </div>
  );
}
