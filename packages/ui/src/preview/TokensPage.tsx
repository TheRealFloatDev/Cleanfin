import { For, type JSX } from 'solid-js';
import { Inline, Stack } from '../layout/layout';
import {
  color,
  duration,
  easing,
  radius,
  space,
  tile,
  type,
  type TypeRoleName,
} from '../tokens/tokens';

const SWATCHES: [keyof typeof color, string][] = [
  ['bg', 'bg'],
  ['surface1', '6 %'],
  ['surface2', '12 %'],
  ['surface3', '22 %'],
  ['placeholder', 'neutral'],
  ['fill', 'fill'],
];

const TEXT: [keyof typeof color, string][] = [
  ['textPrimary', 'Primär · 96 %'],
  ['textSecondary', 'Sekundär · 64 %'],
  ['textTertiary', 'Tertiär · 42 %'],
];

const SAMPLE: Record<TypeRoleName, string> = {
  display: 'Meridian',
  title1: 'Northern Light',
  title2: 'Weiterschauen',
  title3: 'Staffel 2',
  headline: 'Für dich empfohlen',
  body: 'Ein ruhiger, großzügiger Fließtext.',
  callout: 'Science Fiction · 2024 · 2 Std.',
  caption: 'Noch 31 Min. · Untertitel',
};

/** Plots a cubic-bezier easing as an SVG curve. */
function Curve(props: { value: string; label: string; ms: string }): JSX.Element {
  const points = (): number[] => {
    const m = /cubic-bezier\(([^)]+)\)/.exec(props.value);
    return m?.[1]?.split(',').map(Number) ?? [0, 0, 1, 1];
  };
  const size = 96;
  const path = (): string => {
    const [x1 = 0, y1 = 0, x2 = 1, y2 = 1] = points();
    const map = (x: number, y: number): string =>
      `${String(8 + x * size)} ${String(8 + size - y * size * 0.8 - size * 0.1)}`;
    return `M${map(0, 0)} C${map(x1, y1)} ${map(x2, y2)} ${map(1, 1)}`;
  };
  return (
    <Stack gap={3}>
      <svg
        class="pv-curve"
        width={size + 16}
        height={size + 16}
        viewBox={`0 0 ${String(size + 16)} ${String(size + 16)}`}
      >
        <rect x="8" y="8" width={size} height={size} rx="12" fill="rgba(255,255,255,0.05)" />
        <path d={path()} fill="none" stroke="white" stroke-width="3" stroke-linecap="round" />
      </svg>
      <div>
        <div class="cf-type-callout" style={{ 'white-space': 'nowrap' }}>
          {props.label}
        </div>
        <div class="cf-type-caption cf-text-tertiary">{props.ms}</div>
      </div>
    </Stack>
  );
}

export function TokensPage(): JSX.Element {
  return (
    <div class="pv-page">
      <h1 class="pv-page__title cf-type-title2">Tokens</h1>
      <p class="pv-page__lead cf-type-callout cf-text-secondary">
        Echtes Schwarz, Weiß in Abstufungen, keine Akzentfarbe. Farbe kommt aus dem Artwork.
      </p>

      <div class="pv-columns">
        <Stack gap={8} style={{ width: '540px' }}>
          <div>
            <h3 class="pv-section-label">Flächen · Weiß-Alpha</h3>
            <Inline gap={3}>
              <For each={SWATCHES}>
                {([key, label]) => (
                  <div>
                    <div class="pv-swatch" style={{ background: color[key] }} />
                    <div class="pv-swatch-label cf-type-caption cf-text-tertiary">{label}</div>
                  </div>
                )}
              </For>
            </Inline>
          </div>
          <div>
            <h3 class="pv-section-label">Text</h3>
            <Stack gap={1}>
              <For each={TEXT}>
                {([key, label]) => (
                  <div class="cf-type-title3" style={{ color: color[key] }}>
                    {label}
                  </div>
                )}
              </For>
            </Stack>
          </div>
          <div>
            <h3 class="pv-section-label">Radien</h3>
            <Inline gap={5} align="end">
              <For each={['xs', 's', 'm', 'l', 'xl'] as const}>
                {(name) => (
                  <Stack gap={3} align="center">
                    <div
                      class="pv-radius"
                      style={{ 'border-radius': `${String(radius[name])}px` }}
                    />
                    <span class="cf-type-caption cf-text-tertiary">
                      {name} · {radius[name]}
                    </span>
                  </Stack>
                )}
              </For>
            </Inline>
          </div>
        </Stack>

        <Stack gap={8} style={{ width: '400px' }}>
          <div>
            <h3 class="pv-section-label">Abstände</h3>
            <Stack gap={3}>
              <For each={[2, 3, 4, 5, 6, 7, 8, 9, 10] as const}>
                {(step) => (
                  <Inline gap={4} align="center">
                    <span class="cf-type-caption cf-text-tertiary pv-space-label">
                      {step} · {space[step]} px
                    </span>
                    <div class="pv-bar" style={{ width: `${String(space[step] * 3)}px` }} />
                  </Inline>
                )}
              </For>
            </Stack>
          </div>
          <div>
            <h3 class="pv-section-label">Motion</h3>
            <Inline gap={6}>
              <Curve value={easing.spring} label="spring" ms={`${String(duration.focus)} ms`} />
              <Curve
                value={easing.standard}
                label="standard"
                ms={`${String(duration.screen)} ms`}
              />
              <Curve value={easing.exit} label="exit" ms={`${String(duration.fade)} ms`} />
            </Inline>
          </div>
        </Stack>

        <div>
          <h3 class="pv-section-label">Typografie · 3 m Sehabstand</h3>
          <Stack gap={4}>
            <For each={Object.keys(type) as TypeRoleName[]}>
              {(role) => (
                <div class="pv-type-row">
                  <div class="pv-type-row__meta cf-type-caption cf-text-tertiary">
                    {role} · {type[role].size}
                  </div>
                  <div class={`cf-type-${role}`} style={{ 'white-space': 'nowrap' }}>
                    {SAMPLE[role]}
                  </div>
                </div>
              )}
            </For>
          </Stack>
          <h3 class="pv-section-label" style={{ 'margin-top': '40px' }}>
            Kacheln · Maßstab 1:3
          </h3>
          <Inline gap={6} align="end">
            <Stack gap={3}>
              <div
                class="pv-tile-outline"
                style={{
                  width: `${String(tile.posterWidth / 3)}px`,
                  height: `${String(tile.posterHeight / 3)}px`,
                }}
              />
              <span class="cf-type-caption cf-text-tertiary">
                Poster {tile.posterWidth}×{tile.posterHeight}
              </span>
            </Stack>
            <Stack gap={3}>
              <div
                class="pv-tile-outline"
                style={{
                  width: `${String(tile.landscapeWidth / 3)}px`,
                  height: `${String(tile.landscapeHeight / 3)}px`,
                }}
              />
              <span class="cf-type-caption cf-text-tertiary">
                16:9 {tile.landscapeWidth}×{tile.landscapeHeight} · Abstand {tile.gap}
              </span>
            </Stack>
          </Inline>
        </div>
      </div>
    </div>
  );
}
