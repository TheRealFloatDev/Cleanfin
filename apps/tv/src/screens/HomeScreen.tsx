import { FocusGroup } from '@cleanfin/focus';
import { radius, Stack } from '@cleanfin/ui';
import { createSignal, Show, type JSX } from 'solid-js';
import { useI18n } from '../i18n';
import { useRouter, useSharedElementTarget, type ScreenProps } from '../router';
import { FocusButton } from '../shell/FocusButton';
import type { ScreenParams } from './params';
import './placeholder.css';

/**
 * Placeholder: home. "More" pushes another home (deeper stack, shared element
 * from the small tile into the hero) to try stacking, Back and transitions.
 */
export function HomeScreen(props: ScreenProps<ScreenParams['home']>): JSX.Element {
  const { t } = useI18n();
  const router = useRouter();
  const hero = useSharedElementTarget('hero', { radius: 0 });
  const depth = (): number => props.params?.depth ?? 0;
  const [crash, setCrash] = createSignal(false);
  let tile!: HTMLDivElement;
  return (
    <div class="ph-screen" data-testid="screen-home" data-depth={depth()}>
      <div ref={hero} class="ph-hero" data-testid="home-hero">
        <div class="ph-hero__scrim" />
      </div>
      <Show when={crash()}>{failOnPurpose()}</Show>
      <Stack gap={6} class="ph-home__content">
        <Stack gap={3}>
          <p class="ph-eyebrow cf-type-caption cf-text-tertiary">{t('app.name')}</p>
          <h1 class="cf-type-display">
            {t('nav.home')}
            <Show when={depth() > 0}> · {depth()}</Show>
          </h1>
        </Stack>
        <FocusGroup orientation="horizontal" class="cf-row">
          <div ref={tile} class="ph-tile" style={{ width: '120px', height: '180px' }} />
          <FocusButton
            label={t('common.more')}
            testId="home-next"
            onSelect={() =>
              router.push(
                'home',
                { depth: depth() + 1 },
                { sharedElement: { name: 'hero', source: tile, radius: radius.m } },
              )
            }
          />
          {crashButton?.(() => setCrash(true))}
        </FocusGroup>
      </Stack>
    </div>
  );
}

/** Development only (folded away in production): tries the screen error boundary. */
const crashButton = import.meta.env.DEV
  ? (onSelect: () => void): JSX.Element => (
      <FocusButton
        label="Simulate error"
        variant="secondary"
        testId="home-crash"
        onSelect={onSelect}
      />
    )
  : null;

function failOnPurpose(): JSX.Element {
  throw new Error('Simulated screen error (placeholder)');
}
